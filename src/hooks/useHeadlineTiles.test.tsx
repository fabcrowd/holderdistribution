import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { useHeadlineTiles } from "./useHeadlineTiles";
import { resolvePeriod } from "@/lib/period";

const state = vi.hoisted(() => ({ entries: [] as unknown[], events: [] as unknown[] }));
vi.mock("./useHoldersHistoryData", () => ({
  useHoldersHistoryData: () => ({ data: { entries: state.entries }, isError: false, isLoading: false, isFetching: false }),
}));
vi.mock("./useExchangeView", () => ({ useExchangeView: () => ({ history: null, view: null }) }));
vi.mock("./useClassificationChangelog", async () => {
  const lib = await import("@/lib/classificationChangelog");
  return {
    getEventsAffecting: lib.getEventsAffecting,
    useClassificationChangelog: () => ({ data: { schemaVersion: 1, generatedAt: "", events: state.events } }),
  };
});

const week = resolvePeriod("7d", Date.parse("2026-11-10"));
state.entries = [3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({
  date: `2026-11-${String(n).padStart(2, "0")}`,
  combined: { holderCount: n * 100, totalBalance: n * 1000 },
}));

const event = (date: string, metrics: string[], type = "cex-relabel", at?: string) => ({
  id: date,
  date,
  type,
  summary: "Moved.",
  affects: { artifacts: [], metrics },
  backfillStatus: "not-planned",
  ...(at ? { breaksSeries: { metrics, at } } : {}),
});

const read = () => {
  let out!: ReturnType<typeof useHeadlineTiles>;
  const Probe = () => {
    out = useHeadlineTiles({ view: "combined", period: week });
    return null;
  };
  renderToStaticMarkup(<Probe />);
  return out;
};

describe("useHeadlineTiles after a reclassification", () => {
  it("has no re-measured comparison without one", () => {
    state.events = [];
    expect(read().measured).toEqual({ holders: null, retailHeld: null });
  });

  it("measures each figure from its own latest event and leaves the baseline comparison", () => {
    state.events = [event("2026-11-05", ["retail.count", "retail.balance"]), event("2026-11-07", ["retail.count"])];
    const { historicalDelta, measured, events } = read();
    expect(historicalDelta?.holderCount).toBe(300);
    expect(events.holders).toHaveLength(2);
    expect(measured.holders).toMatchObject({ holderCount: 700, reason: "reclassified", breakMs: Date.parse("2026-11-07") });
    expect(measured.retailHeld).toMatchObject({ totalBalance: 5000, breakMs: Date.parse("2026-11-05") });
  });

  it("starts at the data's break day when that is later than the event, and names a measurement change", () => {
    state.events = [event("2026-11-05", ["retail.count"], "other", "2026-11-08")];
    expect(read().measured.holders).toMatchObject({ holderCount: 800, reason: "remeasured" });
  });

  it("ignores an event dated after the last history row", () => {
    state.events = [];
    const plain = read();
    state.events = [event("2026-11-11", ["retail.count", "retail.balance", "cexBalance"])];
    const { measured, events, compared } = read();
    expect(events).toEqual({ holders: [], concentration: [], retailBalance: [], cex: [] });
    expect(measured).toEqual(plain.measured);
    expect(compared).toEqual(plain.compared);
  });

  it("stays withheld when no later row can be compared", () => {
    state.events = [event("2026-11-10", ["retail.count"])];
    const { measured, events, compared } = read();
    expect(measured.holders).toBeNull();
    expect(events.holders).toHaveLength(1);
    expect(compared.retailWallets.withheld).toHaveLength(1);
  });

  it("gives each panel figure the header's row, and withholds one whose later row lacks it", () => {
    state.events = [event("2026-11-05", ["retail.count", "retail.balance"])];
    const { compared, measured } = read();
    expect(compared.retailWallets).toEqual({ row: measured.holders, withheld: [] });
    expect(compared.retailHeld).toEqual({ row: measured.retailHeld, withheld: [] });
    // These rows carry no tier or concentration breakdown, so those stay blocked.
    expect(compared.tierWallets.withheld).toHaveLength(1);
    expect(compared.concentration.withheld).toHaveLength(1);
  });
});
