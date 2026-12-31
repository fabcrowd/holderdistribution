import type { CexHistoryEntry } from "@/hooks/useCexBalanceHistory";
import { dayMsOf, periodChange, periodSeries, type PagePeriod } from "@/lib/period";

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
};

export function buildCexHistoryTiles(
  entries: CexHistoryEntry[] | null | undefined,
  period: PagePeriod,
  minBalance: number = MIN_CEX_TILE_BALANCE,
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

  return Array.from(names)
    .map((name) => {
      const series = inRange.map((e) => ({
        timestamp: dayMsOf(e.date),
        balance: e.exchanges[name] ?? 0,
      }));
      const current = latest.exchanges[name] ?? 0;
      // Measured against the FULL archive (not the `inRange` window), so a
      // baseline just before the period is still found; no change when the
      // archive cannot measure one.
      const fullSeries = entries.map((e) => ({
        timestamp: dayMsOf(e.date),
        balance: e.exchanges[name] ?? 0,
      }));
      const measured = periodChange(fullSeries, period, (p) => p.timestamp);
      return {
        name,
        series,
        current,
        change: measured ? measured.end.balance - measured.start.balance : null,
        sinceMs: measured?.sinceMs ?? null,
        throughMs: measured?.throughMs ?? null,
      };
    })
    .filter((t) => t.current > minBalance)
    .sort((a, b) => b.current - a.current);
}
