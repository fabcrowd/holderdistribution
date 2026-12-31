import { useMemo } from "react";
import type { ChainView } from "@/lib/chainViews";
import { useHoldersHistoryData } from "./useHoldersHistoryData";
import { dayMsOf, periodChangeAfterBreaks, type BreakReason, type PagePeriod } from "@/lib/period";
import { historyStakingPoint, v3StakedOn } from "@/lib/staking";

export type HistoricalDistributionRow = {
  label: string;
  count: number;
  totalBalance: number;
};

export type HistoricalDelta = {
  holderCount: number | null;
  retailHolderCount: number | null;
  totalBalance: number | null;
  // View-appropriate baseline for the "Total TEL Held" tile: combined view
  // prefers entry.combined.totalHeld (retail + CEX, the authoritative field
  // — see lessons.md "Re-labelling Is Not an Inflow"), falling back to
  // totalBalance only if totalHeld is absent from an older entry; chain
  // views have no CEX in this tile so it's just that chain's totalBalance.
  // One field so every consumer reads the same baseline regardless of view,
  // instead of hand-summing totalBalance + a separately-fetched CEX figure.
  totalHeld: number | null;
  /** Legacy staking contract only. */
  stakingBalance: number | null;
  /** v3 StakingModule on the baseline date: 0 before its deploy, null when unmeasured. */
  stakingV3Balance: number | null;
  /** Legacy + v3; null when either is unknown (compare "Staked TEL" against this). */
  stakingTotal: number | null;
  concentrationTop: Record<string, number> | null;
  distribution: HistoricalDistributionRow[] | null;
  cumulativeHolders: number | null;
  latestCumulativeHolders: number | null;
  referenceDate: string | null; // actual date of the comparison entry
  /** Span of the comparison where it departs from the period (lib/period). */
  sinceMs: number | null;
  throughMs: number | null;
  /** Set when the comparison starts at `breakMs` instead of the baseline. */
  reason?: BreakReason;
  breakMs?: number;
};

const EMPTY_DELTA: HistoricalDelta = {
  holderCount: null,
  retailHolderCount: null,
  totalBalance: null,
  totalHeld: null,
  stakingBalance: null,
  stakingV3Balance: null,
  stakingTotal: null,
  concentrationTop: null,
  distribution: null,
  cumulativeHolders: null,
  latestCumulativeHolders: null,
  referenceDate: null,
  sinceMs: null,
  throughMs: null,
};

type QueryParams = {
  view: ChainView;
  period?: PagePeriod;
  enabled?: boolean;
  /** Latest day the compared figure changed basis: measure from there on. */
  breakMs?: number;
};

/**
 * Derives the view/period-specific historical comparison from the single
 * shared holders-history.json fetch (see useHoldersHistoryData). No
 * network request happens here — pure client-side derivation, memoized
 * per (view, period).
 */
export const useHolderHistoricalDelta = ({ view, period, enabled = true, breakMs }: QueryParams) => {
  const query = useHoldersHistoryData();
  const { data: payload, isError, isLoading, isFetching } = query;
  const active = enabled && !!period;

  const data = useMemo<HistoricalDelta | undefined>(() => {
    if (!active || !period) return undefined;
    // Original behaviour: any non-ok response (not just 404) resolved to
    // the empty-delta shape rather than throwing.
    if (isError) return EMPTY_DELTA;
    if (!payload) return undefined;

    const entries = Array.isArray(payload.entries) ? payload.entries : [];
    if (entries.length === 0) return EMPTY_DELTA;

    const sorted = entries
      .map((e) => ({ ...e, ts: dayMsOf(e.date) }))
      .filter((e) => Number.isFinite(e.ts) && e.ts <= period.lastDayMs)
      .sort((a, b) => a.ts - b.ts);

    if (sorted.length === 0) return EMPTY_DELTA;

    // periodChange rejects a baseline too far off target (a gap in the
    // archive) rather than return a comparison that's silently mislabeled.
    const change = periodChangeAfterBreaks(sorted, period, (e) => e.ts, breakMs == null ? [] : [breakMs]);
    if (!change) {
      return {
        ...EMPTY_DELTA,
        latestCumulativeHolders: sorted[sorted.length - 1]?.cumulativeHolders ?? null,
      };
    }

    const closest = change.start;
    const { sinceMs, throughMs, reason, breakMs: measuredBreakMs } = change;
    const spanFields = { sinceMs, throughMs, ...(reason ? { reason, breakMs: measuredBreakMs } : {}) };
    const referenceDate = closest.date ?? null;
    const latestCumulativeHolders = sorted[sorted.length - 1]?.cumulativeHolders ?? null;

    if (view === "combined") {
      const holderCount = Math.max(
        closest.combined?.holderCount ?? 0,
        closest.combined?.holderCountWithStakers ?? 0,
      );
      return {
        holderCount: holderCount > 0 ? holderCount : null,
        retailHolderCount: closest.combined?.retailHolderCount ?? null,
        totalBalance: closest.combined?.totalBalance ?? null,
        totalHeld: closest.combined?.totalHeld ?? closest.combined?.totalBalance ?? null,
        stakingBalance: closest.combined?.stakingBalance ?? null,
        stakingV3Balance: v3StakedOn(closest.date, closest.combined?.stakingV3Balance),
        stakingTotal:
          historyStakingPoint(closest.date, closest.combined?.stakingBalance, closest.combined?.stakingV3Balance)
            ?.stakingTotal ?? null,
        concentrationTop: closest.concentration ?? null,
        distribution: closest.distribution ?? null,
        cumulativeHolders: closest.cumulativeHolders ?? null,
        latestCumulativeHolders,
        referenceDate,
        ...spanFields,
      };
    }

    const chain = closest.chains?.[view];
    return {
      holderCount: chain?.holderCount ?? null,
      retailHolderCount: chain?.retailHolderCount ?? null,
      totalBalance: chain?.totalBalance ?? null,
      totalHeld: chain?.totalBalance ?? null,
      stakingBalance: null,
      stakingV3Balance: null,
      stakingTotal: null,
      concentrationTop: chain?.concentration ?? null,
      distribution: chain?.distribution ?? null,
      cumulativeHolders: null,
      latestCumulativeHolders,
      referenceDate,
      ...spanFields,
    };
  }, [payload, isError, view, period, active, breakMs]);

  return {
    ...query,
    data,
    isLoading: active ? isLoading : false,
    isFetching: active ? isFetching : false,
  };
};
