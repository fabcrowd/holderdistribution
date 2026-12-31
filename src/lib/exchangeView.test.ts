import { describe, expect, it } from "vitest";
import { adjustExchangeHistory, buildExchangeView } from "./exchangeView";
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
