import { useHolderHistoricalDelta, type HistoricalDelta } from "./useHolderHistoricalDelta";
import type { ChainView } from "@/lib/chainViews";
import { useExchangeView } from "./useExchangeView";
import { useClassificationChangelog, type ClassificationEvent } from "./useClassificationChangelog";
import { dayMsOf, type PagePeriod } from "@/lib/period";
import { exchangeBalanceChange } from "@/lib/exchangeView";
import { breakReasonOn, comparisonFor, seriesBreakIn } from "@/lib/periodBreaks";

type Params = {
  view: ChainView;
  /** Without one nothing is compared. */
  period?: PagePeriod;
};

/**
 * The comparison re-measured from the latest reclassification, or null when
 * there was none or no row after it can be compared (the change stays withheld).
 */
const measuredFrom = (
  delta: HistoricalDelta | undefined,
  events: ClassificationEvent[],
  field: "holderCount" | "totalBalance",
): HistoricalDelta | null => {
  if (!delta?.reason || delta[field] == null) return null;
  return breakReasonOn(events, delta.breakMs) === "remeasured" ? { ...delta, reason: "remeasured" } : delta;
};

/**
 * Single source of baseline/previous-value data for the headline KPI tiles
 * (Retail Holders, Total TEL Held, Staked TEL, CEX Balance) shared by
 * HolderKpiHero and WalletHoldingsWidget's Holder Snapshot section. Both
 * components used to compute these independently — one always resolved a
 * dated baseline, the other disabled that at 1D and fell back to three
 * different undated sources (holders-lite previousMetrics for
 * holders/balance, a hardcoded null for staking, the live CEX flow
 * snapshot's own previousBalance for CEX) — so the same tile could show two
 * different deltas depending on which component rendered it. This hook
 * makes that impossible by construction: every caller reads the same
 * periodChange baseline, unconditionally (no 1D special case).
 */
export const useHeadlineTiles = ({ view, period }: Params) => {
  const { data: historicalDelta } = useHolderHistoricalDelta({ view, period, enabled: true });
  // The adjusted history, so the header agrees with the Supply view and the exchange panels.
  const { view: exchangeView, history: cexHistory } = useExchangeView();
  const { data: changelog } = useClassificationChangelog();

  const cexChange = period ? exchangeBalanceChange(cexHistory, period, exchangeView?.total, changelog) : null;
  const cexBaseline = cexChange?.start ?? null;

  // The day each change ends on: the history's last row in the period.
  const holdersEndMs = historicalDelta?.throughMs ?? period?.lastDayMs ?? NaN;
  const cexEndMs = cexChange?.endDayMs ?? NaN;
  const holdersBaselineTs = historicalDelta?.referenceDate ? dayMsOf(historicalDelta.referenceDate) : NaN;
  const cexBaselineTs = cexBaseline ? dayMsOf(cexBaseline.date) : NaN;

  // Reclassification events between each tile's baseline date and end date, for
  // the metric that tile shows — see ChangeIndicator's changelogEvents doc.
  //
  // The headline balance tile USED to be "Total TEL Held" (retail + CEX) and
  // was deliberately excluded here, because relabelling a wallet between
  // retail and CEX leaves their sum unchanged. That tile now shows Retail
  // only (2026-08-22 — the blend double-counted the CEX tile and hid
  // retail<->CEX rotation), so that reasoning no longer applies: it moves on a
  // relabel with no TEL moving, and needs suppression like the holders tile.
  // `retailBalance` is the same retail.balance event set `concentration` uses.
  //
  // "Staked TEL" is still excluded: the staking contract is untouched by these
  // reclassifications.
  const holdersBreak = seriesBreakIn(changelog, "retail.count", holdersBaselineTs, holdersEndMs);
  const balanceBreak = seriesBreakIn(changelog, "retail.balance", holdersBaselineTs, holdersEndMs);
  const events: {
    holders: ClassificationEvent[];
    concentration: ClassificationEvent[];
    retailBalance: ClassificationEvent[];
    cex: ClassificationEvent[];
  } = {
    holders: holdersBreak.events,
    concentration: balanceBreak.events,
    retailBalance: balanceBreak.events,
    cex: seriesBreakIn(changelog, "cexBalance", cexBaselineTs, cexEndMs).events,
  };

  const { data: holdersAfterBreak } = useHolderHistoricalDelta({ view, period, breakMs: holdersBreak.breakMs });
  const { data: balanceAfterBreak } = useHolderHistoricalDelta({ view, period, breakMs: balanceBreak.breakMs });

  const measured = {
    holders: measuredFrom(holdersAfterBreak, events.holders, "holderCount"),
    retailHeld: measuredFrom(balanceAfterBreak, events.retailBalance, "totalBalance"),
  };

  return {
    /** Compared with the period's baseline; `events` says which figures that cannot measure. */
    historicalDelta,
    /** Per figure: the comparison from its latest reclassification on, or null. */
    measured,
    /** Per figure: the row to compare with and what blocks it. The panels read these. */
    compared: {
      retailWallets: comparisonFor(historicalDelta, measured.holders, events.holders, "holderCount"),
      retailHeld: comparisonFor(historicalDelta, measured.retailHeld, events.retailBalance, "totalBalance"),
      tierWallets: comparisonFor(historicalDelta, measured.holders, events.holders, "distribution"),
      tierBalances: comparisonFor(historicalDelta, measured.retailHeld, events.retailBalance, "distribution"),
      concentration: comparisonFor(historicalDelta, measured.retailHeld, events.concentration, "concentrationTop"),
    },
    cexPrevious: cexChange?.startTotal ?? null,
    /** The history's own end total, the other side of `cexPrevious`. */
    cexCurrent: cexChange?.endTotal ?? null,
    cexReferenceDate: cexBaseline?.date ?? null,
    cexSpan: {
      sinceMs: cexChange?.sinceMs ?? null,
      throughMs: cexChange?.throughMs ?? null,
      reason: cexChange?.reason,
      breakMs: cexChange?.breakMs,
      sameExchanges: cexChange?.sameExchanges,
    },
    events,
  };
};
