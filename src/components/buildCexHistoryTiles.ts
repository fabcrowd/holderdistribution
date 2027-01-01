import type { CexHistoryEntry } from "@/hooks/useCexBalanceHistory";
import { dayMsOf, periodSeries, type PagePeriod } from "@/lib/period";
import { exchangeBalanceChange, untrackedReason } from "@/lib/exchangeView";
import type { ClassificationChangelog } from "@/lib/classificationChangelog";
import { measuredFromDay } from "@/components/terminal/MiniCharts";

/** Hide dust-only exchanges from sparklines (e.g. OKX ~1.71 TEL). Table still lists them. */
export const MIN_CEX_TILE_BALANCE = 1000;

export type CexHistoryTile = {
  name: string;
  series: Array<{ timestamp: number; balance: number }>;
  current: number;
  change: number | null;
  /** Where the change's data departs from the period (lib/period). */
  sinceMs: number | null;
  throughMs: number | null;
  /** The day the sparkline marks: the change starts after its first point. */
  measuredFromMs: number | null;
  /** Why there is no change: the exchange is not tracked on both days. */
  untracked?: string;
  /** Set when the total change beside these tiles leaves exchanges out. */
  sameExchanges?: string;
};

/**
 * A holder-history balance series with its exchange level restricted to the
 * same exchanges as useExchangeView. With no exchange moved out, the series
 * already is that set and keeps its longer reach. Otherwise the level comes
 * from the adjusted exchange history by day, and a day it does not have is
 * unknown, never the unadjusted figure. `movedExchanges` is undefined until
 * the view is known.
 */
export function withExchangeHistory<T extends { timestamp: string; cex: number | null }>(
  series: readonly T[],
  history: readonly CexHistoryEntry[] | undefined,
  movedExchanges: readonly string[] | undefined,
): T[] {
  if (movedExchanges && movedExchanges.length === 0) return [...series];
  const byDay = new Map((history ?? []).map((e) => [dayMsOf(e.date), e.total]));
  return series.map((p) => ({ ...p, cex: p.cex == null ? null : (byDay.get(dayMsOf(p.timestamp)) ?? null) }));
}

export function buildCexHistoryTiles(
  entries: CexHistoryEntry[] | null | undefined,
  period: PagePeriod,
  minBalance: number = MIN_CEX_TILE_BALANCE,
  changelog?: ClassificationChangelog | null,
): CexHistoryTile[] {
  if (!entries || entries.length === 0) return [];
  const inRange = periodSeries(entries, period, (e) => dayMsOf(e.date));
  if (inRange.length === 0) return [];

  const latest = inRange[inRange.length - 1];
  const names = new Set<string>();
  for (const e of inRange) {
    for (const [name, v] of Object.entries(e.exchanges)) {
      if (v > 0) names.add(name);
    }
  }

  // Every tile is measured between the total change's two rows. Taken from the
  // full archive, so a baseline just before the period is still found.
  const measured = exchangeBalanceChange(entries, period, undefined, changelog);

  return Array.from(names)
    .map((name) => {
      const series = inRange.map((e) => ({
        timestamp: dayMsOf(e.date),
        balance: e.exchanges[name] ?? 0,
      }));
      const current = latest.exchanges[name] ?? 0;
      const untracked = untrackedReason(measured, name, current);
      const change = measured && !untracked ? (measured.end.exchanges[name] ?? 0) - (measured.start.exchanges[name] ?? 0) : null;
      return {
        name,
        series,
        current,
        change,
        sinceMs: measured?.sinceMs ?? null,
        measuredFromMs: change === null ? null : measuredFromDay(measured?.sinceMs, series, "balance", "timestamp"),
        throughMs: measured?.throughMs ?? null,
        ...(untracked ? { untracked } : {}),
        ...(measured?.sameExchanges ? { sameExchanges: measured.sameExchanges } : {}),
      };
    })
    .filter((t) => t.current > minBalance)
    .sort((a, b) => b.current - a.current);
}
