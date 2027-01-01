import { describe, expect, it } from "vitest";
import { resolvePeriod, spanLabel } from "@/lib/period";
import { lastCompleteDayMs, outflowsWindow, type TierOutflows } from "@/hooks/useTierOutflows";
import { transitionsWindow } from "@/hooks/useHolderTransitions";
import { completeThroughText, flowsThroughLabel, hasSpan, noFlowDays, noTierFlowsText, windowSpan } from "./coverage";

const day = (iso: string) => Date.parse(iso);
const month = resolvePeriod("30d", day("2026-06-30"));
const ytd = resolvePeriod("ytd", day("2026-06-30"));

const outflows = (from: string, to: string, extra: Partial<TierOutflows> = {}): TierOutflows => ({
  ranges: { "30": { from, to, tiers: {} } },
  ...extra,
});

describe("outflowsWindow", () => {
  it("returns the range's own days and the complete flag", () => {
    expect(outflowsWindow(outflows("2026-06-01", "2026-06-30", { complete: true }), "30d")).toEqual({
      fromMs: day("2026-06-01"), toMs: day("2026-06-30"), complete: true, completeThroughMs: null,
    });
  });

  it("ends on the range's own day and gives the settled asOf day beside it", () => {
    const feed = outflows("2026-06-01", "2026-06-30", { complete: false, asOf: { date: "2026-06-19" } as TierOutflows["asOf"] });
    const window = outflowsWindow(feed, "30d");
    expect(window).toMatchObject({ toMs: day("2026-06-30"), completeThroughMs: day("2026-06-19") });
    expect(hasSpan(windowSpan(month, window, "flow"))).toBe(false);
    expect(noFlowDays(month, window)).toBe(false);
    expect(completeThroughText(month, window!.completeThroughMs!, "ZBCN", window)).toBe(
      "ZBCN flow figures are complete through Jun 19; Jun 20 to Jun 30 are partial.",
    );
    expect(flowsThroughLabel(window, window!.completeThroughMs)).toBe("Flows complete through");
  });

  it("names one partial day on its own, and none for a range that ends on the settled day", () => {
    const june = outflowsWindow(outflows("2026-06-01", "2026-06-30"), "30d");
    expect(completeThroughText(month, day("2026-06-29"), undefined, june)).toBe("Tier flows are complete through Jun 29; Jun 30 is partial.");
    expect(completeThroughText(month, day("2026-06-30"), undefined, june)).toBe("Tier flows are complete through Jun 30.");
    const ends = outflowsWindow(outflows("2026-06-01", "2026-06-30", { complete: true }), "30d");
    expect(flowsThroughLabel(ends, day("2026-06-30"))).toBe("Flows through");
    expect(flowsThroughLabel(null, null)).toBe("Flows through");
  });

  it("names as partial only the figure's own days after the settled one", () => {
    const partial = (from: string) => {
      const window = outflowsWindow(outflows(from, "2026-06-30"), "30d");
      return completeThroughText(month, day("2026-06-20"), undefined, window).split("; ")[1];
    };
    expect(partial("2026-06-30")).toBe("Jun 30 is partial."); // one day
    expect(partial("2026-06-24")).toBe("Jun 24 to Jun 30 are partial."); // starts after the settled day
    expect(partial("2026-06-01")).toBe("Jun 21 to Jun 30 are partial."); // starts before it
  });

  it("sums nothing for a published range that counts no day", () => {
    const feed = outflows("2026-06-01", "2026-06-30", { ranges: { "30": { from: "2026-06-01", to: "2026-06-30", tiers: {}, totalDays: 0 } } });
    expect(noFlowDays(month, outflowsWindow(feed, "30d"))).toBe(true);
  });

  it("does not call a missing feed or range empty of days", () => {
    for (const feed of [undefined, { complete: false, ranges: {} }, outflows("2026-06-01", "2026-06-30")]) {
      expect(noFlowDays(month, outflowsWindow(feed, "7d"))).toBe(false);
    }
  });

  it("keeps a window that starts after the last complete day on its own days", () => {
    const feed = outflows("2026-06-24", "2026-06-30", { complete: false, asOf: { date: "2026-06-19" } as TierOutflows["asOf"] });
    expect(outflowsWindow(feed, "30d")).toMatchObject({ toMs: day("2026-06-30"), completeThroughMs: day("2026-06-19") });
  });

  it("is null for a missing window or one without dates", () => {
    expect(outflowsWindow(undefined, "30d")).toBeNull();
    expect(outflowsWindow({ ranges: {} }, "30d")).toBeNull();
  });
});

describe("an incomplete feed without an as-of day", () => {
  const feed: TierOutflows = {
    complete: false,
    asOf: { date: null } as unknown as TierOutflows["asOf"],
    ranges: {
      "1": { from: "2026-06-18", to: "2026-06-18", tiers: {}, totalDays: 1 },
      "30": { from: "2026-05-20", to: "2026-06-18", tiers: {}, totalDays: 30 },
    },
  };

  it("takes the last complete day from its own range ends", () => {
    expect(outflowsWindow(feed, "1d")?.completeThroughMs).toBe(day("2026-06-18"));
    expect(lastCompleteDayMs(feed)).toBe(day("2026-06-18"));
  });

  it("gives the empty state for a period that starts after them", () => {
    const oneDay = resolvePeriod("1d", day("2026-06-30"));
    const window = outflowsWindow(feed, "1d");
    expect(noFlowDays(oneDay, window)).toBe(true);
    expect(window?.toMs).toBe(day("2026-06-18"));
    expect(noTierFlowsText(oneDay, window)).toBe("No tier flows for these days yet. Tier flows are complete through Jun 18.");
  });

  it("claims no day when it has no range", () => {
    expect(lastCompleteDayMs({ complete: false, ranges: {} })).toBeNull();
  });
});

describe("counted days", () => {
  const window = (totalDays: number) =>
    outflowsWindow(outflows("2026-04-02", "2026-06-30", { complete: true, ranges: { "90": { from: "2026-04-02", to: "2026-06-30", tiers: {}, totalDays } } }), "90d");

  it("prints the real days of a range that counts fewer than its window", () => {
    const quarter = resolvePeriod("90d", day("2026-06-30"));
    expect(window(46)?.fromMs).toBe(day("2026-05-16"));
    expect(spanLabel(quarter, windowSpan(quarter, window(46), "flow"))).toBe("since May 16");
    expect(hasSpan(windowSpan(quarter, window(90), "flow"))).toBe(false);
  });
});

describe("transitionsWindow", () => {
  it("returns the compared snapshot days, with no completeness claim", () => {
    expect(transitionsWindow({ ranges: { "30": { from: "2026-05-31", to: "2026-06-30", matrix: {} } } }, "30d")).toEqual({
      fromMs: day("2026-05-31"), toMs: day("2026-06-30"), complete: null, completeThroughMs: null,
    });
    expect(transitionsWindow(null, "30d")).toBeNull();
  });
});

describe("noFlowDays", () => {
  // A range that ends on its settled day, as a feed that stopped there publishes it.
  const through = (iso: string) =>
    outflowsWindow(outflows("2026-06-01", iso, { complete: false, asOf: { date: iso } as TierOutflows["asOf"] }), "30d");
  const week = resolvePeriod("7d", day("2026-06-30")); // counts Jun 24 to Jun 30

  it("is true when the range ends before the period starts, and says so", () => {
    expect(noFlowDays(week, through("2026-06-23"))).toBe(true);
    expect(noTierFlowsText(week, through("2026-06-23"))).toBe(
      "No tier flows for these days yet. Tier flows are complete through Jun 23.",
    );
    expect(noTierFlowsText(week, through("2026-06-23"), "ZBCN")).toBe(
      "No tier flows for these days yet. ZBCN flow figures are complete through Jun 23.",
    );
  });

  it("keeps a partly covered period, which prints the through note", () => {
    const window = through("2026-06-24");
    expect(noFlowDays(week, window)).toBe(false);
    expect(noFlowDays(month, window)).toBe(false);
    expect(spanLabel(month, windowSpan(month, window, "flow"))).toBe("through Jun 24");
  });

  it("is false for a fully covered period, a complete feed and no window", () => {
    const complete = outflowsWindow(outflows("2026-06-01", "2026-06-30", { complete: true }), "30d");
    expect(noFlowDays(month, complete)).toBe(false);
    expect(hasSpan(windowSpan(month, complete, "flow"))).toBe(false);
    expect(noFlowDays(week, null)).toBe(false);
  });
});

describe("windowSpan", () => {
  const window = (from: string, to: string) => ({ fromMs: day(from), toMs: day(to), complete: null, completeThroughMs: null });

  it("adds nothing when the window covers the period's days", () => {
    expect(hasSpan(windowSpan(month, window("2026-06-01", "2026-06-30"), "flow"))).toBe(false);
    expect(hasSpan(windowSpan(month, window("2026-05-31", "2026-06-30"), "stock"))).toBe(false);
    expect(hasSpan(windowSpan(month, null, "flow"))).toBe(false);
  });

  it("names a late start, an early end, and both", () => {
    expect(spanLabel(month, windowSpan(month, window("2026-06-10", "2026-06-30"), "flow"))).toBe("since Jun 10");
    expect(spanLabel(month, windowSpan(month, window("2026-06-01", "2026-06-18"), "flow"))).toBe("through Jun 18");
    expect(spanLabel(month, windowSpan(month, window("2026-06-10", "2026-06-18"), "flow"))).toBe("Jun 10 to Jun 18");
  });

  it("is exact outside YTD: one day off is printed", () => {
    expect(windowSpan(month, window("2026-05-30", "2026-06-30"), "stock").sinceMs).toBe(day("2026-05-30"));
  });

  it("counts a YTD stock window from Jan 1 as the whole year, a later start not", () => {
    expect(hasSpan(windowSpan(ytd, window("2026-01-01", "2026-06-30"), "stock"))).toBe(false);
    expect(windowSpan(ytd, window("2026-03-05", "2026-06-30"), "stock").sinceMs).toBe(day("2026-03-05"));
    expect(hasSpan(windowSpan(ytd, window("2026-01-01", "2026-06-30"), "flow"))).toBe(false);
  });
});
