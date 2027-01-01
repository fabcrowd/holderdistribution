import { useMemo } from "react";
import { useHoldersHistoryData, type HolderHistoryEntry } from "@/hooks/useHoldersHistoryData";
import { RANGES, dayMsOf, periodChange, resolvePeriod, type PagePeriod, type RangeId } from "@/lib/period";

const DAY_MS = 86_400_000;

/** UTC day of the newest history row; yesterday while the feed is loading or empty. */
export const lastDayOf = (entries: readonly HolderHistoryEntry[] | undefined, now: number = Date.now()): number => {
  let last = -Infinity;
  for (const e of entries ?? []) {
    const day = dayMsOf(e.date);
    if (day > last) last = day;
  }
  return Number.isFinite(last) ? last : Math.floor(now / DAY_MS) * DAY_MS - DAY_MS;
};

/** The one period of the token page, ending on the holders history's last day. */
export const usePagePeriod = (rangeId: RangeId): PagePeriod => {
  const { data } = useHoldersHistoryData();
  const lastDayMs = lastDayOf(data?.entries);
  return useMemo(() => resolvePeriod(rangeId, lastDayMs), [rangeId, lastDayMs]);
};

/**
 * Picker options: those whose baseline the history reaches back to (a missing
 * row there still counts), plus "1d", "ytd" and the selected one. The full list
 * while there is no history to judge by.
 */
export const visibleRanges = (
  entries: readonly HolderHistoryEntry[] | undefined,
  period: PagePeriod,
): typeof RANGES => {
  if (!entries?.length) return RANGES;
  const reaches = (id: RangeId): boolean => {
    const range = resolvePeriod(id, period.lastDayMs);
    return (
      entries.some((e) => dayMsOf(e.date) <= range.baselineMs) &&
      periodChange(entries, range, (e) => dayMsOf(e.date)) !== null
    );
  };
  return RANGES.filter(({ id }) => id === "1d" || id === "ytd" || id === period.id || reaches(id));
};
