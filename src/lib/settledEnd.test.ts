import { describe, expect, it } from "vitest";
import { DAY_MS, settledEndMs, walletSetChangesFor } from "./settledEnd";

const NOW = new Date("2026-11-06T15:30:00Z");
const TODAY = Date.parse("2026-11-06");

describe("settledEndMs", () => {
  it("uses asOf.date + 1 day (exclusive end; asOf is the last settled day)", () => {
    expect(settledEndMs({ asOf: { date: "2026-11-03" } }, NOW)).toBe(Date.parse("2026-11-04"));
  });
  it("falls back to today 00:00 UTC", () => {
    expect(settledEndMs({}, NOW)).toBe(TODAY);
    expect(settledEndMs(null, NOW)).toBe(TODAY);
  });
  it("ignores an unparseable asOf", () => {
    expect(settledEndMs({ asOf: { date: "bad" } }, NOW)).toBe(TODAY);
  });
  it("settled:false excludes the in-progress asOf day (end = asOf.date 00:00Z)", () => {
    expect(settledEndMs({ asOf: { date: "2026-11-06", settled: false } }, NOW)).toBe(TODAY);
    expect(settledEndMs({ asOf: { date: "2026-11-05", settled: true } }, NOW)).toBe(TODAY);
  });
  it("settled:false with no date ends after the last available row, else today", () => {
    const unsettled = { asOf: { date: null, settled: false } };
    expect(settledEndMs(unsettled, NOW, Date.parse("2026-11-02"))).toBe(Date.parse("2026-11-03"));
    expect(settledEndMs(unsettled, NOW, Date.parse("2026-11-02T23:59:59Z"))).toBe(Date.parse("2026-11-03"));
    expect(settledEndMs(unsettled, NOW)).toBe(TODAY);
    expect(settledEndMs(unsettled, NOW, null)).toBe(TODAY);
    expect(settledEndMs(unsettled, NOW, NaN)).toBe(TODAY);
    expect(settledEndMs(unsettled, NOW, Date.parse("2026-11-06"))).toBe(TODAY); // never past today
    expect(settledEndMs({}, NOW, Date.parse("2026-11-02"))).toBe(TODAY); // no asOf: unchanged
  });
});

describe("walletSetChangesFor", () => {
  const ev = (id: string, date: string, summary: string, backfillStatus = "partial") => ({
    id,
    date,
    type: "exclusion-add" as const,
    summary,
    affects: { artifacts: [], metrics: ["cexBalance"] },
    backfillStatus: backfillStatus as "partial",
  });
  const changelog = {
    schemaVersion: 1,
    generatedAt: "",
    events: [ev("a", "2026-11-02", "Added Kraken hot wallets"), ev("b", "2026-11-03", "Relabel KuCoin vault"), ev("c", "2026-09-01", "Kraken old")],
  };
  it("returns events inside the window that name the exchange", () => {
    const r = walletSetChangesFor(changelog, "Kraken", TODAY - 7 * DAY_MS, TODAY);
    expect(r.map((e) => e.id)).toEqual(["a"]);
  });
  it("does not match a different exchange or substring of a word", () => {
    expect(walletSetChangesFor(changelog, "OKX", TODAY - 7 * DAY_MS, TODAY)).toEqual([]);
  });

  // Real shape from public/data/classification-changelog.json (backfillStatus "complete").
  const kraken = {
    id: "2026-07-22-cex-hot-wallets-add-22",
    date: "2026-07-22",
    type: "exclusion-add" as const,
    summary: "Added 22 missing CEX hot wallets to cexSet (Kraken 1.47B TEL, Uphold 17.3M TEL)",
    affects: {
      artifacts: ["cex-balance-history", "exchange-flow-history", "tier-outflows", "holder-transitions", "holders-history"],
      metrics: ["cexBalance", "retail.count", "cumulativeHolders"],
    },
    backfillStatus: "complete" as const,
  };
  const real = { schemaVersion: 1, generatedAt: "", events: [kraken] };
  const from = Date.parse("2026-07-01"), to = Date.parse("2026-08-01");
  it("flags a backfilled Kraken event inside the window", () => {
    expect(walletSetChangesFor(real, "Kraken", from, to).map((e) => e.id)).toEqual([kraken.id]);
    expect(walletSetChangesFor(real, "Uphold", from, to)).toHaveLength(1);
  });
  it("skips it outside the window, for other exchanges, or without cexBalance", () => {
    expect(walletSetChangesFor(real, "Kraken", to, to + 30 * DAY_MS)).toEqual([]);
    expect(walletSetChangesFor(real, "Binance", from, to)).toEqual([]);
    const noCex = { ...real, events: [{ ...kraken, affects: { artifacts: [], metrics: ["retail.count"] } }] };
    expect(walletSetChangesFor(noCex, "Kraken", from, to)).toEqual([]);
  });
});
