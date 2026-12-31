import { describe, expect, it } from "vitest";
import {
  DEFAULT_RANGE,
  RANGES,
  dayMsOf,
  flowSpan,
  formatDay,
  parseRangeParam,
  periodChange,
  periodChangeAfterBreaks,
  periodRows,
  periodSeries,
  resolvePeriod,
  spanLabel,
  stockSpan,
  type RangeId,
} from "./period";

const DAY = 86_400_000;
const d = (date: string) => Date.parse(date);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const series = (from: string, to: string) => {
  const out: Array<{ date: string }> = [];
  for (let t = d(from); t <= d(to); t += DAY) out.push({ date: iso(t) });
  return out;
};
const getDay = (p: { date: string }) => dayMsOf(p.date);

describe("resolvePeriod", () => {
  // [last day, id, days, startMs day, baseline day]
  const cases: Array<[string, RangeId, number, string, string]> = [
    ["2026-12-30", "1d", 1, "2026-12-30", "2026-12-29"],
    ["2026-12-30", "7d", 7, "2026-12-24", "2026-12-23"],
    ["2026-12-30", "30d", 30, "2026-12-01", "2026-11-30"],
    ["2026-12-30", "90d", 90, "2026-10-02", "2026-10-01"],
    ["2026-12-30", "ytd", 364, "2026-01-01", "2025-12-31"],
    ["2026-12-30", "1y", 365, "2025-12-31", "2025-12-30"],
    ["2026-12-31", "1d", 1, "2026-12-31", "2026-12-30"],
    ["2026-12-31", "7d", 7, "2026-12-25", "2026-12-24"],
    ["2026-12-31", "30d", 30, "2026-12-02", "2026-12-01"],
    ["2026-12-31", "90d", 90, "2026-10-03", "2026-10-02"],
    ["2026-12-31", "ytd", 365, "2026-01-01", "2025-12-31"],
    ["2026-12-31", "1y", 365, "2026-01-01", "2025-12-31"],
    ["2027-01-01", "1d", 1, "2027-01-01", "2026-12-31"],
    ["2027-01-01", "7d", 7, "2026-12-26", "2026-12-25"],
    ["2027-01-01", "30d", 30, "2026-12-03", "2026-12-02"],
    ["2027-01-01", "90d", 90, "2026-10-04", "2026-10-03"],
    ["2027-01-01", "ytd", 1, "2027-01-01", "2026-12-31"],
    ["2027-01-01", "1y", 365, "2026-01-02", "2026-01-01"],
    ["2027-01-07", "1d", 1, "2027-01-07", "2027-01-06"],
    ["2027-01-07", "7d", 7, "2027-01-01", "2026-12-31"],
    ["2027-01-07", "30d", 30, "2026-12-09", "2026-12-08"],
    ["2027-01-07", "90d", 90, "2026-10-10", "2026-10-09"],
    ["2027-01-07", "ytd", 7, "2027-01-01", "2026-12-31"],
    ["2027-01-07", "1y", 365, "2026-01-08", "2026-01-07"],
    ["2027-01-30", "1d", 1, "2027-01-30", "2027-01-29"],
    ["2027-01-30", "7d", 7, "2027-01-24", "2027-01-23"],
    ["2027-01-30", "30d", 30, "2027-01-01", "2026-12-31"],
    ["2027-01-30", "90d", 90, "2026-11-02", "2026-11-01"],
    ["2027-01-30", "ytd", 30, "2027-01-01", "2026-12-31"],
    ["2027-01-30", "1y", 365, "2026-01-31", "2026-01-30"],
  ];

  it.each(cases)("%s %s", (last, id, days, start, baseline) => {
    const p = resolvePeriod(id, d(last));
    expect(p).toMatchObject({ id, days, lastDayMs: d(last), endMs: d(last) + DAY });
    expect([iso(p.startMs), iso(p.baselineMs)]).toEqual([start, baseline]);
    expect(p.label).toBe(RANGES.find((r) => r.id === id)?.label);
  });

  it("keeps YTD distinct from a fixed range of the same length", () => {
    for (const [last, other] of [["2026-12-31", "1y"], ["2027-01-01", "1d"], ["2027-01-07", "7d"], ["2027-01-30", "30d"]] as const) {
      const ytd = resolvePeriod("ytd", d(last));
      const fixed = resolvePeriod(other, d(last));
      expect(ytd.days).toBe(fixed.days);
      expect(spanLabel(ytd)).toBe("YTD");
      expect(spanLabel(fixed)).not.toBe("YTD");
    }
  });

  it("counts a leap year", () => {
    expect(resolvePeriod("ytd", d("2028-12-31")).days).toBe(366);
  });
});

describe("parseRangeParam", () => {
  it.each<[string | null | undefined, RangeId]>([
    ["1", "1d"], ["7", "7d"], ["30", "30d"], ["90", "90d"], ["365", "1y"], ["364", "ytd"], ["12", "ytd"],
    ["YTD", "ytd"], ["1Y", "1y"], ["7D", "7d"], ["30d", "30d"],
    ["", DEFAULT_RANGE], [null, DEFAULT_RANGE], [undefined, DEFAULT_RANGE], ["abc", DEFAULT_RANGE], ["0", DEFAULT_RANGE], ["-5", DEFAULT_RANGE],
  ])("%s -> %s", (input, id) => {
    expect(parseRangeParam(input)).toBe(id);
  });
});

describe("dayMsOf and formatDay", () => {
  it("parses days and timestamps in UTC", () => {
    expect(dayMsOf("2026-03-04")).toBe(d("2026-03-04"));
    expect(dayMsOf("2026-03-04T23:59:59Z")).toBe(d("2026-03-04"));
    expect(dayMsOf("2026-03-04T23:00:00-05:00")).toBe(d("2026-03-05"));
    expect(dayMsOf("2026-03-04T23:59:59")).toBe(d("2026-03-04"));
  });

  it("returns NaN for anything else", () => {
    for (const bad of ["", "abc", "2026-02-31", "2026-13-01", "2026-03-04x"]) expect(dayMsOf(bad)).toBeNaN();
  });

  it("adds the year only when it differs from the reference", () => {
    expect(formatDay(d("2026-01-18"))).toBe("Jan 18");
    expect(formatDay(d("2026-01-18"), d("2026-12-30"))).toBe("Jan 18");
    expect(formatDay(d("2025-12-31"), d("2026-12-30"))).toBe("Dec 31, 2025");
  });
});

describe("periodChange", () => {
  const ytd = resolvePeriod("ytd", d("2026-12-30"));
  const week = resolvePeriod("7d", d("2026-12-30"));

  it("uses the exact baseline", () => {
    const c = periodChange(series("2025-12-01", "2026-12-30"), ytd, getDay);
    expect(c).toMatchObject({ start: { date: "2025-12-31" }, end: { date: "2026-12-30" }, sinceMs: null, throughMs: null });
  });

  it("starts at the first point of a series younger than the period", () => {
    const c = periodChange(series("2026-06-10", "2026-12-30"), ytd, getDay);
    expect(c).toMatchObject({ start: { date: "2026-06-10" }, sinceMs: d("2026-06-10") });
  });

  it("still counts as YTD when the series starts on Jan 1", () => {
    const c = periodChange(series("2026-01-01", "2026-12-30"), ytd, getDay);
    expect(c).toMatchObject({ start: { date: "2026-01-01" }, sinceMs: null });
    expect(stockSpan(ytd, c ?? undefined)).toEqual({ from: "2025-12-31", to: "2026-12-30" });
  });

  it("says since when the 1D baseline row is missing", () => {
    const one = resolvePeriod("1d", d("2026-12-29"));
    const c = periodChange([{ date: "2026-12-27" }, { date: "2026-12-29" }], one, getDay)!;
    expect(c).toMatchObject({ start: { date: "2026-12-27" }, sinceMs: d("2026-12-27"), throughMs: null });
    expect(stockSpan(one, c)).toEqual({ from: "2026-12-27", to: "2026-12-29" });
    expect(spanLabel(one, c)).toBe("since Dec 27");
  });

  it("says since when the start row is one day before a 7D baseline", () => {
    const c = periodChange([{ date: "2026-12-22" }, { date: "2026-12-30" }], week, getDay)!;
    expect(c).toMatchObject({ start: { date: "2026-12-22" }, sinceMs: d("2026-12-22") });
    expect(stockSpan(week, c)).toEqual({ from: "2026-12-22", to: "2026-12-30" });
    expect(spanLabel(week, c)).toBe("since Dec 22");
  });

  it("says since Dec 30 when a YTD series has no Dec 31 row", () => {
    const c = periodChange([{ date: "2025-12-30" }, { date: "2026-12-30" }], ytd, getDay)!;
    expect(c.sinceMs).toBe(d("2025-12-30"));
    expect(spanLabel(ytd, c)).toBe("since Dec 30, 2025");
    expect(stockSpan(ytd, c)).toEqual({ from: "2025-12-30", to: "2026-12-30" });
  });

  it("says since for a YTD series starting on Jan 2", () => {
    const c = periodChange(series("2026-01-02", "2026-12-30"), ytd, getDay)!;
    expect(c.sinceMs).toBe(d("2026-01-02"));
    expect(spanLabel(ytd, c)).toBe("since Jan 2");
  });

  it("takes the nearest point inside the tolerance", () => {
    const points = [{ date: "2026-12-01" }, { date: "2026-12-21" }, { date: "2026-12-30" }];
    expect(periodChange(points, week, getDay)).toMatchObject({ start: { date: "2026-12-21" }, sinceMs: d("2026-12-21") });
  });

  it("returns null for a gap wider than the tolerance", () => {
    const points = [{ date: "2026-12-01" }, { date: "2026-12-30" }];
    expect(periodChange(points, week, getDay)).toBeNull();
  });

  it("reports a series that ends before the last day", () => {
    const c = periodChange(series("2026-12-01", "2026-12-28"), week, getDay);
    expect(c).toMatchObject({ start: { date: "2026-12-23" }, end: { date: "2026-12-28" }, throughMs: d("2026-12-28") });
  });

  it("ignores points after the last day and input order", () => {
    const points = series("2026-12-01", "2027-01-05").reverse();
    expect(periodChange(points, week, getDay)).toMatchObject({ start: { date: "2026-12-23" }, end: { date: "2026-12-30" } });
  });

  it("returns null without two points inside reach", () => {
    expect(periodChange([{ date: "2026-12-30" }], week, getDay)).toBeNull();
    expect(periodChange([], week, getDay)).toBeNull();
    expect(periodChange(series("2027-01-01", "2027-01-05"), week, getDay)).toBeNull();
    expect(periodChange(series("2026-12-01", "2026-12-23"), week, getDay)).toBeNull();
  });
});

describe("periodRows", () => {
  const month = resolvePeriod("30d", d("2026-12-30"));

  it("stops at the last row of a feed that ends early", () => {
    const r = periodRows(series("2026-11-01", "2026-12-19"), month);
    expect(r.rows[0].date).toBe("2026-12-01");
    expect(r.rows[r.rows.length - 1].date).toBe("2026-12-19");
    expect(r).toMatchObject({ sinceMs: null, throughMs: d("2026-12-19"), lastMs: d("2026-12-19"), firstMs: d("2026-11-01") });
    expect(flowSpan(month, r)).toEqual({ from: "2026-12-01", to: "2026-12-19" });
  });

  it("reports a feed that starts inside the period", () => {
    const r = periodRows(series("2026-12-10", "2026-12-30"), month);
    expect(r.rows).toHaveLength(21);
    expect(r).toMatchObject({ sinceMs: d("2026-12-10"), throughMs: null });
  });

  it("has no span days when the feed ended before the period", () => {
    const r = periodRows(series("2026-10-01", "2026-10-05"), month);
    expect(r.rows).toEqual([]);
    expect(flowSpan(month, r)).toBeNull();
    expect(spanLabel(month, r)).toBe("through Oct 5");
  });

  it("handles an empty feed", () => {
    expect(periodRows([], month)).toEqual({ rows: [], sinceMs: null, throughMs: null, firstMs: null, lastMs: null });
  });
});

describe("periodSeries", () => {
  it("has the same first and last points as periodChange", () => {
    const period = resolvePeriod("90d", d("2026-12-30"));
    const points = series("2026-01-01", "2027-01-05").reverse();
    const chart = periodSeries(points, period, getDay);
    const change = periodChange(points, period, getDay);
    expect(chart[0]).toBe(change?.start);
    expect(chart[chart.length - 1]).toBe(change?.end);
    expect(chart).toHaveLength(91);
    expect(chart.sinceMs).toBeNull();
  });

  it("starts at the change's start row when it precedes the baseline", () => {
    const points = [{ date: "2026-12-27", v: 100 }, { date: "2026-12-29", v: 730 }];
    for (const id of ["1d", "7d"] as const) {
      const period = resolvePeriod(id, d(id === "1d" ? "2026-12-29" : "2027-01-04"));
      const rows = id === "1d" ? points : [...points, { date: "2027-01-04", v: 900 }];
      const day = (p: (typeof rows)[number]) => getDay(p);
      const chart = periodSeries(rows, period, day);
      const change = periodChange(rows, period, day)!;
      expect(chart[0]).toBe(change.start);
      expect(chart[chart.length - 1].v - chart[0].v).toBe(change.end.v - change.start.v);
      expect(chart.sinceMs).toBe(change.sinceMs);
      expect(chart.sinceMs).not.toBeNull();
    }
  });

  it("keeps the in-period rows when no change can be measured", () => {
    const week = resolvePeriod("7d", d("2026-12-30"));
    const chart = periodSeries([{ date: "2026-12-01" }, { date: "2026-12-30" }], week, getDay);
    expect([chart.map((p) => p.date), chart.sinceMs]).toEqual([["2026-12-30"], null]);
  });
});

describe("flow days are not moved by a stock start row", () => {
  it("still counts the period's own days", () => {
    const one = resolvePeriod("1d", d("2026-12-29"));
    const rows = [{ date: "2026-12-27" }, { date: "2026-12-29" }];
    expect(flowSpan(one, periodRows(rows, one))).toEqual({ from: "2026-12-29", to: "2026-12-29" });
  });
});

describe("spanLabel and span days", () => {
  const period = resolvePeriod("ytd", d("2026-12-30"));

  it("names the four cases", () => {
    expect(spanLabel(period, { sinceMs: null, throughMs: null })).toBe("YTD");
    expect(spanLabel(period, { sinceMs: d("2026-01-18") })).toBe("since Jan 18");
    expect(spanLabel(period, { throughMs: d("2026-12-18") })).toBe("through Dec 18");
    expect(spanLabel(period, { sinceMs: d("2026-01-18"), throughMs: d("2026-12-18") })).toBe("Jan 18 to Dec 18");
  });

  it("gives two panels over the same days identical strings", () => {
    const daily = series("2025-12-01", "2026-12-30");
    const sparse = daily.filter((r) => r.date !== "2026-06-15");
    const a = periodChange(daily, period, getDay);
    const b = periodChange(sparse, period, getDay);
    expect(stockSpan(period, a ?? undefined)).toEqual(stockSpan(period, b ?? undefined));
    expect(flowSpan(period, periodRows(daily, period))).toEqual(flowSpan(period, periodRows(sparse, period)));
    expect(flowSpan(period)).toEqual({ from: "2026-01-01", to: "2026-12-30" });
    expect(stockSpan(period)).toEqual({ from: "2025-12-31", to: "2026-12-30" });
  });
});

describe("periodChangeAfterBreaks", () => {
  const day = (n: number) => Date.UTC(2026, 10, n);
  const week = resolvePeriod("7d", day(10));
  const points = [3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({ day: day(n), v: n }));
  const at = (p: (typeof points)[number]) => p.day;

  it("is periodChange without a break after the start row", () => {
    for (const breaks of [[], [day(3)], [day(1)], [NaN]]) {
      expect(periodChangeAfterBreaks(points, week, at, breaks)).toEqual(periodChange(points, week, at));
    }
  });

  it("measures from the first row on or after the latest break", () => {
    const gap = points.filter((p) => p.day !== day(7));
    const change = periodChangeAfterBreaks(gap, week, at, [day(5), day(7)]);
    expect(change).toMatchObject({ sinceMs: day(8), startDayMs: day(8), endDayMs: day(10), reason: "reclassified", breakMs: day(7) });
    expect([change!.start.v, change!.end.v, change!.throughMs]).toEqual([8, 10, null]);
    expect(stockSpan(week, change!)).toEqual({ from: "2026-11-08", to: "2026-11-10" });
  });

  it("is null when no row on or after the break precedes the end", () => {
    expect(periodChangeAfterBreaks(points, week, at, [day(10)])).toBeNull();
    expect(periodChangeAfterBreaks(points, week, at, [day(11)])).toBeNull();
  });
});
