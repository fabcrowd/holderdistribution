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
 * True when a published range sums no day of the period: it counts zero days, or
 * it ends before the period's first day. Partial days count as summed. False
 * without a window (no feed or no range yet), which the panel words otherwise.
 */
export const noFlowDays = (period: PagePeriod, window: FeedWindow | null | undefined): boolean =>
  !!window && (window.sumsNoDay === true || window.toMs < period.startMs);

/**
 * The line that names what stops short: the flow figures, not the wallet counts.
 * `window` holds the days the figures sum; those of them after the last complete
 * day are named as partial.
 */
export const completeThroughText = (period: PagePeriod, completeThroughMs: number, ticker?: string, window?: FeedWindow | null): string => {
  const day = (ms: number) => formatDay(ms, period.lastDayMs);
  const first = window ? Math.max(window.fromMs, completeThroughMs + DAY_MS) : NaN;
  const partial = !window || window.toMs < first ? ""
    : window.toMs === first ? `; ${day(first)} is partial` : `; ${day(first)} to ${day(window.toMs)} are partial`;
  return `${ticker ? `${ticker} flow figures` : "Tier flows"} are complete through ${day(completeThroughMs)}${partial}.`;
};

/** Label before the last complete day: "complete" is said when the figures run past it. */
export const flowsThroughLabel = (window: FeedWindow | null | undefined, completeThroughMs: number | null): string =>
  window && completeThroughMs != null && window.toMs > completeThroughMs ? "Flows complete through" : "Flows through";

/** The empty state shown in place of those figures. */
export const noTierFlowsText = (period: PagePeriod, window: FeedWindow | null | undefined, ticker?: string): string =>
  window?.completeThroughMs == null
    ? "No tier flows for these days yet."
    : `No tier flows for these days yet. ${completeThroughText(period, window.completeThroughMs, ticker)}`;
