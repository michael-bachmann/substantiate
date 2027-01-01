// @vitest-environment happy-dom
import { describe, expect, it, beforeEach } from "vitest";
import {
  parseCents,
  parseNaturalDate,
  readTransactions,
  parseInvoicePrintPage,
} from "./scraper";

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("parseCents", () => {
  // These values become the dollar amount in the saved filename
  // (Amazon_YYYY-MM-DD_amount.pdf), so the parse must be exact.
  it("parses a plain dollar string to integer cents", () => {
    expect(parseCents("$54.86")).toBe(5486);
  });

  it("ignores a leading sign (refund/credit rows read as absolute cents)", () => {
    expect(parseCents("+$3.50")).toBe(350);
  });

  it("strips thousands separators", () => {
    expect(parseCents("$1,234.56")).toBe(123456);
  });

  it("returns 0 for empty or non-numeric input", () => {
    expect(parseCents("")).toBe(0);
    expect(parseCents("—")).toBe(0);
  });
});

describe("parseNaturalDate", () => {
  it("parses 'Month D, YYYY' to an ISO date", () => {
    expect(parseNaturalDate("May 17, 2026")).toBe("2026-05-17");
    expect(parseNaturalDate("June 25, 2026")).toBe("2026-06-25");
  });

  it("parses abbreviated month names (the transactions list uses them)", () => {
    expect(parseNaturalDate("Oct 09, 2026")).toBe("2026-10-09");
  });

  it("zero-pads single-digit days and tolerates a missing comma", () => {
    expect(parseNaturalDate("May 5 2026")).toBe("2026-05-05");
  });

  it("returns null for an unparseable string or an unknown month", () => {
    expect(parseNaturalDate("not a date")).toBeNull();
    expect(parseNaturalDate("Smarch 5, 2026")).toBeNull();
  });
});

describe("readTransactions", () => {
  // Mirrors the real list: one `transaction-link` row per transaction, flat
  // `text` leaves inside, no date headers and no order hrefs.
  const row = (...texts: string[]) =>
    `<a href="#" data-testid="transaction-link"><div>${texts
      .map((t) => `<div data-testid="text">${t}</div>`)
      .join("")}</div></a>`;

  it("reads date, order id and amount from each row, in order", () => {
    document.body.innerHTML =
      row("Oct 24, 2026", "·", "Amazon.com", "Order #111-1111111-1111111", "-$23.80", "Pending") +
      row("Oct 23, 2026", "·", "AMZN Mktp US", "Order #111-2222222-2222222", "-$1,215.42", "Charged");
    expect(readTransactions(document).transactions).toEqual([
      { date: "2026-10-24", amountCents: 2380, orderId: "111-1111111-1111111", isRefund: false },
      { date: "2026-10-23", amountCents: 121542, orderId: "111-2222222-2222222", isRefund: false },
    ]);
  });

  it("flags refunds by the + amount and the Refunded status", () => {
    document.body.innerHTML = row(
      "Oct 06, 2026", "·", "AMZN Mktp US", "Order #111-3333333-3333333", "+$19.74", "Refunded",
    );
    expect(readTransactions(document).transactions).toEqual([
      { date: "2026-10-06", amountCents: 1974, orderId: "111-3333333-3333333", isRefund: true },
    ]);
  });

  it("gives a null orderId to a row with no order, and skips rows with no date or amount", () => {
    document.body.innerHTML =
      row("Oct 01, 2026", "·", "Amazon Prime", "-$14.99", "Charged") +
      row("Oct 01, 2026", "·", "Amazon.com", "Order #111-1") +
      row("Order #111-2", "-$5.00");
    expect(readTransactions(document).transactions).toEqual([
      { date: "2026-10-01", amountCents: 1499, orderId: null, isRefund: false },
    ]);
  });

  it("returns only rows past the mark, and the new row count", () => {
    document.body.innerHTML = row("Oct 03, 2026", "Order #A", "-$1.00") + row("Oct 02, 2026", "Order #B", "-$2.00");
    const first = readTransactions(document);
    expect(first.rowCount).toBe(2);

    document.body.innerHTML += row("Sep 30, 2026", "Order #C", "-$4.00");
    const next = readTransactions(document, first.rowCount);
    expect(next.rowCount).toBe(3);
    expect(next.transactions.map((t) => t.orderId)).toEqual(["C"]);
  });

  it("counts a row that doesn't parse, so it can't shift which rows are new", () => {
    // Row B has no amount yet. Marking by parsed rows would call the mark 2 and
    // re-report C on the next read; marking by DOM rows keeps C reported once.
    document.body.innerHTML =
      row("Oct 03, 2026", "Order #A", "-$1.00") +
      row("Oct 02, 2026", "Order #B") +
      row("Oct 01, 2026", "Order #C", "-$3.00");
    const first = readTransactions(document);
    expect(first.transactions.map((t) => t.orderId)).toEqual(["A", "C"]);
    expect(first.rowCount).toBe(3);
    expect(readTransactions(document, first.rowCount).transactions).toEqual([]);
  });
});

describe("parseInvoicePrintPage", () => {
  // Mirrors the real gp/css/summary/print.html structure: order metadata in
  // data-component blocks, the FSA total as one Order Summary `.od-line-item-row`
  // among several. The label text wraps across lines on the live page.
  const summaryRow = (label: string, amount: string) => `
    <div class="a-row od-line-item-row">
      <div class="a-column a-span7 od-line-item-row-label">
        <span class="a-size-base"><span>${label}</span></span>
      </div>
      <div class="a-column a-span5 od-line-item-row-content a-span-last">
        <span class="a-size-base a-color-base"> ${amount} </span>
      </div>
    </div>`;

  const page = (rows: string) => `
    <div data-component="orderDate">
      <span>June 25, 2026 <i class="a-icon a-icon-text-separator"></i></span>
    </div>
    <div data-component="orderId"><span>113-5188431-8096216</span></div>
    <!-- a per-item return-eligibility badge: contains "Eligible" but is NOT a
         summary row, so it must not be mistaken for the FSA total. -->
    <div data-component="itemReturnEligibility">
      <span class="a-size-small">Return items: Eligible through July 27, 2026</span>
    </div>
    <ul>${rows}</ul>`;

  it("reads orderId, ISO date, and FSA-eligible cents from the FSA row", () => {
    document.body.innerHTML = page(
      summaryRow("Items subtotal:", "$50.00") +
        summaryRow("Total before tax:", "$50.00") +
        summaryRow("FSA or HSA eligible: <br />(inc. tax and shipping)", "$54.86") +
        summaryRow("Grand Total:", "$54.86"),
    );
    expect(parseInvoicePrintPage(document)).toEqual({
      orderId: "113-5188431-8096216",
      orderDate: "2026-06-25",
      fsaEligibleCents: 5486,
    });
  });

  it("returns null fsaEligibleCents when the order has no FSA line", () => {
    document.body.innerHTML = page(
      summaryRow("Items subtotal:", "$50.00") + summaryRow("Grand Total:", "$53.00"),
    );
    expect(parseInvoicePrintPage(document).fsaEligibleCents).toBeNull();
  });
});
