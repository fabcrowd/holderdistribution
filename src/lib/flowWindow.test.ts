import { describe, expect, it } from "vitest";
import { flowWindow, flowOutOfRangeMessage, staleFeedNote } from "./flowWindow";
import { dayMsOf, periodChange, resolvePeriod, type RangeId } from "./period";
import { DAY_MS, settledEndMs } from "./settledEnd";

const NOW = new Date("2026-11-05T12:00:00Z");
const rows = (...dates: string[]) => dates.map((date) => ({ date }));
const period = (id: RangeId, lastDay: string) => resolvePeriod(id, dayMsOf(lastDay));
const MONTH = period("30d", "2026-11-04");

describe("flowWindow", () => {
  it("sums the page period, not the feed's own last rows", () => {
    const w = flowWindow(rows("2025-10-26", "2025-10-27"), MONTH, undefined, NOW);
    expect(w.rows).toEqual([]);
    expect(w.lastMs).toBe(Date.parse("2025-10-27"));
    expect(w.stale).toBe(true);
    expect(w.throughMs).toBe(Date.parse("2025-10-27"));
  });

  it("starts YTD on Jan 1 UTC", () => {
    const w = flowWindow(rows("2025-12-31", "2026-01-01", "2026-11-04"), period("ytd", "2026-11-04"), undefined, NOW);
    expect(w.rows.map((r) => r.date)).toEqual(["2026-01-01", "2026-11-04"]);
    expect(w.stale).toBe(false);
    expect(w.sinceMs).toBeNull();
  });

  it("flags stale only past 3 days", () => {
    expect(flowWindow(rows("2026-11-02"), MONTH, undefined, NOW).stale).toBe(false);
    expect(flowWindow(rows("2026-11-01"), MONTH, undefined, NOW).stale).toBe(true);
  });

  it("handles an empty feed", () => {
    expect(flowWindow([], MONTH, undefined, NOW)).toEqual({ rows: [], lastMs: null, stale: false, sinceMs: null, throughMs: null });
  });

  it("formats the messages with a UTC date", () => {
    const ms = Date.parse("2025-10-27");
    expect(staleFeedNote(ms)).toBe("Data through Oct 27, 2025");
    expect(flowOutOfRangeMessage(ms)).toBe("No exchange-flow data in this range. Feed has data through Oct 27, 2025.");
  });
});

describe("flowWindow with a shared settled end", () => {
  const rows = ["2026-10-29", "2026-10-30", "2026-11-04", "2026-11-05", "2026-11-06"].map((date) => ({ date }));
  const now = new Date("2026-11-06T12:00:00Z");

  it("drops today's partial row: no asOf, end = today 00:00", () => {
    const w = flowWindow(rows, period("7d", "2026-11-06"), settledEndMs(null, now), now);
    expect(w.rows.map((r) => r.date)).toEqual(["2026-11-04", "2026-11-05"]);
    expect(w.throughMs).toBe(Date.parse("2026-11-05"));
  });

  it("includes the asOf day itself (asOf 2026-11-05, 1 day)", () => {
    const w = flowWindow(rows, period("1d", "2026-11-05"), settledEndMs({ asOf: { date: "2026-11-05" } }, now), now);
    expect(w.rows.map((r) => r.date)).toEqual(["2026-11-05"]);
  });

  it("flow window and balance change cover the same days", () => {
    const daily = Array.from({ length: 320 }, (_, i) => ({ date: new Date(Date.parse("2025-12-25") + i * DAY_MS).toISOString().slice(0, 10) }));
    const endMs = settledEndMs({ asOf: { date: "2026-11-05" } }, now);
    for (const id of ["1d", "7d", "ytd"] as const) {
      const p = period(id, "2026-11-05");
      const flowDays = flowWindow(daily, p, endMs, now).rows.map((r) => r.date);
      const b = periodChange(daily, p, (r) => dayMsOf(r.date))!;
      // Balance delta = end-of-end minus end-of-start, i.e. days (start, end].
      const balanceDays = daily.filter((r) => dayMsOf(r.date) > b.startDayMs && dayMsOf(r.date) <= b.endDayMs).map((r) => r.date);
      expect(flowDays).toEqual(balanceDays);
      expect(flowDays).toHaveLength(p.days);
      expect(flowDays[flowDays.length - 1]).toBe("2026-11-05");
    }
  });

  it("YTD with the last day on Dec 31 covers that whole year and nothing else", () => {
    const daily = ["2024-12-31", "2025-01-01", "2025-12-31", "2026-01-01"].map((date) => ({ date }));
    const jan1 = new Date("2026-01-01T10:00:00Z");
    const w = flowWindow(daily, period("ytd", "2025-12-31"), settledEndMs(null, jan1), jan1);
    expect(w.rows.map((r) => r.date)).toEqual(["2025-01-01", "2025-12-31"]);
  });
});
