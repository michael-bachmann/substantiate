export const SELECTORS = {
  // Transactions page. A Next.js/React-Native-Web list: every transaction is one
  // `transaction-link` row (no date headers, no order hrefs — the order id is
  // text, "Order #111-..."), and more rows are appended inline as the page
  // scrolls. Class names are hashed (`css-...`), so only `data-testid` is stable.
  transactionRow: '[data-testid="transaction-link"]',
  // Leaf text nodes inside a row: date, descriptor, order id, amount, status.
  transactionText: '[data-testid="text"]',

  // Invoice print page (gp/css/summary/print.html). Order metadata lives in
  // `data-component` blocks; the FSA total is the one Order Summary row
  // (`.od-line-item-row`) whose label reads "FSA or HSA eligible:".
  orderDateComponent: "[data-component='orderDate']",
  orderIdComponent: "[data-component='orderId']",
  summaryLineRow: ".od-line-item-row",
  summaryLineLabel: ".od-line-item-row-label",
  summaryLineContent: ".od-line-item-row-content",

  // Amazon's "I am human" bot check: a full page (a checkbox and a "Continue
  // shopping" button, inside the normal nav) served in place of the one asked for.
  botCheck: "#tmms-challenge",
} as const;

// Distinguishes the order-summary "FSA or HSA eligible:" total row from the
// per-item return-eligibility badges (which aren't `.od-line-item-row`).
export const FSA_ELIGIBLE_LABEL_REGEX = /fsa\s+or\s+hsa\s+eligible/i;

// Amazon's auth URLs appear as `/ap/signin?...` (query, no trailing slash) as
// well as `/ap/signin/...`. Match the segment when followed by `/`, `?`, or
// end-of-string so a logged-out redirect is detected rather than scraped.
export const AUTH_PAGE_REGEX = /\/ap\/(signin|challenge|cvf)(?:[/?]|$)/i;

/** Whether Amazon served its "I am human" bot check instead of this page. */
export function isBotCheckShowing(doc: Document): boolean {
  return doc.querySelector(SELECTORS.botCheck) !== null;
}

export const TRANSACTIONS_URL =
  "https://www.amazon.com/cpe/yourpayments/transactions";

export function invoicePrintUrl(orderId: string): string {
  return `https://www.amazon.com/gp/css/summary/print.html?orderID=${encodeURIComponent(orderId)}`;
}
