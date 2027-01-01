/**
 * Where a metric's series stops being comparable inside a period, and which
 * row a change is then measured from. The header and every panel read it from
 * here (through useHeadlineTiles), so they print the same change.
 */
import { basisDay, getEventsAffecting, type ClassificationChangelog, type ClassificationEvent } from "@/lib/classificationChangelog";
import type { BreakReason } from "@/lib/period";

export { basisDay };

export type SeriesBreakIn = {
  /** Events between the two rows' days that touch the metric. */
  events: ClassificationEvent[];
  /** Latest day the series changed basis; undefined without an event. */
  breakMs: number | undefined;
};

/**
 * `referenceMs` is the day of the row the change would otherwise compare from,
 * `endMs` the day of the row it ends on.
 */
export const seriesBreakIn = (
  changelog: ClassificationChangelog | null | undefined,
  metric: string,
  referenceMs: number,
  endMs: number,
): SeriesBreakIn => {
  const events = getEventsAffecting(changelog, metric, referenceMs, endMs);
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
