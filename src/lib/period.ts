/**
 * The one definition of the page's time range. All days are UTC and a day is
 * its 00:00Z epoch ms. A stock row dated D is the state at the end of day D,
 * so a period of N days ending on day L counts flows on (L - N, L] and
 * compares end-of-L with end-of-(L - N).
 *
 * The range travels as a RangeId, never as a day count: on Jan 30 "YTD" and
 * "30D" have the same length, and only the id tells them apart.
 */

const DAY_MS = 86_400_000;

export type RangeId = "1d" | "7d" | "30d" | "90d" | "ytd" | "1y";

export const RANGES: ReadonlyArray<{ readonly id: RangeId; readonly label: string }> = [
  { id: "1d", label: "1D" },
  { id: "7d", label: "7D" },
  { id: "30d", label: "30D" },
  { id: "90d", label: "90D" },
  { id: "ytd", label: "YTD" },
  { id: "1y", label: "1Y" },
];

export const DEFAULT_RANGE: RangeId = "ytd";

const FIXED_DAYS: Record<Exclude<RangeId, "ytd">, number> = { "1d": 1, "7d": 7, "30d": 30, "90d": 90, "1y": 365 };

/** Old links carried a day count; a count that is not a fixed option was YTD. */
const LEGACY_DAYS: Record<number, RangeId> = { 1: "1d", 7: "7d", 30: "30d", 90: "90d", 365: "1y" };

export const parseRangeParam = (value: string | null | undefined): RangeId => {
  if (!value) return DEFAULT_RANGE;
  const id = value.toLowerCase();
  const known = RANGES.find((r) => r.id === id);
  if (known) return known.id;
  if (!/^\d+(\.\d+)?$/.test(value)) return DEFAULT_RANGE;
  const days = Number(value);
  if (days <= 0) return DEFAULT_RANGE;
  return LEGACY_DAYS[days] ?? "ytd";
};

export type PagePeriod = {
  id: RangeId;
  label: string;
  days: number;
  /** Last day of the period (L). */
  lastDayMs: number;
  /** Exclusive end: L + 1 day. */
  endMs: number;
  /** First day whose flows count. */
  startMs: number;
  /** Day whose end-of-day state is the baseline: startMs - 1 day. */
  baselineMs: number;
};

const floorDay = (ms: number): number => Math.floor(ms / DAY_MS) * DAY_MS;

export const resolvePeriod = (id: RangeId, lastDayMs: number): PagePeriod => {
  const last = floorDay(lastDayMs);
  const endMs = last + DAY_MS;
  const days =
    id === "ytd" ? (endMs - Date.UTC(new Date(last).getUTCFullYear(), 0, 1)) / DAY_MS : FIXED_DAYS[id];
  const label = RANGES.find((r) => r.id === id)?.label ?? id.toUpperCase();
  return { id, label, days, lastDayMs: last, endMs, startMs: endMs - days * DAY_MS, baselineMs: last - days * DAY_MS };
};

/**
 * UTC day of a YYYY-MM-DD or ISO timestamp; NaN for anything else, including
 * impossible dates. A timestamp without a zone is read as UTC.
 */
export const dayMsOf = (date: string): number => {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(date ?? "");
  if (!match) return NaN;
  const [, y, m, d] = match;
  const day = Date.UTC(Number(y), Number(m) - 1, Number(d));
  if (new Date(day).toISOString().slice(0, 10) !== `${y}-${m}-${d}`) return NaN;
  if (date.length === 10) return day;
  const zoned = /(Z|[+-]\d{2}:?\d{2})$/i.test(date);
  return floorDay(Date.parse(zoned ? date : `${date}Z`));
};

const shortDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const fullDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** "Jan 18", or "Jan 18, 2025" when `referenceMs` (the period's last day) is in another year. */
export const formatDay = (ms: number, referenceMs?: number): string => {
  const sameYear = referenceMs == null || new Date(ms).getUTCFullYear() === new Date(referenceMs).getUTCFullYear();
  return (sameYear ? shortDay : fullDay).format(new Date(ms));
};

/** Why a change is measured from a later day than the period's baseline. */
export type BreakReason = "reclassified" | "remeasured";

/** Days at which the data departs from the period; both null when it covers it. */
export type DataSpan = {
  sinceMs?: number | null;
  throughMs?: number | null;
  /** Set when the change starts at a break in the series, on `breakMs`. */
  reason?: BreakReason;
  breakMs?: number;
};

export type PeriodChange<T> = {
  start: T;
  end: T;
  startDayMs: number;
  endDayMs: number;
  /** The start point's day when it is not the baseline day; for YTD a start on Jan 1 counts as the baseline. */
  sinceMs: number | null;
  /** The end point's day when it is earlier than the period's last day. */
  throughMs: number | null;
  reason?: BreakReason;
  breakMs?: number;
};

const datedAscending = <T>(points: readonly T[], getDayMs: (point: T) => number): Array<{ p: T; day: number }> =>
  points
    .map((p) => ({ p, day: floorDay(getDayMs(p)) }))
    .filter((x) => Number.isFinite(x.day))
    .sort((a, b) => a.day - b.day);

/**
 * The two stock points that bracket the period, or null when the series cannot
 * measure a change in it.
 */
export const periodChange = <T>(
  points: readonly T[],
  period: PagePeriod,
  getDayMs: (point: T) => number,
): PeriodChange<T> | null => {
  const all = datedAscending(points, getDayMs);
  const upToLast = all.filter((x) => x.day <= period.lastDayMs);
  const end = upToLast[upToLast.length - 1];
  // A series that stops on or before the baseline day has nothing inside the period.
  if (!end || end.day <= period.baselineMs) return null;

  const earlier = upToLast.filter((x) => x.day < end.day);
  let start = earlier.find((x) => x.day === period.baselineMs) ?? (period.baselineMs < all[0].day ? earlier[0] : undefined);
  if (!start) {
    const tolerance = Math.max(3, period.days / 2) * DAY_MS;
    const distance = (day: number) => Math.abs(day - period.baselineMs);
    for (const x of earlier) {
      if (distance(x.day) <= tolerance && (!start || distance(x.day) < distance(start.day))) start = x;
    }
  }
  if (!start) return null;
  const onBaseline = start.day === period.baselineMs || (period.id === "ytd" && start.day === period.baselineMs + DAY_MS);

  return {
    start: start.p,
    end: end.p,
    startDayMs: start.day,
    endDayMs: end.day,
    sinceMs: onBaseline ? null : start.day,
    throughMs: end.day < period.lastDayMs ? end.day : null,
  };
};

/**
 * `periodChange` for a series that stops being comparable on `breakDays` (the
 * first day measured the new way). A break after the change's start row moves
 * the start to the first row on or after the latest one; null when no row
 * there precedes the end row. Without such a break it is `periodChange`.
 */
export const periodChangeAfterBreaks = <T>(
  points: readonly T[],
  period: PagePeriod,
  getDayMs: (point: T) => number,
  breakDays: readonly number[],
): PeriodChange<T> | null => {
  const whole = periodChange(points, period, getDayMs);
  const from = whole?.startDayMs ?? period.baselineMs;
  const inside = breakDays.filter(Number.isFinite).map(floorDay).filter((day) => day > from);
  if (inside.length === 0) return whole;

  const breakMs = Math.max(...inside);
  const upToLast = datedAscending(points, getDayMs).filter((x) => x.day <= period.lastDayMs);
  const start = upToLast.find((x) => x.day >= breakMs);
  const end = upToLast[upToLast.length - 1];
  if (!start || start.day >= end.day) return null;

  return {
    start: start.p,
    end: end.p,
    startDayMs: start.day,
    endDayMs: end.day,
    sinceMs: start.day,
    throughMs: end.day < period.lastDayMs ? end.day : null,
    reason: "reclassified",
    breakMs,
  };
};

export type PeriodRows<T> = {
  rows: T[];
  /** The feed's first day when the feed starts inside (or after) the period. */
  sinceMs: number | null;
  /** The feed's last day when the feed ends before the period's last day. */
  throughMs: number | null;
  /** First and last day of the whole feed, not only of `rows`. */
  firstMs: number | null;
  lastMs: number | null;
};

/** Flow rows dated in [startMs, endMs). */
export const periodRows = <T extends { date: string }>(rows: readonly T[], period: PagePeriod): PeriodRows<T> => {
  const dated = rows.map((r) => ({ r, day: dayMsOf(r.date) })).filter((x) => Number.isFinite(x.day));
  if (dated.length === 0) return { rows: [], sinceMs: null, throughMs: null, firstMs: null, lastMs: null };
  const firstMs = dated.reduce((min, x) => Math.min(min, x.day), Infinity);
  const lastMs = dated.reduce((max, x) => Math.max(max, x.day), -Infinity);
  return {
    rows: dated.filter((x) => x.day >= period.startMs && x.day < period.endMs).map((x) => x.r),
    sinceMs: firstMs > period.startMs ? firstMs : null,
    throughMs: lastMs < period.lastDayMs ? lastMs : null,
    firstMs,
    lastMs,
  };
};

/**
 * Chart points from the row `periodChange` starts at (the baseline day when it
 * measures none) through the last day, ascending, with that change's `sinceMs`.
 */
export const periodSeries = <T>(
  points: readonly T[],
  period: PagePeriod,
  getDayMs: (point: T) => number,
): T[] & { sinceMs: number | null } => {
  const change = periodChange(points, period, getDayMs);
  const fromMs = change?.startDayMs ?? period.baselineMs;
  const series = datedAscending(points, getDayMs)
    .filter((x) => x.day >= fromMs && x.day <= period.lastDayMs)
    .map((x) => x.p);
  return Object.assign(series, { sinceMs: change?.sinceMs ?? null });
};

/** "YTD", "since Jan 18", "through Dec 18" or "Jan 18 to Dec 18". */
export const spanLabel = (period: PagePeriod, span?: DataSpan): string => {
  const day = (ms: number) => formatDay(ms, period.lastDayMs);
  const since = span?.sinceMs ?? null;
  const through = span?.throughMs ?? null;
  if (since != null && through != null) return `${day(since)} to ${day(through)}`;
  if (since != null) return `since ${day(since)}`;
  if (through != null) return `through ${day(through)}`;
  return period.label;
};

export type DaySpan = { from: string; to: string };

const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

const daySpan = (fromMs: number, toMs: number): DaySpan | null =>
  fromMs <= toMs ? { from: isoDay(fromMs), to: isoDay(toMs) } : null;

/**
 * `data-from` / `data-to` of a stock change: the baseline day and the end day.
 * Pass the periodChange result as `span`. Null when the two do not overlap.
 */
export const stockSpan = (period: PagePeriod, span?: DataSpan): DaySpan | null =>
  daySpan(span?.sinceMs ?? period.baselineMs, span?.throughMs ?? period.lastDayMs);

/**
 * `data-from` / `data-to` of a flow sum: the first and last day that count.
 * Pass the periodRows result as `span`. Null when no day of the feed can count.
 */
export const flowSpan = (period: PagePeriod, span?: DataSpan): DaySpan | null =>
  daySpan(span?.sinceMs ?? period.startMs, span?.throughMs ?? period.lastDayMs);
