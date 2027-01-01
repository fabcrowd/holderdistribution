import { describe, expect, it } from "vitest";
import { dayMsOf, resolvePeriod } from "@/lib/period";
import { lastDayOf, visibleRanges } from "./usePagePeriod";
import type { HolderHistoryEntry } from "./useHoldersHistoryData";

const NOW = Date.parse("2026-11-05T12:00:00Z");
const DAY = 86_400_000;

/** One row per UTC day, `count` days ending on `last`; generatedAt is the next morning. */
const history = (last: string, count: number): HolderHistoryEntry[] =>
  Array.from({ length: count }, (_, i) => {
    const ms = dayMsOf(last) - (count - 1 - i) * DAY;
    // Only the dates matter here.
    return { date: new Date(ms).toISOString().slice(0, 10), generatedAt: new Date(ms + DAY + 7 * 3_600_000).toISOString() } as HolderHistoryEntry;
  });

describe("lastDayOf", () => {
  it("is the day of the last row's `date`, not of when it was generated", () => {
    expect(lastDayOf(history("2026-11-02", 3), NOW)).toBe(dayMsOf("2026-11-02"));
  });

  it("falls back to yesterday (UTC) while the history is loading or empty", () => {
    expect(lastDayOf(undefined, NOW)).toBe(dayMsOf("2026-11-04"));
    expect(lastDayOf([], NOW)).toBe(dayMsOf("2026-11-04"));
  });
});

describe("visibleRanges", () => {
  const ids = (entries: ReturnType<typeof history> | undefined, selected: Parameters<typeof resolvePeriod>[0] = "ytd") =>
    visibleRanges(entries, resolvePeriod(selected, dayMsOf("2026-11-04"))).map((r) => r.id);

  it("shows every option while the history is loading", () => {
    expect(ids(undefined)).toEqual(["1d", "7d", "30d", "90d", "ytd", "1y"]);
  });

  it("lists an option only when the history covers its baseline; 1D and YTD always", () => {
    // 31 rows: the oldest is exactly the 30-day baseline.
    expect(ids(history("2026-11-04", 31))).toEqual(["1d", "7d", "30d", "ytd"]);
    expect(ids(history("2026-11-04", 3))).toEqual(["1d", "ytd"]);
  });

  it("still lists a range whose baseline row is one day missing", () => {
    // Oct 28 is the 7D baseline.
    const holed = history("2026-11-04", 31).filter((e) => e.date !== "2026-10-28");
    expect(ids(holed)).toEqual(["1d", "7d", "30d", "ytd"]);
  });

  it("lists what a 40 day history reaches back to", () => {
    expect(ids(history("2026-11-04", 40))).toEqual(["1d", "7d", "30d", "ytd"]);
  });

  it("keeps the selected option even when the history does not cover it", () => {
    expect(ids(history("2026-11-04", 3), "1y")).toEqual(["1d", "ytd", "1y"]);
  });
});
