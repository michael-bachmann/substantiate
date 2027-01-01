import { SELECTORS, FSA_ELIGIBLE_LABEL_REGEX } from "./selectors";

// ---------------------------------------------------------------------------
// Raw types — internal to the content-script scraper. The adapter maps these
// into ScrapedOrder for the pipeline.
// ---------------------------------------------------------------------------

export interface RawTransaction {
  date: string; // ISO date
  amountCents: number;
  orderId: string | null;
  isRefund: boolean;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const MONTHS: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

/**
 * Parse a natural-language date like "May 17, 2026" or "Oct 09, 2026" to ISO
 * "2026-05-17". Month names may be full or abbreviated. Returns null if the
 * input cannot be parsed.
 */
export function parseNaturalDate(dateStr: string): string | null {
  const m = dateStr.trim().match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
  if (!m) return null;
  const month = MONTHS[m[1].slice(0, 3).toLowerCase()];
  if (!month) return null;
  const day = m[2].padStart(2, "0");
  return `${m[3]}-${month}-${day}`;
}

/**
 * Parse a dollar string like "$42.99" or "+$3.50" to integer cents (4299, 350).
 * Strips everything except digits and the decimal point, then rounds.
 */
export function parseCents(dollarStr: string): number {
  const cleaned = dollarStr.replace(/[^0-9.]/g, "");
  if (!cleaned) return 0;
  return Math.round(parseFloat(cleaned) * 100);
}

// ---------------------------------------------------------------------------
// Transaction parsing (transactions page)
// ---------------------------------------------------------------------------

const AMOUNT_REGEX = /^[-+]?\$[\d,]+(?:\.\d{2})?$/;
const ORDER_ID_REGEX = /^Order #(\S+)$/;

/**
 * Read the transactions from row `fromRow` onward, plus how many rows the list
 * holds now. The list only ever grows at the end, so a caller that remembers
 * `rowCount` can ask for just what was appended since. The mark counts DOM rows,
 * not parsed ones — a row that doesn't parse (or is still rendering) must not
 * shift which rows count as new.
 */
export function readTransactions(
  doc: Document,
  fromRow = 0,
): { transactions: RawTransaction[]; rowCount: number } {
  const rows = Array.from(doc.querySelectorAll(SELECTORS.transactionRow));
  return {
    transactions: rows
      .slice(fromRow)
      .map(parseTransactionRow)
      .filter((t) => t !== null),
    rowCount: rows.length,
  };
}

/** One list row, or null when it lacks a date or an amount (not yet rendered, or
 *  not a transaction we can use). */
function parseTransactionRow(row: Element): RawTransaction | null {
  // Each row is a flat run of text nodes — date, descriptor, order id, amount,
  // status — whose order isn't relied on (a gift-card row drops the card
  // details), so each field is found by its shape.
  const texts = Array.from(row.querySelectorAll(SELECTORS.transactionText)).map(
    (el) => el.textContent?.trim() ?? "",
  );
  const date = texts.map(parseNaturalDate).find((d) => d !== null);
  const amountText = texts.find((t) => AMOUNT_REGEX.test(t));
  if (!date || !amountText) return null;

  return {
    date,
    amountCents: parseCents(amountText),
    orderId: texts.map((t) => t.match(ORDER_ID_REGEX)?.[1]).find(Boolean) ?? null,
    isRefund: /refund/i.test(row.textContent ?? "") || amountText.startsWith("+"),
  };
}

// ---------------------------------------------------------------------------
// Invoice print page parsing (gp/css/summary/print.html) — FSA export
// ---------------------------------------------------------------------------

/** Collapse runs of whitespace (the print markup wraps label text across many
 *  lines) so a label regex can match "FSA or HSA eligible". */
function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export interface InvoicePrintData {
  orderId: string;
  /** ISO date the order was placed, or null if the date couldn't be parsed. */
  orderDate: string | null;
  /** The "FSA or HSA eligible: (inc. tax and shipping)" total in cents, or null
   *  when the order has no FSA line (i.e. nothing FSA-eligible). */
  fsaEligibleCents: number | null;
}

/**
 * Read the order date, id, and FSA-eligible total off the printable invoice.
 * The page is self-sufficient — it carries all three inline — so the export
 * needs no second navigation to the order-details page.
 */
export function parseInvoicePrintPage(doc: Document): InvoicePrintData {
  const orderId = normalizeWhitespace(
    doc.querySelector(SELECTORS.orderIdComponent)?.textContent ?? "",
  );
  const orderDate = parseNaturalDate(
    normalizeWhitespace(doc.querySelector(SELECTORS.orderDateComponent)?.textContent ?? ""),
  );

  let fsaEligibleCents: number | null = null;
  for (const row of doc.querySelectorAll(SELECTORS.summaryLineRow)) {
    const label = normalizeWhitespace(
      row.querySelector(SELECTORS.summaryLineLabel)?.textContent ?? "",
    );
    if (!FSA_ELIGIBLE_LABEL_REGEX.test(label)) continue;
    const amount = row.querySelector(SELECTORS.summaryLineContent)?.textContent ?? "";
    fsaEligibleCents = parseCents(amount);
    break;
  }

  return { orderId, orderDate, fsaEligibleCents };
}
