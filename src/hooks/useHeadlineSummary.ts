import { useHolderLiteSnapshot, type HolderLiteSnapshot } from "@/hooks/useHolderSnapshot";
import { useEcosystemHeadlineTiles, type HeadlineView } from "@/hooks/useEcosystemHeadlineTiles";
import { buildHolderSummary, type SummaryMetric } from "@/lib/holderSummary";
import type { PagePeriod } from "@/lib/period";
import { useProject } from "@/hooks/useProject";

/** The plain-language headline + trend bullets, from the same tile values the KPIs show. */
export const useHeadlineSummary = (period: PagePeriod, chain: HeadlineView = "combined") => {
  const { project } = useProject();
  const { data, isError } = useHolderLiteSnapshot();
  const snapshot = data as HolderLiteSnapshot | undefined;
  const result = useEcosystemHeadlineTiles(period, chain);
  const metric = (id: string): SummaryMetric => {
    const t = result?.tiles.find((x) => x.id === id);
    return {
      current: t?.current ?? null,
      previous: t?.previous ?? null,
      comparisonBlocked: (t?.changelogEvents?.length ?? 0) > 0,
    };
  };
  const summary =
    snapshot && result
      ? buildHolderSummary({
          holders: metric("holders"),
          retailHeld: metric("retailHeld"),
          staked: metric("staked"),
          cex: metric("cex"),
          totalSupply: snapshot.totals.totalSupply,
          rangeLabel: period.label,
          ticker: project.ticker,
        })
      : null;
  return { summary, snapshot, isError, tiles: result?.tiles ?? [] };
};
