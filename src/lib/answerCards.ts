import type { EcosystemHeadlineTile, EcosystemHeadlineTileId } from "@/hooks/useEcosystemHeadlineTiles";
import type { PriceHistoryEntry } from "@/hooks/usePriceHistory";
import { dayMsOf, periodChange, stockSpan, type DaySpan, type PagePeriod } from "@/lib/period";

/**
 * The three questions the desktop hero answers, in reading order: how many
 * people hold it, how much of it they hold, how much sits on exchanges.
 * Staked is the project-specific fourth tile; it lives in the Details
 * accordion instead. The tiles themselves come from the project registry via
 * useEcosystemHeadlineTiles, so nothing here names a token.
 */
export const ANSWER_CARD_IDS: readonly EcosystemHeadlineTileId[] = ["holders", "retailHeld", "cex"];

export const pickAnswerTiles = (tiles: readonly EcosystemHeadlineTile[]): EcosystemHeadlineTile[] =>
  ANSWER_CARD_IDS.flatMap((id) => tiles.filter((t) => t.id === id));

/** The price figure beside the three cards, and the first sentence of the summary. */
export type PriceFigure = {
  /** Close on the period's last day, or the latest earlier close. */
  usd: number;
  /** Close on the baseline day; null when the feed cannot measure a change. */
  previousUsd: number | null;
  /** Baseline and end day of the change. */
  span: DaySpan | null;
  sinceMs: number | null;
  throughMs: number | null;
};

/** Null when the feed has no close on or before the period's last day. */
export const buildPriceFigure = (
  entries: readonly PriceHistoryEntry[] | undefined,
  period: PagePeriod,
): PriceFigure | null => {
  const rows = (entries ?? []).filter((e) => Number.isFinite(e.usd) && e.usd > 0);
  let latest: { day: number; usd: number } | null = null;
  for (const e of rows) {
    const day = dayMsOf(e.date);
    if (day <= period.lastDayMs && (!latest || day > latest.day)) latest = { day, usd: e.usd };
  }
  if (!latest) return null;
  const change = periodChange(rows, period, (e) => dayMsOf(e.date));
  const sinceMs = change?.sinceMs ?? null;
  const throughMs = latest.day < period.lastDayMs ? latest.day : null;
  return {
    usd: latest.usd,
    previousUsd: change?.start.usd ?? null,
    span: change ? stockSpan(period, change) : null,
    sinceMs,
    throughMs,
  };
};
