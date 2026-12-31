import type { FeedWindow } from "@/hooks/useTierOutflows";
import { formatDay, type DataSpan, type PagePeriod } from "@/lib/period";

const DAY_MS = 86_400_000;

/**
 * Where a pre-computed feed window departs from the page period, for
 * PeriodNote / spanLabel; both sides are null when it covers the same days.
 * A "flow" window names its first counted day, a "stock" window the day it
 * compares from. On YTD a stock window starting within a day of the baseline
 * still covers the year (the generator starts on Jan 1).
 */
export const windowSpan = (period: PagePeriod, window: FeedWindow | null | undefined, kind: "flow" | "stock"): DataSpan => {
  if (!window) return { sinceMs: null, throughMs: null };
  const start = kind === "flow" ? period.startMs : period.baselineMs;
  const tolerance = kind === "stock" && period.id === "ytd" ? DAY_MS : 0;
  return {
    sinceMs: Math.abs(window.fromMs - start) > tolerance ? window.fromMs : null,
    throughMs: window.toMs !== period.lastDayMs ? window.toMs : null,
  };
};

export const hasSpan = (span: DataSpan): boolean => span.sinceMs != null || span.throughMs != null;

/**
 * True when every day the period counts is after the feed's last complete day,
 * so nothing this feed supplies may be shown as a figure for the period. Only a
 * feed marked incomplete has a last complete day.
 */
export const noSettledDays = (period: PagePeriod, window: FeedWindow | null | undefined): boolean =>
  window?.completeThroughMs != null && window.completeThroughMs < period.startMs;

/** The line that names what stops short: the flow figures, not the wallet counts. */
export const completeThroughText = (period: PagePeriod, completeThroughMs: number, ticker?: string): string =>
  `${ticker ? `${ticker} flow figures` : "Tier flows"} are complete through ${formatDay(completeThroughMs, period.lastDayMs)}.`;

/** The empty state shown in place of those figures. */
export const noTierFlowsText = (period: PagePeriod, window: FeedWindow | null | undefined, ticker?: string): string =>
  window?.completeThroughMs == null
    ? "No tier flows for these days yet."
    : `No tier flows for these days yet. ${completeThroughText(period, window.completeThroughMs, ticker)}`;
