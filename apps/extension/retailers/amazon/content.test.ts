// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

// The content script is a WXT entrypoint: `defineContentScript` and `browser`
// are WXT globals. Stubbed so the script runs against a happy-dom page and we
// can read the PAGE_RESULTs it reports.

const TRANSACTIONS = "https://www.amazon.com/cpe/yourpayments/transactions";

// Trimmed from a captured check page (Dec 2026).
const BOT_CHECK = `
  <div id="tmms-challenge">
    <h4>Check the box to continue.</h4>
    <form method="POST" action="/checkpoint/validate" id="checkpointForm">
      <input type="checkbox" id="continueCheck" name="continueCheck" value="true">
      <button type="submit">Continue shopping</button>
    </form>
  </div>`;

const row = (orderId: string, amount = "-$1.00") =>
  `<a data-testid="transaction-link"><div data-testid="text">Oct 03, 2026</div>
   <div data-testid="text">Order #${orderId}</div><div data-testid="text">${amount}</div></a>`;

let sendMessage: ReturnType<typeof vi.fn>;
let onMessage: (message: unknown, sender: { id: string }) => unknown;

/** Load the content script on `url` as a fresh page load. */
async function loadPage(url: string): Promise<void> {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(url);
  vi.resetModules();
  const script = (await import("@/entrypoints/amazon.content")).default as unknown as { main(): void };
  script.main();
}

const posted = () => sendMessage.mock.calls.map(([m]) => (m as { result: unknown }).result);
const orderIds = (result: unknown) =>
  (result as { transactions: { orderId: string }[] }).transactions.map((t) => t.orderId);

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = "";
  sendMessage = vi.fn(async () => {});
  vi.stubGlobal("defineContentScript", (def: unknown) => def);
  vi.stubGlobal("browser", {
    runtime: {
      id: "substantiate",
      sendMessage,
      onMessage: { addListener: (f: typeof onMessage) => (onMessage = f) },
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("amazon content script — the scrolling transactions list", () => {
  it("waits for the first batch to settle, so half-rendered rows aren't lost", async () => {
    document.body.innerHTML = row("A");
    await loadPage(TRANSACTIONS);
    await vi.advanceTimersByTimeAsync(200);
    document.body.insertAdjacentHTML("beforeend", row("B"));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(posted()).toHaveLength(1);
    expect(orderIds(posted()[0])).toEqual(["A", "B"]);
  });

  it("scrolls for the next batch and reports only the rows it appended", async () => {
    document.body.innerHTML = row("A");
    await loadPage(TRANSACTIONS);
    await vi.advanceTimersByTimeAsync(5_000);

    vi.spyOn(window, "scrollTo").mockImplementation(() => {
      setTimeout(() => document.body.insertAdjacentHTML("beforeend", row("B") + row("C")), 500);
    });
    onMessage({ type: "NEXT_PAGE" }, { id: "substantiate" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(posted()).toHaveLength(2);
    expect(orderIds(posted()[1])).toEqual(["B", "C"]);
  });

  it("backs away from the bottom and retries when a scroll loads nothing", async () => {
    document.body.innerHTML = row("A");
    await loadPage(TRANSACTIONS);
    await vi.advanceTimersByTimeAsync(5_000);

    // The loader only re-fires once the page has left the bottom and come back.
    let leftBottom = false;
    vi.spyOn(window, "scrollBy").mockImplementation(() => void (leftBottom = true));
    vi.spyOn(window, "scrollTo").mockImplementation(() => {
      if (leftBottom) document.body.insertAdjacentHTML("beforeend", row("B"));
    });
    onMessage({ type: "NEXT_PAGE" }, { id: "substantiate" });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(orderIds(posted()[1])).toEqual(["B"]);
  });

  it("reports an empty batch at the end of the list", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    document.body.innerHTML = row("A");
    await loadPage(TRANSACTIONS);
    await vi.advanceTimersByTimeAsync(5_000);
    onMessage({ type: "NEXT_PAGE" }, { id: "substantiate" });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(orderIds(posted()[1])).toEqual([]);
  });
});

describe("amazon content script — Amazon's 'I am human' bot check", () => {
  it.each([
    ["the transactions list", TRANSACTIONS],
    ["an invoice", "https://www.amazon.com/gp/css/summary/print.html?orderID=111-A"],
    ["a URL we don't otherwise recognize", "https://www.amazon.com/checkpoint"],
  ])("reports the check right away when it's served at %s", async (_where, url) => {
    document.body.innerHTML = BOT_CHECK;
    await loadPage(url);
    expect(posted()).toEqual([{ pageKind: "bot-check" }]);
    await vi.advanceTimersByTimeAsync(15_000); // past every readiness wait
    expect(posted()).toHaveLength(1);
  });

  it("leaves the check for the user: never ticks the box or submits the form", async () => {
    document.body.innerHTML = BOT_CHECK;
    const submit = vi.fn((e: Event) => e.preventDefault());
    document.querySelector("form")!.addEventListener("submit", submit);
    await loadPage(TRANSACTIONS);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(document.querySelector<HTMLInputElement>("#continueCheck")!.checked).toBe(false);
    expect(submit).not.toHaveBeenCalled();
  });
});
