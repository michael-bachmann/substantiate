import {
  readTransactions,
  parseInvoicePrintPage,
} from "@/retailers/amazon/scraper";
import { SELECTORS, isBotCheckShowing } from "@/retailers/amazon/selectors";
import {
  detectAmazonPageKind,
  transactionsFingerprint,
  orderIdFromUrl,
  type AmazonPageResult,
} from "@/retailers/amazon/page";
import { waitUntil, waitForElement, waitForQuietDom } from "@/lib/dom-wait";

/** Actions the adapter triggers on the live page. Neither needs a reply: the
 *  adapter reacts to the PAGE_RESULT the page sends afterwards, not to a return
 *  value — so an action that navigates (and destroys this context) is fine. */
type ContentMessage =
  | { type: "PING" }
  | { type: "DESCRIBE" }
  | { type: "NEXT_PAGE" };

export default defineContentScript({
  matches: ["*://*.amazon.com/*"],
  main() {
    browser.runtime.onMessage.addListener((message: ContentMessage, sender) => {
      if (sender.id !== browser.runtime.id) return;
      // PING is the only message anyone awaits a reply to (the readiness
      // handshake used when opening/navigating a tab); answer it with a Promise.
      // DESCRIBE/NEXT_PAGE are fire-and-forget triggers — the page answers by
      // sending a PAGE_RESULT, so there's no response here.
      if (message.type === "PING") return Promise.resolve({ pong: true });
      if (message.type === "NEXT_PAGE") void turnPage();
      else void describe();
    });

    // Describe this page as soon as it's loaded. This is what makes a navigation
    // a non-event: whatever page lands here announces itself, and the adapter's
    // awaitPageResult resolves on it.
    void describe();
  },
});

/** How many transaction rows (DOM rows) this tab has already reported. The list
 *  grows in place as it scrolls, so each result carries only the rows past this
 *  mark — the adapter accumulates, and never sees a row twice. */
let reportedRows = 0;

/** Detect the page, wait for its meaningful DOM, parse, and report one result. */
async function describe(): Promise<void> {
  // Checked before the URL: the check can stand in for any page. It arrives as
  // the page itself (not over it, later), so one look on load is enough.
  if (isBotCheckShowing(document)) return post({ pageKind: "bot-check" });

  const kind = detectAmazonPageKind(window.location.href);
  switch (kind) {
    case "login":
      return post({ pageKind: "login" });

    case "transactions": {
      // The list renders asynchronously after load; wait for rows before reading
      // so we never report an empty page and skip real transactions. The first
      // row arrives before the rest, so also let the batch settle: a read taken
      // mid-render parses only the filled rows, and the row mark below counts the
      // rest as already reported.
      await waitForElement(SELECTORS.transactionRow);
      await waitForQuietDom({ quietMs: 400, timeoutMs: 4_000 });
      const { transactions, rowCount } = readTransactions(document);
      // A (re-)describe is a fresh read of the whole list, so start the mark over.
      reportedRows = rowCount;
      return post({
        pageKind: "transactions",
        fingerprint: transactionsFingerprint(transactions),
        transactions,
      });
    }

    case "invoice-print": {
      // The printable invoice is server-rendered (not async like the
      // transactions list); the Order Summary rows anchor readiness. Wait for
      // them, then read the date, id, and FSA-eligible total off the page.
      await waitForElement(SELECTORS.summaryLineRow);
      const { orderId, orderDate, fsaEligibleCents } = parseInvoicePrintPage(document);
      return post({
        pageKind: "invoice-print",
        orderId: orderId || orderIdFromUrl(window.location.href),
        orderDate,
        fsaEligibleCents,
      });
    }

    default:
      // Unrecognized page — nothing awaits an "other" result, so don't post one
      // (it would only sit in the buffer as noise). The adapter's await times out
      // on its own if it ever lands somewhere unexpected.
      // Surface the landing URL: an unclassified page means the adapter's await
      // will time out (we post nothing), so a future Amazon redirect that breaks
      // classification shows up as an actionable log instead of a silent 30s hang.
      console.warn(`[amazon] landed on unclassified page: ${window.location.href}`);
      return;
  }
}

/** Load the next batch of transactions. Amazon's list is infinite-scroll: new
 *  rows are appended in place once the bottom is reached, there is no pager. Scroll
 *  down, wait for the rows to arrive and settle, and report just the new ones.
 *  If none arrive the list is exhausted: report an empty, final result. */
async function turnPage(): Promise<void> {
  const grew = await scrollForMoreRows();
  if (grew) await waitForQuietDom({ quietMs: 400, timeoutMs: 4_000 });
  else console.warn("[amazon] scrolling loaded no new rows; treating it as the end of the list");

  const { transactions, rowCount } = readTransactions(document, reportedRows);
  reportedRows = rowCount;
  return post({
    pageKind: "transactions",
    fingerprint: transactionsFingerprint(transactions),
    transactions,
  });
}

/** Scroll to the bottom and wait for rows to be appended; true if they were.
 *  Tries twice before giving up: a slow load shouldn't be mistaken for the end of
 *  the list, since ending early silently drops the rest of the orders. */
async function scrollForMoreRows(): Promise<boolean> {
  const rowCount = () => document.querySelectorAll(SELECTORS.transactionRow).length;
  const before = rowCount();
  for (let attempt = 0; attempt < 2; attempt++) {
    // A retry first backs away from the bottom: the load sentinel is an
    // intersection trigger, and one already in view won't fire again until it
    // leaves and re-enters the viewport.
    if (attempt > 0) {
      window.scrollBy(0, -800);
      await new Promise((r) => setTimeout(r, 300));
    }
    // The page scrolls, or a nested container does (scrollIntoView reaches it);
    // the window scroll also clears any footer/sentinel below the last row.
    Array.from(document.querySelectorAll(SELECTORS.transactionRow))
      .at(-1)
      ?.scrollIntoView({ block: "end" });
    window.scrollTo(0, document.documentElement.scrollHeight);
    if (await waitUntil(() => rowCount() > before, { timeoutMs: 8_000 })) return true;
  }
  return false;
}

function post(result: AmazonPageResult): void {
  // Fire-and-forget: the background's PAGE_RESULT listener has no response.
  browser.runtime.sendMessage({ type: "PAGE_RESULT", result }).catch(() => {});
}
