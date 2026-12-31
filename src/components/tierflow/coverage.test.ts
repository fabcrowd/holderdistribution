import { describe, expect, it } from "vitest";
import { resolvePeriod, spanLabel } from "@/lib/period";
import { outflowsWindow, type TierOutflows } from "@/hooks/useTierOutflows";
import { transitionsWindow } from "@/hooks/useHolderTransitions";
import { hasSpan, noSettledDays, noTierFlowsText, windowSpan } from "./coverage";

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

  it("ends an incomplete feed on its settled asOf day", () => {
    const feed = outflows("2026-06-01", "2026-06-30", { complete: false, asOf: { date: "2026-06-19" } as TierOutflows["asOf"] });
    expect(outflowsWindow(feed, "30d")).toMatchObject({ toMs: day("2026-06-19"), completeThroughMs: day("2026-06-19") });
  });

  it("never inverts a window that starts after the last complete day", () => {
    const feed = outflows("2026-06-24", "2026-06-30", { complete: false, asOf: { date: "2026-06-19" } as TierOutflows["asOf"] });
    expect(outflowsWindow(feed, "30d")).toMatchObject({ toMs: day("2026-06-30"), completeThroughMs: day("2026-06-19") });
  });

  it("is null for a missing window or one without dates", () => {
    expect(outflowsWindow(undefined, "30d")).toBeNull();
    expect(outflowsWindow({ ranges: {} }, "30d")).toBeNull();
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

describe("noSettledDays", () => {
  const through = (iso: string) =>
    outflowsWindow(outflows("2026-06-01", "2026-06-30", { complete: false, asOf: { date: iso } as TierOutflows["asOf"] }), "30d");
  const week = resolvePeriod("7d", day("2026-06-30")); // counts Jun 24 to Jun 30

  it("is true when the period starts after the last complete day, and says so", () => {
    expect(noSettledDays(week, through("2026-06-23"))).toBe(true);
    expect(noTierFlowsText(week, through("2026-06-23"))).toBe(
      "No tier flows for these days yet. Tier flows are complete through Jun 23.",
    );
    expect(noTierFlowsText(week, through("2026-06-23"), "ZBCN")).toBe(
      "No tier flows for these days yet. ZBCN flow figures are complete through Jun 23.",
    );
  });

  it("keeps a partly covered period, which prints the through note", () => {
    const window = through("2026-06-24");
    expect(noSettledDays(week, window)).toBe(false);
    expect(noSettledDays(month, window)).toBe(false);
    expect(spanLabel(month, windowSpan(month, window, "flow"))).toBe("through Jun 24");
  });

  it("is false for a fully covered period, a complete feed and no window", () => {
    const complete = outflowsWindow(outflows("2026-06-01", "2026-06-30", { complete: true }), "30d");
    expect(noSettledDays(month, complete)).toBe(false);
    expect(hasSpan(windowSpan(month, complete, "flow"))).toBe(false);
    expect(noSettledDays(week, null)).toBe(false);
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
