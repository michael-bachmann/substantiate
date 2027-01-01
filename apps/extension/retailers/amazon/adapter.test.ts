import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AmazonPageResult } from "@/retailers/amazon/page";
import type { RawTransaction } from "@/retailers/amazon/scraper";
import { deliverPageResult } from "@/background/tabs";
import { printTabToPdf } from "@/background/print-to-pdf";
import { amazonAdapter } from "./adapter";

// Drives the real walk over a scripted Amazon: each list read takes the next
// entry of `batches`, each invoice navigation answers from `invoice`.

vi.mock("@/background/tabs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/tabs")>()),
  openRetailerTab: vi.fn(async () => ({ tabId: TAB, weOpenedTab: true })),
  closeRetailerTab: vi.fn(async () => {}),
}));

/** Whether the tab is being kept rendering (see withTabRendering). */
let rendering = false;
vi.mock("@/background/print-to-pdf", () => ({
  printTabToPdf: vi.fn(async () => 1),
  withTabRendering: async <T,>(_tabId: number, fn: () => Promise<T>): Promise<T> => {
    rendering = true;
    try {
      return await fn();
    } finally {
      rendering = false;
    }
  },
}));

const TAB = 7;
const RANGE = { fromDate: "2026-01-01", toDate: "2026-12-31" };

const tx = (orderId: string, date = "2026-06-01"): RawTransaction => ({
  date,
  orderId,
  amountCents: 1000,
  isRefund: false,
});
const list = (...transactions: RawTransaction[]): AmazonPageResult => ({
  pageKind: "transactions",
  fingerprint: transactions.map((t) => t.orderId).join("|"),
  transactions,
});
const invoiceFor = (orderId: string): AmazonPageResult => ({
  pageKind: "invoice-print",
  orderId,
  orderDate: "2026-06-01",
  fsaEligibleCents: 1000,
});

let batches: AmazonPageResult[];
let invoice: (orderId: string) => AmazonPageResult;
let scrolls: number;
let invoicesOpened: string[];

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  scrolls = 0;
  invoicesOpened = [];
  invoice = invoiceFor;
  vi.stubGlobal("browser", {
    tabs: {
      sendMessage: vi.fn(async (_id: number, { type }: { type: string }) => {
        // A hidden tab never loads more rows, so a scroll must happen inside
        // withTabRendering.
        if (type === "NEXT_PAGE") {
          scrolls++;
          expect(rendering).toBe(true);
        }
        deliverPageResult(TAB, batches.shift() ?? list());
      }),
      update: vi.fn(async (_id: number, { url }: { url: string }) => {
        const orderId = new URL(url).searchParams.get("orderID")!;
        invoicesOpened.push(orderId);
        deliverPageResult(TAB, invoice(orderId));
      }),
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(printTabToPdf).mockClear();
});

/** Run the walk to the end, skipping through its pacing. */
async function run(signal?: AbortSignal) {
  const walk = amazonAdapter.exportReceipts({ ...RANGE, signal });
  walk.catch(() => {}); // asserted by the caller
  await vi.runAllTimersAsync();
  return walk;
}

describe("amazon walk — collecting orders", () => {
  it("scrolls until the list stops growing and exports every order once", async () => {
    batches = [list(tx("A"), tx("B")), list(tx("B"), tx("C")), list()];
    const summary = await run();
    expect(invoicesOpened).toEqual(["A", "B", "C"]);
    expect(summary.saved).toHaveLength(3);
  });

  it("stops scrolling once the list is past the start of the range", async () => {
    batches = [list(tx("A"), tx("OLD", "2025-12-31"))];
    await run();
    expect(scrolls).toBe(0);
    expect(invoicesOpened).toEqual(["A"]);
  });

  it("stops at the page cap without loading a batch it never reads", async () => {
    batches = Array.from({ length: 100 }, (_, i) => list(tx(`O${i}`)));
    await run();
    expect(scrolls).toBe(59);
    expect(invoicesOpened).toHaveLength(60);
  });

  it("stops when cancelled while still reading the list", async () => {
    batches = Array.from({ length: 100 }, (_, i) => list(tx(`O${i}`)));
    const controller = new AbortController();
    const walk = amazonAdapter.exportReceipts({ ...RANGE, signal: controller.signal });
    const rejected = expect(walk).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await vi.runAllTimersAsync();
    await rejected;
    expect(scrolls).toBeLessThanOrEqual(1);
    expect(invoicesOpened).toEqual([]);
  });
});

describe("amazon walk — saved filename", () => {
  it("uses only characters Fidelity accepts in a document name", async () => {
    batches = [list(tx("A")), list()];
    invoice = (id) => ({ ...invoiceFor(id), orderDate: "2026-06-25", fsaEligibleCents: 105486 }) as AmazonPageResult;
    await run();
    const filename = vi.mocked(printTabToPdf).mock.calls[0][1];
    expect(filename).toBe("Amazon_2026-06-25_1054.86.pdf");
    expect(filename).toMatch(/^[A-Za-z0-9.,\-' !&_~+;=]+$/);
  });
});

describe("amazon walk — pacing", () => {
  it("pauses at least a second before each scroll and each invoice", async () => {
    batches = [list(tx("A")), list()];
    const walk = amazonAdapter.exportReceipts(RANGE);
    await vi.advanceTimersByTimeAsync(999);
    expect(scrolls).toBe(0);
    await vi.advanceTimersByTimeAsync(1_501);
    expect(scrolls).toBe(1);
    // The list ended there, so the invoice's own pause has started by now.
    await vi.runAllTimersAsync();
    await walk;
    expect(invoicesOpened).toEqual(["A"]);
  });
});

describe("amazon walk — Amazon's bot check", () => {
  it("stops before any invoice when the list shows the check", async () => {
    batches = [list(tx("A")), { pageKind: "bot-check" }];
    const summary = await run();
    expect(summary.botCheckUrl).toBe("https://www.amazon.com/cpe/yourpayments/transactions");
    expect(summary.signedOut).toBe(false);
    expect(invoicesOpened).toEqual([]);
  });

  it("stops at the invoice that shows it, keeping what was saved", async () => {
    batches = [list(tx("A"), tx("B"), tx("C")), list()];
    invoice = (id) => (id === "B" ? { pageKind: "bot-check" } : invoiceFor(id));
    const summary = await run();
    expect(invoicesOpened).toEqual(["A", "B"]);
    expect(summary.saved.map((r) => r.orderId)).toEqual(["A"]);
    expect(summary.errors).toEqual([]);
    expect(summary.botCheckUrl).toContain("orderID=B");
  });

  it("still reports a sign-in wall as signed out", async () => {
    batches = [{ pageKind: "login" }];
    const summary = await run();
    expect(summary.signedOut).toBe(true);
    expect(summary.botCheckUrl).toBeUndefined();
  });
});
