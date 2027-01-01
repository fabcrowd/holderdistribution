import { DAY_MS, utcMidnightMs as utcMidnight } from "./settledEnd";
import { dayMsOf, periodRows, type PagePeriod } from "./period";
/** A feed whose last day is older than this gets a visible "Data through" caveat. */
export const STALE_FEED_DAYS = 3;

const dateLabel = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

export const formatFeedDate = (ms: number): string => dateLabel.format(new Date(ms));

export type FlowWindow<T> = {
  rows: T[];
  /** Last day the feed has, as epoch ms; null for an empty feed. */
  lastMs: number | null;
  /** The feed's last day is more than STALE_FEED_DAYS behind today. */
  stale: boolean;
  /** The feed's first day when the feed starts inside (or after) the period. */
  sinceMs: number | null;
  /** The feed's last settled day when that is before the period's last day. */
  throughMs: number | null;
};

/**
 * periodRows over a flow feed, plus its freshness. Rows dated on or after
 * `settledEnd` (settledEndMs) are dropped first, so a partial day is never summed.
 */
export const flowWindow = <T extends { date: string }>(
  rows: readonly T[],
  period: PagePeriod,
  settledEnd?: number,
  now: Date = new Date(),
): FlowWindow<T> => {
  if (rows.length === 0) return { rows: [], lastMs: null, stale: false, sinceMs: null, throughMs: null };
  const settled = settledEnd == null ? rows : rows.filter((r) => dayMsOf(r.date) < settledEnd);
  const inPeriod = periodRows(settled, period);
  const lastMs = dayMsOf(rows[rows.length - 1].date);
  return {
    rows: inPeriod.rows,
    lastMs,
    stale: utcMidnight(now) - lastMs > STALE_FEED_DAYS * DAY_MS,
    sinceMs: inPeriod.sinceMs,
    throughMs: inPeriod.throughMs,
  };
};

export const staleFeedNote = (lastMs: number): string => `Data through ${formatFeedDate(lastMs)}`;

export const flowOutOfRangeMessage = (lastMs: number): string =>
  `No exchange-flow data in this range. Feed has data through ${formatFeedDate(lastMs)}.`;
