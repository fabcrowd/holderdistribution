import { describe, expect, it } from "vitest";
import { adjustExchangeHistory, buildExchangeView, exchangeBalanceChange, untrackedReason } from "./exchangeView";
import { dayMsOf, resolvePeriod } from "@/lib/period";
import type { CexExchangeTotals, CexExchangeWallet, CexFlowSnapshot } from "@/hooks/useHolderSnapshot";
import type { SupplyReconciliationItem } from "@/hooks/useSupplyReconciliation";
import { feedAsOf, withFeedAsOf } from "@/hooks/useFeedAsOf";
import type { CexHistoryEntry } from "@/hooks/useCexBalanceHistory";

const wallet = (address: string, currentBalance: number, previousBalance = currentBalance): CexExchangeWallet => ({
  address,
  currentBalance,
  previousBalance,
});

const exchange = (name: string, wallets: CexExchangeWallet[]): CexExchangeTotals => {
  const sum = (pick: (w: CexExchangeWallet) => number) => wallets.reduce((a, w) => a + pick(w), 0);
  const delta = (w: CexExchangeWallet) => w.currentBalance - (w.previousBalance ?? 0);
  return {
    name,
    walletCount: wallets.length,
    walletCountWithBalance: wallets.filter((w) => w.currentBalance > 0).length,
    previousWalletCountWithBalance: wallets.filter((w) => (w.previousBalance ?? 0) > 0).length,
    currentBalance: sum((w) => w.currentBalance),
    previousBalance: sum((w) => w.previousBalance ?? 0),
    inflow: sum((w) => Math.max(delta(w), 0)),
    outflow: sum((w) => Math.max(-delta(w), 0)),
    net: sum(delta),
    wallets,
  };
};

const snapshot = (...exchanges: CexExchangeTotals[]): CexFlowSnapshot => ({
  overall: { ...exchange("all", exchanges.flatMap((e) => e.wallets ?? [])) },
  exchanges,
});

const item = (address: string, category: string): SupplyReconciliationItem => ({
  address,
  category,
  name: "Label",
  balance: 1,
  counted: false,
});

const alpha = () => exchange("Alpha", [wallet("0xaa01", 100, 90), wallet("0xaa02", 50, 70)]);
const beta = () => exchange("Beta", [wallet("0xbb01", 30)]);

describe("buildExchangeView", () => {
  it("returns the input without reconciliation data", () => {
    const cex = snapshot(alpha(), beta());
    for (const items of [undefined, null, []]) {
      expect(buildExchangeView(cex, items)).toEqual({
        total: 180,
        exchanges: cex.exchanges,
        moved: [],
        movedTotal: 0,
        fullyMovedExchanges: [],
      });
    }
  });

  it("returns the input when nothing overlaps or the label is cex", () => {
    const view = buildExchangeView(snapshot(alpha(), beta()), [item("0xcc01", "escrow"), item("0xaa01", "cex")]);
    expect(view).toMatchObject({ total: 180, moved: [], movedTotal: 0 });
  });

  it("takes one wallet out and keeps the rest of the exchange", () => {
    const view = buildExchangeView(snapshot(alpha(), beta()), [item("0xaa01", "escrow")]);
    expect(view.total).toBe(80);
    expect(view.moved).toEqual([{ exchange: "Alpha", address: "0xaa01", balance: 100, category: "escrow", name: "Label" }]);
    expect(view.movedTotal).toBe(100);
    expect(view.fullyMovedExchanges).toEqual([]);
    expect(view.exchanges[0]).toEqual(exchange("Alpha", [wallet("0xaa02", 50, 70)]));
    expect(view.exchanges[1].name).toBe("Beta");
  });

  it("drops an exchange whose funded wallets all moved", () => {
    const view = buildExchangeView(snapshot(alpha(), beta()), [item("0xbb01", "treasury")]);
    expect(view.exchanges.map((e) => e.name)).toEqual(["Alpha"]);
    expect(view.fullyMovedExchanges).toEqual(["Beta"]);
    expect(view.total).toBe(150);
  });

  it("matches hex addresses in any case", () => {
    const view = buildExchangeView(snapshot(beta()), [item("0xBB01", "escrow")]);
    expect(view.movedTotal).toBe(30);
  });

  it("does not fold case on other addresses", () => {
    const cex = snapshot(exchange("Gamma", [wallet("AbCdEf", 10)]));
    expect(buildExchangeView(cex, [item("abcdef", "escrow")]).moved).toEqual([]);
    expect(buildExchangeView(cex, [item("AbCdEf", "escrow")]).movedTotal).toBe(10);
  });

  it("is empty without an exchange block", () => {
    expect(buildExchangeView(null, [])).toMatchObject({ total: 0, exchanges: [] });
  });
});

describe("adjustExchangeHistory", () => {
  const entries = () =>
    withFeedAsOf<CexHistoryEntry>(
      [
        { date: "2026-12-29", exchanges: { Alpha: 150, Beta: 30 }, total: 180 },
        { date: "2026-12-30", exchanges: { Alpha: 160 }, total: 160 },
      ],
      { asOf: { date: "2026-12-30" } },
    );

  it("removes a fully moved exchange and reduces totals by exactly its balance", () => {
    const out = adjustExchangeHistory(entries(), ["Beta"]);
    expect(out).toEqual([
      { date: "2026-12-29", exchanges: { Alpha: 150 }, total: 150 },
      { date: "2026-12-30", exchanges: { Alpha: 160 }, total: 160 },
    ]);
    expect(feedAsOf(out)).toEqual({ date: "2026-12-30" });
  });

  it("returns the input when nothing moved", () => {
    const input = entries();
    expect(adjustExchangeHistory(input, [])).toBe(input);
  });
});

describe("exchangeBalanceChange", () => {
  const period = resolvePeriod("7d", dayMsOf("2026-03-10"));
  const row = (date: string, total: number): CexHistoryEntry => ({ date, exchanges: {}, total });
  const history = [row("2026-03-03", 100), row("2026-03-10", 160)];

  it("is the end row minus the start row, whatever the current total", () => {
    for (const current of [160, 500, undefined]) {
      expect(exchangeBalanceChange(history, period, current)).toMatchObject({ change: 60, startTotal: 100, endTotal: 160, sinceMs: null });
    }
  });

  it("names the end row's day only when the current total is another figure", () => {
    expect(exchangeBalanceChange(history, period, 160.4)?.throughMs).toBeNull();
    expect(exchangeBalanceChange(history, period, 500)?.throughMs).toBe(dayMsOf("2026-03-10"));
  });

  it("names the end row's day when the history stops early", () => {
    const stale = [row("2026-03-03", 100), row("2026-03-08", 160)];
    expect(exchangeBalanceChange(stale, period, 160)?.throughMs).toBe(dayMsOf("2026-03-08"));
  });

  const reclassified = (date: string, type = "cex-relabel") => ({
    schemaVersion: 1,
    generatedAt: "",
    events: [{ id: date, date, type: type as "cex-relabel", summary: "Moved.", affects: { artifacts: [], metrics: ["cexBalance"] }, backfillStatus: "not-planned" as const }],
  });
  const daily = [row("2026-03-03", 100), row("2026-03-06", 500), row("2026-03-07", 510), row("2026-03-10", 540)];

  it("measures from the first row on or after the break day", () => {
    expect(exchangeBalanceChange(daily, period, 540, reclassified("2026-03-06"))).toMatchObject({
      change: 40,
      startTotal: 500,
      startDayMs: dayMsOf("2026-03-06"),
      sinceMs: dayMsOf("2026-03-06"),
      reason: "reclassified",
      breakMs: dayMsOf("2026-03-06"),
    });
    expect(exchangeBalanceChange(daily, period, 540, reclassified("2026-03-05"))).toMatchObject({ change: 40, sinceMs: dayMsOf("2026-03-06"), breakMs: dayMsOf("2026-03-05") });
    expect(exchangeBalanceChange(daily, period, 540, reclassified("2026-03-06", "other"))?.reason).toBe("remeasured");
  });

  it("keeps the period's own rows, without a reason, when nothing after the break can be compared", () => {
    const pick = exchangeBalanceChange(daily, period, 540, reclassified("2026-03-10"));
    expect(pick).toMatchObject({ change: 440, startDayMs: dayMsOf("2026-03-03"), sinceMs: null });
    expect(pick?.reason).toBeUndefined();
  });

  it("is unchanged by an empty changelog or a break outside the period", () => {
    const plain = exchangeBalanceChange(daily, period, 540);
    expect(exchangeBalanceChange(daily, period, 540, { schemaVersion: 1, generatedAt: "", events: [] })).toStrictEqual(plain);
    expect(exchangeBalanceChange(daily, period, 540, reclassified("2026-03-01"))).toStrictEqual(plain);
    // After the end row's day: both rows are on the old basis.
    expect(exchangeBalanceChange(daily, period, 540, reclassified("2026-03-11"))).toStrictEqual(plain);
  });

  const named = (date: string, exchanges: Record<string, number>): CexHistoryEntry => ({
    date,
    exchanges,
    total: Object.values(exchanges).reduce((a, b) => a + b, 0),
  });
  const changeOf = (start: Record<string, number>, end: Record<string, number>) =>
    exchangeBalanceChange([named("2026-03-03", start), named("2026-03-10", end)], period, undefined);

  it("leaves out an exchange only in the end row", () => {
    expect(changeOf({ A: 100 }, { A: 130, B: 500 })).toMatchObject({
      change: 30,
      startTotal: 100,
      endTotal: 130,
      compared: 1,
      added: { count: 1, total: 500 },
      dropped: { count: 0, total: 0 },
      sameExchanges: "The change counts the 1 exchange tracked on both days. 1 exchange added to tracking since Mar 3 (500) is left out.",
    });
  });

  it("leaves out exchanges only in the start row", () => {
    expect(changeOf({ A: 100, B: 40, C: 60, D: 7 }, { A: 90, D: 7 })).toMatchObject({
      change: -10,
      startTotal: 107,
      endTotal: 97,
      compared: 2,
      dropped: { count: 2, total: 100 },
      sameExchanges: "The change counts the 2 exchanges tracked on both days. 2 exchanges no longer tracked (100 on Mar 3) are left out.",
    });
  });

  it("says both when exchanges were added and dropped", () => {
    expect(changeOf({ A: 100, B: 40 }, { A: 110, C: 9, D: 1 })).toMatchObject({
      change: 10,
      sameExchanges:
        "The change counts the 1 exchange tracked on both days. 2 exchanges added to tracking since Mar 3 (10) are left out. 1 exchange no longer tracked (40 on Mar 3) is left out.",
    });
  });

  it("is the difference of the rows' totals, with no note, when both name the same exchanges", () => {
    // A total that is not the sum of its parts stays the row's total.
    const start = { ...named("2026-03-03", { A: 0.1, B: 0.2 }), total: 0.4 };
    const end = { ...named("2026-03-10", { A: 0.7, B: 0.1 }), total: 0.9 };
    const pick = exchangeBalanceChange([start, end], period, undefined);
    expect([pick?.change, pick?.startTotal, pick?.endTotal]).toStrictEqual([end.total - start.total, start.total, end.total]);
    expect(pick).not.toHaveProperty("sameExchanges");
  });

  it("counts a recorded zero as tracked", () => {
    const pick = changeOf({ A: 100, B: 0 }, { A: 100, B: 25 });
    expect(pick).toMatchObject({ change: 25, compared: 2, added: { count: 0, total: 0 } });
    expect(pick).not.toHaveProperty("sameExchanges");
  });

  it("mentions what is left out only from a thousandth of the larger row total", () => {
    // The end row totals 100,000 in each, so the threshold is 100.
    const below = changeOf({ A: 90_000 }, { A: 99_901, New: 99 });
    expect(below).toMatchObject({ change: 9_901, endTotal: 99_901, added: { count: 1, total: 99 } });
    expect(below).not.toHaveProperty("sameExchanges");
    expect(untrackedReason(below, "New", 99)).toBe("added to tracking after Mar 3");
    expect(changeOf({ A: 90_000 }, { A: 99_900, New: 100 })).toHaveProperty("sameExchanges");
    // Added and dropped count together, against the start row when it is the larger.
    expect(changeOf({ A: 99_940, Old: 60 }, { A: 90_000, New: 39 })).not.toHaveProperty("sameExchanges");
    expect(changeOf({ A: 99_940, Old: 60 }, { A: 90_000, New: 40 })).toHaveProperty("sameExchanges");
  });

  it("is null when the two rows share no exchange", () => {
    expect(changeOf({ A: 100 }, { B: 100 })).toBeNull();
  });

  it("compares the exchanges of the break day's row after a break", () => {
    const rows = [named("2026-03-03", { A: 1 }), named("2026-03-06", { A: 100, B: 5 }), named("2026-03-10", { A: 130, B: 6, C: 50 })];
    expect(exchangeBalanceChange(rows, period, undefined, reclassified("2026-03-06"))).toMatchObject({
      change: 31,
      compared: 2,
      added: { count: 1, total: 50 },
      sinceMs: dayMsOf("2026-03-06"),
    });
  });

  it("gives a reason for an exchange that is not in both rows", () => {
    const pick = changeOf({ A: 1, Gone: 2 }, { A: 1, New: 3 });
    expect(untrackedReason(pick, "New", 3)).toBe("added to tracking after Mar 3");
    expect(untrackedReason(pick, "Gone", 0)).toBe("no longer tracked after Mar 3");
    expect(untrackedReason(pick, "A", 1)).toBeNull();
    // In neither row: a zero the feed did not record, or an exchange newer than the history.
    expect(untrackedReason(pick, "Idle", 0)).toBeNull();
    expect(untrackedReason(pick, "Later", 4)).toBe("added to tracking after Mar 3");
  });

  it("is null without a history or a measurable change", () => {
    expect(exchangeBalanceChange(undefined, period, 1)).toBeNull();
    expect(exchangeBalanceChange([row("2026-03-01", 1)], period, 1)).toBeNull();
  });
});
