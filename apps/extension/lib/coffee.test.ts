import { beforeEach, describe, expect, it, vi } from "vitest";

// In-memory stand-in for browser.storage.local (see exported-store.test.ts).
const store = new Map<string, unknown>();
vi.mock("wxt/browser", () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string) => (store.has(key) ? { [key]: store.get(key) } : {}),
        set: async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) store.set(k, v);
        },
      },
    },
  },
}));

import { coffeeAsk, retireCoffee } from "./coffee";
import type { ExportSummary } from "./types";

/** Pretend `n` receipts have been saved over the extension's lifetime. */
const savedSoFar = (n: number) =>
  store.set("exportedOrderIds", { amazon: Array.from({ length: n }, (_, i) => `order-${i}`) });

/** A scan that saved one receipt without a hitch. */
const cleanScan: ExportSummary = {
  saved: [{ orderId: "a", status: "saved", filename: "Amazon_2026-06-25_54.86.pdf", fsaEligibleCents: 5486 }],
  skipped: [],
  errors: [],
  signedOut: false,
  ordersConsidered: 1,
};

beforeEach(() => {
  store.clear();
});

describe("coffeeAsk", () => {
  it("stays quiet until 10 receipts have been saved", async () => {
    savedSoFar(9);
    await expect(coffeeAsk("amazon", cleanScan)).resolves.toBeNull();
    savedSoFar(10);
    await expect(coffeeAsk("amazon", cleanScan)).resolves.toBe(10);
  });

  it("waits for twice the count it last asked at, even after one big first scan", async () => {
    savedSoFar(45);
    await expect(coffeeAsk("amazon", cleanScan)).resolves.toBe(45);
    savedSoFar(89);
    await expect(coffeeAsk("amazon", cleanScan)).resolves.toBeNull();
    savedSoFar(90);
    await expect(coffeeAsk("amazon", cleanScan)).resolves.toBe(90);
  });

  it("never asks again once the user has gone to Ko-fi", async () => {
    savedSoFar(45);
    await retireCoffee();
    await expect(coffeeAsk("amazon", cleanScan)).resolves.toBeNull();
  });

  it.each<[string, Partial<ExportSummary>]>([
    ["saved nothing new", { saved: [] }],
    ["couldn't read an order", { errors: [{ orderId: "b", status: "error", message: "boom" }] }],
    ["was signed out part-way", { signedOut: true }],
    ["hit Amazon's bot check", { botCheckUrl: "https://www.amazon.com/" }],
  ])("doesn't ask after a scan that %s, and saves the ask for a good one", async (_what, over) => {
    savedSoFar(45);
    await expect(coffeeAsk("amazon", { ...cleanScan, ...over })).resolves.toBeNull();
    await expect(coffeeAsk("amazon", cleanScan)).resolves.toBe(45);
  });
});
