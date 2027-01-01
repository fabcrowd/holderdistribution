// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react-dom/test-utils";
import { createRoot } from "react-dom/client";
import { useExchangeView, type UseExchangeView } from "./useExchangeView";
import { feedAsOf, withFeedAsOf } from "@/hooks/useFeedAsOf";
import type { CexExchangeTotals, CexExchangeWallet } from "@/hooks/useHolderSnapshot";

const state = vi.hoisted(() => ({
  snapshot: {} as Record<string, unknown>,
  reconciliation: {} as Record<string, unknown>,
  history: {} as Record<string, unknown>,
  project: { ticker: "STUB" },
}));

vi.mock("@/hooks/useProject", () => ({ useProject: () => ({ slug: "stub", project: state.project }) }));
vi.mock("@/hooks/useHolderSnapshot", () => ({ useHolderLiteSnapshot: () => state.snapshot }));
vi.mock("@/hooks/useSupplyReconciliation", () => ({ useSupplyReconciliation: () => state.reconciliation }));
vi.mock("@/hooks/useCexBalanceHistory", () => ({ useCexBalanceHistory: () => state.history }));

const wallet = (address: string, currentBalance: number): CexExchangeWallet => ({
  address,
  currentBalance,
  previousBalance: currentBalance,
});

const exchange = (name: string, wallets: CexExchangeWallet[]): CexExchangeTotals => {
  const total = wallets.reduce((sum, w) => sum + w.currentBalance, 0);
  return {
    name,
    walletCount: wallets.length,
    walletCountWithBalance: wallets.length,
    previousWalletCountWithBalance: wallets.length,
    currentBalance: total,
    previousBalance: total,
    inflow: 0,
    outflow: 0,
    net: 0,
    wallets,
  };
};

const item = (address: string, category: string) => ({ address, category, name: null, balance: 1, counted: false });

const EXCHANGES = [
  exchange("Alpha", [wallet("0xaa01", 2_000_000), wallet("0xaa02", 500_000)]),
  exchange("Beta", [wallet("0xbb01", 3_000_000)]),
];

const rows = () =>
  withFeedAsOf(
    [
      { date: "2026-11-01", exchanges: { Alpha: 10, Beta: 4 }, total: 14 },
      { date: "2026-11-02", exchanges: { Alpha: 12, Beta: 5 }, total: 17 },
    ],
    { asOf: { date: "2026-11-02" } },
  );

const relabel = (...items: ReturnType<typeof item>[]) => {
  state.reconciliation = { data: { items }, isLoading: false };
};

beforeEach(() => {
  state.snapshot = { data: { cex: { exchanges: EXCHANGES } }, isLoading: false, isError: false };
  state.reconciliation = { data: null, isLoading: false };
  state.history = { data: rows(), isLoading: false };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Renders the hook; `renders` collects each render's result. */
const mount = () => {
  const renders: UseExchangeView[] = [];
  const Probe = () => {
    renders.push(useExchangeView());
    return null;
  };
  const root = createRoot(document.createElement("div"));
  const render = () => act(() => root.render(<Probe />));
  render();
  return { renders, render, unmount: () => act(() => root.unmount()) };
};

const run = (): UseExchangeView => {
  const { renders, unmount } = mount();
  unmount();
  return renders[0];
};

describe("useExchangeView", () => {
  it("gives the raw exchange list and no note without reconciliation data", () => {
    // Feed absent, feed without items, and a failed fetch (404 included).
    for (const reconciliation of [{ data: null }, { data: {} }, { data: undefined, isError: true }]) {
      state.reconciliation = { ...reconciliation, isLoading: false };
      const result = run();
      expect(result.view?.exchanges).toEqual(EXCHANGES);
      expect(result.view?.total).toBe(5_500_000);
      expect(result.history).toBe(state.history.data);
      expect(result.moved).toEqual([]);
      expect(result.movedNote).toBeNull();
      expect(result.isLoading).toBe(false);
      expect(result.isError).toBe(false);
    }
  });

  it("has no view or history while the reconciliation loads, then the adjusted ones", () => {
    state.reconciliation = { data: undefined, isLoading: true };
    const { renders, render, unmount } = mount();
    expect([renders[0].view, renders[0].history, renders[0].isLoading]).toEqual([null, undefined, true]);
    relabel(item("0xbb01", "escrow"));
    render();
    unmount();
    const loaded = renders[renders.length - 1];
    expect(loaded.view?.total).toBe(2_500_000);
    expect(loaded.history?.map((r) => r.total)).toEqual([10, 12]);
    expect(loaded.isLoading).toBe(false);
  });

  it("lowers the total by exactly the moved wallet's balance and lists it", () => {
    relabel(item("0xaa02", "escrow"));
    const result = run();
    expect(result.view?.total).toBe(5_000_000);
    expect(result.moved).toMatchObject([{ exchange: "Alpha", address: "0xaa02", balance: 500_000, category: "escrow" }]);
    // A partly moved exchange stays in the history as recorded.
    expect(result.history).toEqual(rows());
  });

  it("removes a fully moved exchange from the list and from every history row", () => {
    relabel(item("0xbb01", "escrow"));
    const result = run();
    expect(result.view?.exchanges.map((e) => e.name)).toEqual(["Alpha"]);
    expect(result.history?.map((r) => r.exchanges)).toEqual([{ Alpha: 10 }, { Alpha: 12 }]);
    expect(result.history?.map((r) => r.total)).toEqual([10, 12]);
    expect(feedAsOf(result.history)).toEqual({ date: "2026-11-02" });
  });

  it("names the amount, the project's ticker, the exchange and the category", () => {
    relabel(item("0xbb01", "escrow"));
    expect(run().movedNote).toBe("3.00M STUB in Beta is counted under Escrow in Supply, not as an exchange balance.");
  });

  it("groups several wallets by exchange and category in one sentence", () => {
    relabel(item("0xaa01", "treasury"), item("0xaa02", "treasury"), item("0xbb01", "custodian"));
    expect(run().movedNote).toBe(
      "2.50M STUB in Alpha is counted under Treasury and 3.00M STUB in Beta under Custodian in Supply, not as exchange balances.",
    );
  });

  it("sets isError when the snapshot fails", () => {
    state.snapshot = { data: undefined, isLoading: false, isError: true };
    const result = run();
    expect(result.isError).toBe(true);
    expect(result.view).toBeNull();
    expect(result.history).toBeUndefined();
  });

  it("has no view or history while the snapshot loads", () => {
    state.snapshot = { data: undefined, isLoading: true, isError: false };
    const result = run();
    expect(result.isLoading).toBe(true);
    expect(result.view).toBeNull();
    expect(result.history).toBeUndefined();
  });

  it("returns the same object between renders when inputs do not change", () => {
    relabel(item("0xbb01", "escrow"));
    const { renders, render, unmount } = mount();
    render();
    unmount();
    expect(renders).toHaveLength(2);
    expect(renders[1]).toBe(renders[0]);
  });
});
