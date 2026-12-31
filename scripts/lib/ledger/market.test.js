import { describe, expect, it } from "vitest";
import { fetchMarketDays, parseMarketChart, priceLookup, sellingDays } from "./market.js";

const DAY = 86400_000;
const D0 = Date.parse("2026-10-15T00:00:00Z");
const chart = (prices, volumes, live) => ({
  prices: [...prices.map((p, i) => [D0 + i * DAY, p]), ...(live ? [[D0 + (prices.length - 1) * DAY + 3600_000, live]] : [])],
  total_volumes: volumes.map((v, i) => [D0 + i * DAY, v]),
});
const bodies = { new: chart([1, 2, 1], [5, 100, 200], 1.5), old: chart([1, 2, 1], [5, 10, 20]), bench: chart([10, 11, 11], [1, 1, 1]) };
const cfg = { priceId: "new", volumeIds: ["new", "old"], benchmarkId: "bench" };
const fetchImpl = async (url) => ({ ok: true, json: async () => bodies[url.match(/coins\/(\w+)\//)[1]] });

describe("market days", () => {
  it("a UTC day opens at its midnight point, closes at the next, and takes that point's trailing volume from every listing", async () => {
    const days = await fetchMarketDays(cfg, { days: 90, fetchImpl, pauseMs: 0 });
    expect(days.map((d) => [d.date, d.open, d.close, d.volume, d.complete])).toEqual([
      ["2026-10-15", 1, 2, 110, true],
      ["2026-10-16", 2, 1, 220, true],
      ["2026-10-17", 1, 1.5, null, false],
    ]);
    expect(days[0].benchmarkChange).toBeCloseTo(0.1);
    expect(priceLookup(days)("2026-10-16")).toBe(1.5);
    expect(priceLookup(null)("2026-10-16")).toBeNull();
  });

  it("fails loudly on an HTTP error so the caller keeps its previous days", async () => {
    await expect(fetchMarketDays(cfg, { days: 90, fetchImpl: async () => ({ ok: false, status: 429 }), pauseMs: 0 })).rejects.toThrow(/429/);
    expect(parseMarketChart({}).points.size).toBe(0);
  });

  it("joins selling per organization and starts when bot sales became fully attributable", async () => {
    const days = await fetchMarketDays(cfg, { days: 90, fetchImpl, pauseMs: 0 });
    const ledger = { entities: [{ id: "a" }, { id: "b" }], developerWallets: [{ address: "0xa", entity: "a" }], botCluster: { entity: "b", sharePeriods: [{ from: "2020-01-01T00:00:00Z" }, { from: "2026-10-16T05:00:00Z" }] } };
    const rows = sellingDays([{ headline: true, wallet: "0xa", date: "2026-10-16", amount: 22 }], [{ date: "2026-10-16", amount: 44, devShare: 0.5 }], ledger, days);
    expect(rows.map((r) => r.date)).toEqual(["2026-10-16", "2026-10-17"]);
    expect(rows[0].sold).toEqual({ a: 22, b: 22 });
    expect(rows[0].share.b).toBeCloseTo((22 * 1.5) / 220);
    expect(rows[1].share).toBeNull();
  });
});
