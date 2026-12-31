import { afterAll, describe, expect, it, vi } from "vitest";

// A fixed date, set before the module computes its options: on some days the YTD window is as long as another option
// (365 days on Dec 31), and the two labels are then interchangeable.
vi.hoisted(() => vi.useFakeTimers({ now: Date.parse("2026-07-15T12:00:00Z"), toFake: ["Date"] }));
import { RANGE_OPTIONS, rangeLabel, ytdDays } from "./timeRange";

afterAll(() => vi.useRealTimers());

describe("rangeLabel", () => {
  it("labels the calendar-YTD window YTD even when the option list was filtered away", () => {
    const withoutYtd = RANGE_OPTIONS.filter((o) => o.label !== "YTD");
    expect(rangeLabel(ytdDays(), withoutYtd)).toBe("YTD");
  });

  it("uses the option label when present and Nd for unknown windows", () => {
    expect(rangeLabel(30)).toBe("30D");
    expect(rangeLabel(365)).toBe("1Y");
    expect(rangeLabel(17)).toBe("17D");
  });
});
