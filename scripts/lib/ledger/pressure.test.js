import { describe, expect, it } from "vitest";
import { pressureReport, supplyPlan } from "./pressure.js";

const A = "0x" + "aa".repeat(20);
const B = "0x" + "bb".repeat(20);
const W = "0x" + "cc".repeat(20);
const cfg = {
  entities: [{ id: "dao", label: "DAO" }, { id: "inc", label: "Inc" }],
  developerWallets: [{ address: A, entity: "dao" }, { address: B, entity: "inc" }],
  watch: { label: "Lenders", wallets: [{ address: W }] },
  market: { pools: { networks: { one: "n1", two: "n2" } } },
};
const day = (date, sold, volume = 1000) => ({ date, open: 1, close: 1, change: 0, benchmarkChange: 0, volume, complete: true, sold });
const days = [day("2026-12-30", { dao: 0, inc: 0 }), day("2026-12-31", { dao: 10, inc: 50 })];
const ev = (wallet, amount, extra = {}) => ({ wallet, amount, date: "2026-12-31", chain: "one", type: "dex_sell", headline: true, asset: "token", direction: "out", ...extra });
const venues = { asOf: "2027-01-01T00:00:00.000Z", chains: [{ chain: "one", liquidityUsd: 500, pools: [] }, { chain: "two", liquidityUsd: 300, pools: [] }], days: { "2026-12-31": { one: 200, two: 100 } }, exchanges: [{ exchange: "Big", volumeUsd: 9, depthDown: 40, depthUp: 10, flagged: false }, { exchange: "Odd", volumeUsd: 1, depthDown: 5, depthUp: 5, flagged: true }] };
const input = {
  cfg, days, venues,
  events: [ev(A, 10, { type: "cex_deposit" }), ev(B, 20), ev(B, 99, { headline: false })],
  bots: [{ date: "2026-12-31", chain: "two", amount: 60, devShare: 0.5 }],
  watchEvents: [ev(W, 7), ev(W, 3, { direction: "in" })],
  flows: [{ date: "2026-12-31", in: 30, out: 5 }],
  holdings: { wallets: [{ address: A, entity: "dao", amount: 100 }, { address: W, entity: null, amount: 40 }] },
  chainLabels: { one: "One" },
};

describe("pressure report", () => {
  const r = pressureReport(input);
  it("puts each sale on the venue it used and the watched wallets in their own group", () => {
    const d = r.days.at(-1);
    expect(d.sold).toEqual({ dao: 10, inc: 50, watched: 7 });
    expect(d.soldAt).toEqual({ exchanges: 10, one: 27, two: 30 });
    expect(d).toMatchObject({ soldUsd: 67, share: 0.067, toExchanges: 25, venueUsd: { one: 200, two: 100, exchanges: 700 } });
    expect(r.days[0]).toMatchObject({ venueUsd: null, toExchanges: null, soldAt: {} });
  });
  it("sums each venue and what the market can take", () => {
    expect(r.venues.map((v) => [v.id, v.label, v.latestUsd, v.avg30Usd, v.sold30, v.liquidityUsd])).toEqual([["one", "One DEX", 200, 200, 27, 500], ["two", "two DEX", 100, 100, 30, 300], ["exchanges", "Exchanges", 700, 700, 10, null]]);
    expect(r.venues[0].soldShare30).toBeCloseTo(0.135);
    expect(r).toMatchObject({ depth: { down: 40, up: 10 }, liquidityUsd: 800, avgVolumeUsd: 1000, holders: [{ id: "dao", amount: 100 }, { id: "inc", amount: 0 }, { id: "watched", amount: 40 }] });
  });
  it("shows no split per venue while a chain's pools were never read", () => {
    const partial = pressureReport({ ...input, venues: { ...venues, chains: venues.chains.slice(0, 1) } });
    expect(partial.days.at(-1).venueUsd).toBeNull();
    expect(pressureReport({ ...input, venues: null })).toMatchObject({ venues: [], depth: null, liquidityUsd: null });
  });
});

describe("supply plan", () => {
  const network = { supply: 100, plan: { title: "Plan", upgradeLimit: 80, price: 2, settles: "2028-09", parts: [{ label: "Done", amount: 5, done: true }, { label: "Next", amount: 15 }], schedule: [{ year: 2027, amount: 7 }], budget: { year: 2027, label: "ops", usd: 12, token: 6 } } };
  it("counts what exists, what is coming, and holds the plan's assumptions against today", () => {
    const r = supplyPlan(network, { upgraded: { "2026-12-24": 39, "2026-12-31": 46 } }, { issued: 5, price: 1, upgraded: 46 });
    expect(r).toMatchObject({ total: 105, planned: 15, totalAfter: 120, upgrade: { done: 46, room: 34, left: 54, perDay: 1 }, price: { plan: 2, now: 1, change: -0.5 }, budget: { tokenNow: 12 } });
  });
  it("has no pace before a week of readings, and no upgrade section without the feed", () => {
    expect(supplyPlan(network, { upgraded: { "2026-12-31": 46 } }, { issued: 5, upgraded: 46 }).upgrade.perDay).toBeNull();
    expect(supplyPlan(network, {}, { issued: 5 })).toMatchObject({ upgrade: null, price: null });
  });
});
