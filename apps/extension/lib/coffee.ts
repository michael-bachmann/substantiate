import { browser } from "wxt/browser";
import { getExportedOrderIds } from "./exported-store";
import type { ExportSummary } from "./types";

/** Persisted cadence state for the donation ask on the Done view. */
interface CoffeeState {
  /** The lifetime saved-receipt count at which the next ask fires. */
  nextThreshold: number;
  /** Set once the user clicks through to Ko-fi — silences the ask for good. */
  retired: boolean;
}

const COFFEE_KEY = "coffeeState";
const FIRST_THRESHOLD = 10;

async function read(): Promise<CoffeeState> {
  const stored = await browser.storage.local.get(COFFEE_KEY);
  return {
    nextThreshold: FIRST_THRESHOLD,
    retired: false,
    ...(stored[COFFEE_KEY] as Partial<CoffeeState> | undefined),
  };
}

async function write(state: CoffeeState): Promise<void> {
  await browser.storage.local.set({ [COFFEE_KEY]: state });
}

/**
 * Decide whether a finished scan earns the donation ask. Returns the lifetime
 * saved-receipt count to show in it, or null to stay quiet. Only a scan that
 * saved something without a hitch qualifies. Each ask doubles the count needed
 * for the next one (from the current count, not the old threshold — a single
 * scan can save a year's worth, which would otherwise earn an ask every time).
 */
export async function coffeeAsk(
  retailer: string,
  summary: ExportSummary,
): Promise<number | null> {
  const { saved, errors, signedOut, botCheckUrl } = summary;
  if (saved.length === 0 || errors.length > 0 || signedOut || botCheckUrl) return null;

  const savedTotal = (await getExportedOrderIds(retailer)).size;
  const state = await read();
  if (state.retired || savedTotal < state.nextThreshold) return null;
  await write({ ...state, nextThreshold: savedTotal * 2 });
  return savedTotal;
}

/** Retire the Done-view ask (on Ko-fi click). The Help card is unaffected. */
export async function retireCoffee(): Promise<void> {
  await write({ ...(await read()), retired: true });
}
