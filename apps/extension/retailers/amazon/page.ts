import type { RawTransaction } from "./scraper";
import { AUTH_PAGE_REGEX } from "./selectors";

/**
 * What an Amazon content script reports about the page it's on, once that page
 * is loaded AND its meaningful DOM has rendered. The content script owns this:
 * it detects the page kind, waits for readiness, parses, and sends exactly one
 * of these as a PAGE_RESULT. The adapter drives the walk by navigating (or
 * triggering an in-page page turn) and awaiting the kind it expects next.
 *
 * `login` is reported for any auth/step-up page, so a sign-in wall hit mid-walk
 * surfaces as an ordinary result instead of a lost reply or a timeout.
 *
 * `bot-check` is reported, from any page, when Amazon served its "I am human"
 * check instead of the page's content — the adapter stops the walk there and
 * leaves the check for the user.
 */
export type AmazonPageResult =
  | { pageKind: "login" }
  | { pageKind: "bot-check" }
  | {
      pageKind: "transactions";
      /** Identifies this page's content so the adapter can tell a real page turn
       *  from a re-render of the same page. */
      fingerprint: string;
      /** The rows not yet reported for this tab: the whole list on the first
       *  read, then only what each scroll appended. Empty once scrolling loads
       *  nothing more — the adapter stops paginating then. */
      transactions: RawTransaction[];
    }
  | {
      // The printable invoice (gp/css/summary/print.html). Self-sufficient for
      // the FSA export: it carries the order date, id, and the FSA-eligible
      // total inline. `fsaEligibleCents` is null when the order has no FSA line
      // (most orders) — the export skips those.
      pageKind: "invoice-print";
      orderId: string;
      orderDate: string | null;
      fsaEligibleCents: number | null;
    }
  | { pageKind: "other" };

export type AmazonPageKind = AmazonPageResult["pageKind"];

/**
 * Classify an Amazon URL into the page kind a content script should report.
 * Pure and URL-only so it's unit-testable and identical in the content script
 * and (for the adapter's await predicates) the background.
 */
export function detectAmazonPageKind(url: string): AmazonPageKind {
  if (AUTH_PAGE_REGEX.test(url)) return "login";
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "other";
  }
  if (u.pathname.startsWith("/cpe/yourpayments/transactions")) return "transactions";
  if (u.pathname.includes("/css/summary/print")) return "invoice-print";
  return "other";
}

/** A stable-ish signature of a transactions result's rows, used to detect that a
 *  scroll actually advanced (vs re-reported the same rows). Order-linked rows
 *  carry an orderId; fall back to date+amount for the rest. */
export function transactionsFingerprint(transactions: RawTransaction[]): string {
  return transactions.map((t) => t.orderId ?? `${t.date}:${t.amountCents}`).join("|");
}

/** The `orderID` query param of a URL, or "" if absent. */
export function orderIdFromUrl(url: string): string {
  try {
    return new URL(url).searchParams.get("orderID") ?? "";
  } catch {
    return "";
  }
}
