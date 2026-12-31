import { useHolderLiteSnapshot, type HolderLiteSnapshot } from "@/hooks/useHolderSnapshot";
import { useClassificationChangelog } from "@/hooks/useClassificationChangelog";
import { useEcosystemHeadlineTiles,type EcosystemHeadlineTile, type HeadlineView } from "@/hooks/useEcosystemHeadlineTiles";
import { useExchangeFlow } from "@/hooks/useExchangeFlow";
import { useExchangeView } from "@/hooks/useExchangeView";
import { feedAsOf } from "@/hooks/useFeedAsOf";
import { usePriceHistory } from "@/hooks/usePriceHistory";
import { useTierOutflows } from "@/hooks/useTierOutflows";
import { useProject } from "@/hooks/useProject";
import { buildPriceFigure } from "@/lib/answerCards";
import { settledEntries } from "@/lib/flowFeeds";
import { settledEndMs } from "@/lib/settledEnd";
import { dayMsOf, type PagePeriod } from "@/lib/period";
import { buildWhatChanged, type FigureInput, type WhatChangedInput } from "@/lib/whatChanged";

const figureOf = (tile: EcosystemHeadlineTile | undefined): FigureInput | null =>
  !tile || tile.current === null
    ? null
    : {
        current: tile.current,
        previous: tile.previous,
        span: tile.span,
        sinceMs: tile.sinceMs,
        throughMs: tile.throughMs,
        reason: tile.reason,
        breakMs: tile.breakMs,
        events: tile.changelogEvents,
      };

/** The header figures (tiles and price) and the "what changed" summary built from the same values. */
export const useHeadlineSummary = (period: PagePeriod, chain: HeadlineView = "combined") => {
  const { project } = useProject();
  const { data, isError } = useHolderLiteSnapshot();
  const snapshot = data as HolderLiteSnapshot | undefined;
  const result = useEcosystemHeadlineTiles(period, chain);
  const { view, history } = useExchangeView();
  const { data: changelog } = useClassificationChangelog();
  const priceHistory = usePriceHistory();
  const flow = useExchangeFlow();
  const tierOutflows = useTierOutflows();

  const entries = priceHistory.data?.entries;
  const price = buildPriceFigure(entries, period);
  const tile = (id: EcosystemHeadlineTile["id"]) => result?.tiles.find((t) => t.id === id);

  let flowInput: WhatChangedInput["flow"] = null;
  if (flow.data) {
    const rows = settledEntries(flow.data);
    const last = rows[rows.length - 1];
    flowInput = { rows, settledEnd: settledEndMs({ asOf: feedAsOf(flow.data) }, undefined, last ? dayMsOf(last.date) : null) };
  }

  // Without the exchange view the tiles would print a zero exchange balance, so they wait (skeleton).
  const summary =
    snapshot && result && view
      ? buildWhatChanged({
          ticker: project.ticker,
          period,
          chainSelected: chain !== "combined",
          price,
          priceRows: entries,
          exchange: history ? { total: view.total, history, events: tile("cex")?.changelogEvents, changelog } : null,
          flow: flowInput,
          retailWallets: figureOf(tile("holders")),
          retailHeld: figureOf(tile("retailHeld")),
          staked: figureOf(tile("staked")),
          tierOutflows: tierOutflows.data ?? null,
        })
      : null;

  return { summary, snapshot, isError, tiles: view ? (result?.tiles ?? []) : [], price, hasPriceFeed: (entries?.length ?? 0) > 0 };
};
