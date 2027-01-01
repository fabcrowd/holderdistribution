import { dayMsOf } from "@/lib/period";

export type ClassificationEvent = {
  id: string;
  date: string; // ISO date, e.g. "2026-08-08"
  type: "cex-relabel" | "exclusion-add" | "exclusion-remove" | "threshold-change" | "dune-sync" | "other";
  summary: string;
  affects: {
    artifacts: string[];
    metrics: string[];
    chains?: string[];
  };
  backfillStatus: "complete" | "partial" | "not-planned" | "not-possible" | "deferred";
  backfillNote?: string;
  dateConfidence?: "exact" | "approximate";
  /**
   * Optional. Declares that history series for `metrics` are discontinuous at
   * this event: charts split the line there, label it, and keep the jump out
   * of the y-axis. `at` (ISO date) is the first snapshot on the new basis when
   * it differs from `date`; `note` overrides the default tooltip text.
   * Absent on events that don't break a series (all pre-existing feeds).
   */
  breaksSeries?: {
    metrics: string[];
    at?: string;
    note?: string;
  };
};

export type ClassificationChangelog = {
  schemaVersion: number;
  generatedAt: string;
  events: ClassificationEvent[];
};

/** First day on the new basis: the event's date, or its later `breaksSeries.at`. */
export const basisDay = (e: ClassificationEvent): number => {
  const at = dayMsOf(e.breaksSeries?.at ?? "");
  const date = dayMsOf(e.date);
  return at > date ? at : date;
};

/**
 * Events from `changelog` whose `basisDay` falls inside (fromMs, toMs] and
 * whose `affects.metrics` includes `metric` — i.e. a reclassification between
 * the two rows a change compares, for a metric it actually touches. Events
 * already fully backfilled (`backfillStatus: "complete"`) are excluded — their
 * history no longer embeds the old classification.
 *
 * `fromMs` is the start row's day, exclusive: that row is already on the new
 * basis. `toMs` is the END row's day, inclusive: that row is on the new basis
 * too. Never the wall clock: an event after the newest data changes no figure.
 */
export const getEventsAffecting = (
  changelog: ClassificationChangelog | null | undefined,
  metric: string,
  fromMs: number,
  toMs: number,
): ClassificationEvent[] => {
  if (!changelog?.events?.length) return [];
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs >= toMs) return [];

  return changelog.events.filter((event) => {
    if (event.backfillStatus === "complete") return false;
    if (!event.affects?.metrics?.includes(metric)) return false;
    const basisMs = basisDay(event);
    return basisMs > fromMs && basisMs <= toMs;
  });
};
