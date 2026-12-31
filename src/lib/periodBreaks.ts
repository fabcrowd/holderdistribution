/**
 * Where a metric's series stops being comparable inside a period, and which
 * row a change is then measured from. The header and every panel read it from
 * here (through useHeadlineTiles), so they print the same change.
 */
import { getEventsAffecting, type ClassificationChangelog, type ClassificationEvent } from "@/lib/classificationChangelog";
import { dayMsOf, type BreakReason } from "@/lib/period";

/** First day on the new basis: the event's date, or its later `breaksSeries.at`. */
export const basisDay = (e: ClassificationEvent): number => {
  const at = dayMsOf(e.breaksSeries?.at ?? "");
  const date = dayMsOf(e.date);
  return at > date ? at : date;
};

export type SeriesBreakIn = {
  /** Events after the reference day that touch the metric. */
  events: ClassificationEvent[];
  /** Latest day the series changed basis; undefined without an event. */
  breakMs: number | undefined;
};

/** `referenceMs` is the day of the row the change would otherwise compare from. */
export const seriesBreakIn = (
  changelog: ClassificationChangelog | null | undefined,
  metric: string,
  referenceMs: number,
  nowMs: number = Date.now(),
): SeriesBreakIn => {
  const events = Number.isFinite(referenceMs) ? getEventsAffecting(changelog, metric, referenceMs, nowMs) : [];
  return { events, breakMs: events.length ? Math.max(...events.map(basisDay)) : undefined };
};

/** "remeasured" when only measurement ("other") events fall on the break day. */
export const breakReasonOn = (events: readonly ClassificationEvent[], breakMs: number | undefined): BreakReason => {
  const onDay = events.filter((e) => basisDay(e) === breakMs);
  return onDay.length > 0 && onDay.every((e) => e.type === "other") ? "remeasured" : "reclassified";
};

export type Comparison<T> = {
  /** The row the change is measured from. */
  row: T | undefined;
  /** Events that block the change; empty when `row` can be compared. */
  withheld: ClassificationEvent[];
};

/**
 * The row after the break when it carries `field`; otherwise the period's own
 * baseline row, withheld when there were events.
 */
export const comparisonFor = <T>(
  baseline: T | undefined,
  afterBreak: T | null | undefined,
  events: ClassificationEvent[],
  field: keyof T,
): Comparison<T> =>
  afterBreak && afterBreak[field] != null ? { row: afterBreak, withheld: [] } : { row: baseline, withheld: events };
