import { useProject } from "@/hooks/useProject";
import { dustFloorText, holderTiersFor } from "@/lib/holderTiers";
import { shownConcentrationBuckets } from "@/components/WalletHoldingsWidget";
import { useMemo, useState } from "react";
import { useIntro } from "@/hooks/useMotion";
import { useClassificationChangelog, getEventsAffecting } from "@/hooks/useClassificationChangelog";
import { shortBucketLabel } from "@/lib/chartRange";
import { flowSpan, periodChange, stockSpan, type PagePeriod } from "@/lib/period";
import { exchangeBalanceChange, exchangeLineNote, untrackedReason } from "@/lib/exchangeView";
import { SameExchangesNote } from "@/components/PeriodNote";
import { useExchangeView } from "@/hooks/useExchangeView";
import { PeriodNote } from "@/components/PeriodNote";
import { withExchangeHistory } from "@/components/buildCexHistoryTiles";
import { useHeadlineTiles } from "@/hooks/useHeadlineTiles";
import { useHolderGrowth } from "@/hooks/useHolderGrowth";
import { useExchangeFlow } from "@/hooks/useExchangeFlow";
import { feedAsOf } from "@/hooks/useFeedAsOf";
import { settledEntries } from "@/lib/flowFeeds";
import { hasNoStaking, stakingNoneText } from "@/lib/stakingNote";
import { flowEmptyMessage } from "@/lib/flowEmptyState";
import { flowOutOfRangeMessage, flowWindow, staleFeedNote } from "@/lib/flowWindow";
import { emptyHistoryMessage } from "@/lib/historyEmpty";
import { useCexBalanceHistory } from "@/hooks/useCexBalanceHistory";
import { settledEndMs, walletSetChangesFor } from "@/lib/settledEnd";
import type { DisplaySelection, HolderLiteSnapshot } from "@/hooks/useHolderSnapshot";
import { formatCompact, formatSignedCompact } from "@/lib/format";
import { TerminalPanel, PanelMessage, PanelError, PanelSkeleton, Delta, WithheldCell, WithheldNote } from "./TerminalPanel";
import { StakingNoneNote } from "./StakingNoneNote";
import { TimeChart, StackedTimeCharts, StackedBody, SignedBars, CategoryBars, FlowColorLegend, type ChartMarker } from "./MiniCharts";
import { DetailsButton } from "./DetailsButton";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { heldPanelTip } from "@/lib/heldPanelTip";
import { StakedPanelTip } from "./StakedPanelTip";
import { getSeriesBreaks } from "@/lib/seriesBreaks";
import { NETWORK_STAKE_NOTE, networkStakeOf, stakingDeployDate, stakingSplitText, stakingWording, v3ChannelValue, v3StakingGapEvents } from "@/lib/staking";

const int = new Intl.NumberFormat("en-US");
const pct = (n: number, d = 1) => `${n.toFixed(d)}%`;

type Props = {
  snapshot: HolderLiteSnapshot | undefined;
  snapshotError: boolean;
  selectedView: DisplaySelection;
  period: PagePeriod;
  onExplore: (panel: string) => void;
};

/** Unbackfilled reclassifications that touch `metric`, from the chart's first
 *  point to its last, as chart markers. An event after the last data point
 *  changes nothing drawn, so it shows once the data reaches its day. */
const reclassMarkers = (
  changelog: Parameters<typeof getEventsAffecting>[0],
  metric: string,
  firstMs: number | undefined,
  lastMs: number | undefined,
): ChartMarker[] => {
  if (firstMs == null || lastMs == null) return [];
  const seen = new Set<string>();
  // Events that declare a series break are drawn as the break marker instead.
  return getEventsAffecting(changelog, metric, firstMs, lastMs)
    .filter((e) => !e.breaksSeries)
    .filter((e) => (seen.has(e.date) ? false : (seen.add(e.date), true)))
    .map((e) => ({ t: Date.parse(e.date), label: "† Reclassified", description: "Wallets were reclassified" }));
};

const LegendKey = ({
  id,
  swatch,
  label,
  value,
  active,
  onActive,
}: {
  id: string;
  swatch: string;
  label: string;
  value: string;
  active: string | null;
  onActive: (id: string | null) => void;
}) => (
  <button
    type="button"
    aria-pressed={active === id}
    aria-label={`${label} ${value}. Highlight ${label} line`}
    onMouseEnter={() => onActive(id)}
    onMouseLeave={() => onActive(null)}
    onFocus={() => onActive(id)}
    onBlur={() => onActive(null)}
    onClick={() => onActive(active === id ? null : id)}
    className={`inline-flex min-h-6 items-center gap-1 rounded px-1 text-xs text-muted-foreground transition-opacity hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
      active != null && active !== id ? "opacity-50" : ""
    }`}
  >
    <span className={`h-2 w-2 rounded-sm ${swatch}`} aria-hidden="true" />
    {label} <span className="font-semibold text-foreground">{value}</span>
  </button>
);

const firstLast = <T,>(rows: T[]) => (rows.length ? { first: rows[0], last: rows[rows.length - 1] } : null);

export const HoldersTerminal = ({ snapshot, snapshotError, selectedView, period, onExplore }: Props) => {
  const { project } = useProject();
  const noStaking = hasNoStaking(project);
  // A native coin with network-level staking (no staking contract of its own): informational tile, from the feed.
  const networkStake = noStaking ? networkStakeOf(snapshot) : null;
  const tk = project.ticker;
  const pn = project.name;
  const growth = useHolderGrowth({ view: selectedView, period });
  // The header's baseline rows, so retail wallets and concentration change as they do there.
  const { compared } = useHeadlineTiles({ view: selectedView, period });
  const intro = useIntro();
  const flow = useExchangeFlow();
  // Loading and error states of the exchange history; its rows come adjusted from useExchangeView.
  const cexHistory = useCexBalanceHistory();
  const { view: exchangeView, history: exchangeHistory, movedNote } = useExchangeView();
  const { data: changelog } = useClassificationChangelog();
  const [balanceFocus, setBalanceFocus] = useState<string | null>(null);
  const isCombined = selectedView === "combined";
  const view = snapshot?.views[selectedView];
  const combinedStaking = snapshot?.views.combined?.stakingStats;
  const v3Staking = combinedStaking?.v3 ?? null;
  // Legacy 0 / v3 N is the Solana program recorded on the v3 channel. One
  // staked series, not a TEL-style split.
  const splitStaking = (combinedStaking?.legacy?.stakedTotal ?? 0) > 0 && (v3Staking?.stakedTotal ?? 0) > 0;
  const wording = useMemo(() => stakingWording(project), [project]);
  const v3DeployDate = stakingDeployDate(v3Staking?.deployDate, project);
  const v3DeployMs = v3DeployDate ? Date.parse(v3DeployDate) : null;

  // useHolderGrowth returns the period's series already.
  const holders = useMemo(
    () => (growth.data?.series ?? []).map((p) => ({ t: Date.parse(p.timestamp), holders: p.holders })),
    [growth.data],
  );
  const balance = useMemo(
    () => withExchangeHistory(growth.data?.balanceSeries ?? [], exchangeHistory, exchangeView?.fullyMovedExchanges).map((p) => ({ t: Date.parse(p.timestamp), retail: p.retail, cex: p.cex })),
    [growth.data, exchangeHistory, exchangeView],
  );
  const staking = useMemo(
    () =>
      (growth.data?.stakingSeries ?? []).map((p) => {
        const t = Date.parse(p.timestamp);
        return {
          t,
          staking: p.staking,
          // The v3 series starts at the module's deploy; before it, v3 is 0
          // and the total is just the legacy line.
          stakingV3: v3ChannelValue(v3DeployMs, t, p.stakingV3),
          stakingTotal: p.stakingTotal,
        };
      }),
    [growth.data, v3DeployMs],
  );
  const stakingMarkers = useMemo<ChartMarker[]>(
    () =>
      staking.length && splitStaking && v3DeployMs != null && staking[0].t <= v3DeployMs
        ? [{ t: v3DeployMs, label: wording.marker, description: wording.markerNote }]
        : [],
    [staking, splitStaking, v3DeployMs, wording],
  );
  const holderMarkers = useMemo(() => reclassMarkers(changelog, "retail.count", holders[0]?.t, holders[holders.length - 1]?.t), [changelog, holders]);
  const balanceMarkers = useMemo(() => reclassMarkers(changelog, "retail.balance", balance[0]?.t, balance[balance.length - 1]?.t), [changelog, balance]);
  const holderBreaks = useMemo(() => getSeriesBreaks(changelog, ["retail.count", "holderCount"], holders[0]?.t, holders[holders.length - 1]?.t), [changelog, holders]);
  const balanceBreaks = useMemo(() => getSeriesBreaks(changelog, ["retail.balance"], balance[0]?.t, balance[balance.length - 1]?.t), [changelog, balance]);
  const stakingBreaks = useMemo(() => getSeriesBreaks(changelog, ["stakingBalance"], staking[0]?.t, staking[staking.length - 1]?.t), [changelog, staking]);
  const flowAsOf = feedAsOf(flow.data);
  const flowWin = useMemo(() => {
    // Finished days only: today's hours-so-far would draw as a false collapse.
    // The window ends today (UTC); a stale feed is not summed as the range.
    const settledFlow = settledEntries(flow.data ?? []);
    const lastFlow = settledFlow[settledFlow.length - 1];
    const win = flowWindow(settledFlow, period, settledEndMs({ asOf: flowAsOf }, undefined, lastFlow ? Date.parse(lastFlow.date) : null));
    // Net is in minus out, computed once so the bars, the total and the Explore view agree.
    return { ...win, rows: win.rows.map((e) => ({ t: Date.parse(e.date), value: e.in - e.out, in: e.in, out: e.out })) };
  }, [flow.data, period, flowAsOf]);
  const netflow = flowWin.rows;
  const flowTotals = netflow.reduce((a, r) => ({ in: a.in + r.in, out: a.out + r.out }), { in: 0, out: 0 });

  // Same period as the netflow panel.
  const cexPick = useMemo(
    () => exchangeBalanceChange(exchangeHistory, period, exchangeView?.total, changelog),
    [exchangeHistory, period, exchangeView, changelog],
  );
  const exchanges = useMemo(() => {
    if (!exchangeView) return [];
    const held = new Map(exchangeView.exchanges.map((e) => [e.name, e.currentBalance]));
    const names = new Set([...held.keys(), ...Object.keys(cexPick?.end.exchanges ?? {})]);
    return [...names]
      .map((name) => {
        const bal = held.get(name) ?? 0;
        const untracked = untrackedReason(cexPick, name, bal);
        return {
          name,
          bal,
          untracked,
          delta: cexPick && !untracked ? (cexPick.end.exchanges[name] ?? 0) - (cexPick.start.exchanges[name] ?? 0) : null,
          walletSetChanges: cexPick ? walletSetChangesFor(changelog, name, cexPick.startDayMs, cexPick.endDayMs) : [],
        };
      })
      .filter((r) => r.bal > 0 || (r.delta ?? 0) !== 0)
      .sort((a, b) => b.bal - a.bal);
  }, [exchangeView, cexPick, changelog]);
  // No exchange list at all is unknown, not zero.
  const cexTotal = exchangeView && (exchangeView.total > 0 || exchangeView.exchanges.length > 0) ? exchangeView.total : null;

  const h = firstLast(holders);
  const b = firstLast(balance);
  const s = firstLast(staking);
  // Staked = legacy + v3. Headline is today's measured total; the delta runs
  // from the period's first point, and is a "†" when that point falls in the
  // stretch where v3 wasn't recorded (no baseline, so no honest delta).
  const stakedNow = combinedStaking?.stakedTotal ?? s?.last.stakingTotal ?? s?.last.staking ?? null;
  const stakedFirst = s ? (splitStaking ? s.first.stakingTotal : s.first.stakingTotal ?? s.first.staking) : null;
  const stakedRelabel = s && splitStaking ? v3StakingGapEvents(s.first.t, s.first.stakingTotal == null ? null : 0, v3DeployDate ?? undefined, tk) : [];
  const stakingSplit = splitStaking && v3Staking && combinedStaking?.legacy
    ? stakingSplitText(wording, formatCompact(combinedStaking.legacy.stakedTotal), formatCompact(v3Staking.stakedTotal))
    : null;
  const loading = growth.isLoading;
  const growthFailed = !!growth.error && !growth.data;

  // A line needs two points; below that, say why (none yet / one snapshot / range predates history).
  const series = (content: React.ReactNode, count: number, firstMs: string | undefined) =>
    loading ? (
      <PanelSkeleton />
    ) : growthFailed ? (
      <PanelError>Couldn't load holder history.</PanelError>
    ) : count > 1 ? (
      content
    ) : (
      <PanelMessage>{emptyHistoryMessage(count, firstMs ? Date.parse(firstMs) : undefined, period)}</PanelMessage>
    );

  const stats = view?.balanceStats;
  const buckets = stats?.distributionBuckets ?? [];
  const top = view?.concentration?.top ?? {};
  // Baseline is a history row, never the previous snapshot.
  const prevTop = compared.concentration.row?.concentrationTop ?? {};
  const topRelabel = compared.concentration.withheld;
  // Same bucket selection as the Explore panel (config buckets present in the feed and below the holder count).
  const holderCount = view?.metrics?.holderCount;
  // Unknown stays null: "—" in the table, never a 0% share.
  const retailTotal = stats?.total ?? null;

  // Retail wallets: the header's two figures.
  const walletsNow = view?.metrics?.holderCount ?? h?.last.holders ?? null;
  const walletsBase = compared.retailWallets.row;
  const walletsChange = walletsNow != null && walletsBase?.holderCount != null ? walletsNow - walletsBase.holderCount : null;
  const walletsSpan = walletsBase?.referenceDate ? walletsBase : null;
  const walletsRelabel = compared.retailWallets.withheld;

  // The held panel's retail line carries the header card's change.
  const heldBase = compared.retailHeld.row;
  const heldSince = compared.retailHeld.withheld.length === 0 && heldBase?.totalBalance != null ? heldBase.sinceMs : null;
  const walletsSince = walletsRelabel.length === 0 && walletsChange != null ? walletsSpan?.sinceMs : null;

  // Where each chart's own data departs from the period (nothing when it covers it).
  const stakedSpan = periodChange(staking, period, (p) => p.t);
  const stakedSince = stakedRelabel.length === 0 && stakedFirst != null ? stakedSpan?.sinceMs : null;
  const flowNet = flowTotals.in - flowTotals.out;
  const flowNote = { sinceMs: flowWin.sinceMs, throughMs: flowWin.stale ? null : flowWin.throughMs };
  const concentrationSpan = compared.concentration.row?.referenceDate ? compared.concentration.row : null;
  // The day note belongs to the change, so it shows only where a change does.
  const concentrationNoted =
    topRelabel.length === 0 &&
    Object.keys(prevTop).some((n) => n in top) &&
    (concentrationSpan?.sinceMs != null || concentrationSpan?.throughMs != null);
  // The same change as the header's exchange card.
  const cexRelabel = cexPick ? getEventsAffecting(changelog, "cexBalance", cexPick.startDayMs, cexPick.endDayMs) : [];
  const cexChange = cexPick && cexTotal != null ? cexPick.change : null;
  // Said only beside a change that is shown.
  const lineNote = isCombined && cexRelabel.length === 0 && cexChange != null ? exchangeLineNote(cexPick) : null;
  // Wallets under the lowest wallet-size range are in the count but in no bar.
  const dustFloor = dustFloorText(holderTiersFor(project));
  const barsLeaveDust =
    dustFloor !== null && holderCount != null && buckets.length > 0 && buckets.reduce((n, bk) => n + bk.count, 0) < holderCount;
  const exchangeShareNote = movedNote && <p className="px-3 py-1 text-xs text-muted-foreground" data-testid="moved-note">{movedNote}</p>;

  return (
    <div className={`flex flex-col gap-3 ${intro ? "ha-stagger" : ""}`} data-testid="holders-terminal">
      <div
        className="grid shrink-0 grid-cols-2 gap-3"
        data-testid="holders-primary"
      >
      <TerminalPanel
        chart="hero"
        title="Retail wallets"
        info={`Wallets holding more than 0 ${tk}, excluding exchange, DEX, contract and ${pn}-controlled wallets.`}
        stat={
          h && (
            <>
              <span className="font-semibold text-foreground">{int.format(walletsNow ?? h.last.holders)}</span>
              <Delta value={walletsChange} format={(n) => int.format(Math.round(n))} relabel={walletsRelabel} metric="retailWallets" span={stockSpan(period, walletsSpan ?? undefined)} />
              {walletsRelabel.length === 0 && walletsChange != null && <PeriodNote period={period} span={walletsSpan} />}
            </>
          )
        }
        actions={<DetailsButton onClick={() => onExplore("trends")} label="Retail wallets" />}
      >
        {series(
          <TimeChart
            data={holders}
            series={[{ key: "holders", label: "Wallets", color: "hsl(var(--primary))", measuredFromMs: walletsSince }]}
            format={(n) => int.format(n)}
            tableTitle="Retail wallets by date"
            label={h ? `Retail wallets from ${int.format(h.first.holders)} to ${int.format(h.last.holders)} over the period.` : "Retail wallets"}
            markers={holderMarkers}
            breaks={holderBreaks}
          />,
          holders.length,
          growth.data?.series?.[0]?.timestamp,
        )}
      </TerminalPanel>

      <TerminalPanel
        fit
        title={`${tk} held`}
        info={heldPanelTip(project, {
          stakedTotal: v3Staking ? (combinedStaking?.stakedTotal ?? 0) : (combinedStaking?.stakedTotal ?? null),
          stakedV3: v3Staking?.stakedTotal ?? null,
        })}
        stat={
          b && (
            <>
              <LegendKey id="retail" swatch="bg-primary" label="Retail" value={formatCompact(b.last.retail)} active={isCombined ? balanceFocus : null} onActive={setBalanceFocus} />
              <LegendKey
                id="cex"
                swatch="bg-[hsl(var(--ha-accent))]"
                label="Exchanges"
                value={cexTotal != null ? formatCompact(cexTotal) : "—"}
                active={isCombined ? balanceFocus : null}
                onActive={setBalanceFocus}
              />
            </>
          )
        }
        actions={<DetailsButton onClick={() => onExplore("balances")} label={`${tk} held`} />}
      >
        <StackedBody>
          {!isCombined ? (
            <PanelMessage>Available for all chains combined only.</PanelMessage>
          ) : (
            series(
              <StackedTimeCharts
                data={balance}
                tableTitle="Retail and exchange balances by date"
                series={[
                  { key: "retail", label: "Retail", color: "hsl(var(--primary))", measuredFromMs: heldSince },
                  { key: "cex", label: "Exchanges", color: "hsl(var(--ha-accent))", measuredFromMs: cexRelabel.length === 0 && cexChange != null ? cexPick?.sinceMs : null },
                ]}
                format={(n) => `${formatCompact(n)} ${tk}`}
                label={b ? `Retail ${tk} ${formatCompact(b.last.retail)}, exchange ${tk} ${b.last.cex != null ? formatCompact(b.last.cex) : "unknown"} at the end of the period.${lineNote ? ` ${lineNote}` : ""}` : `${tk} held`}
                markers={balanceMarkers}
                breaks={balanceBreaks}
                highlight={balanceFocus}
              />,
              balance.length,
              growth.data?.balanceSeries?.[0]?.timestamp,
            )
          )}
        </StackedBody>
        <SameExchangesNote note={lineNote} className="px-3 py-1" />
        {isCombined && exchangeShareNote}
      </TerminalPanel>

      </div>
      <div className="grid shrink-0 grid-cols-2 gap-3" data-testid="holders-secondary">
      <TerminalPanel
        chart="standard"
        title="Exchange net flow"
        info={`Daily ${tk} deposited to minus withdrawn from known exchange wallets. A deposit is not necessarily a sale.`}
        stat={
          netflow.length > 0 && (
            <>
              <Delta value={flowNet} format={(n) => formatCompact(n)} metric="exchangeNetFlow" span={flowSpan(period, flowWin)} />
              <PeriodNote period={period} span={flowNote} />
              <span className="text-xs text-muted-foreground">
                to exchanges {formatCompact(flowTotals.in)} · from exchanges {formatCompact(flowTotals.out)}
              </span>
              {flowWin.stale && flowWin.lastMs != null && (
                <span className="text-xs font-medium text-warning" data-testid="flow-stale-note">{staleFeedNote(flowWin.lastMs)}</span>
              )}
            </>
          )
        }
        actions={<DetailsButton onClick={() => onExplore("flows")} label="Exchange flows" />}
      >
        {flow.isLoading ? (
          <PanelSkeleton />
        ) : flow.isError ? (
          <PanelError>Couldn't load exchange flows.</PanelError>
        ) : netflow.length ? (
          <div className="flex h-full flex-col">
            <FlowColorLegend className="shrink-0" />
            <div className="min-h-0 flex-1">
              <SignedBars
                data={netflow.map(({ t, value }) => ({ t, value }))}
                metric="exchangeNetFlow"
                seriesLabel="Net to exchanges"
                format={(n) => `${formatSignedCompact(n)} ${tk}`}
                label={`Net exchange flow over the period: ${formatSignedCompact(flowNet)} ${tk}.`}
              />
            </div>
          </div>
        ) : (
          <PanelMessage>
            {flowWin.lastMs != null ? flowOutOfRangeMessage(flowWin.lastMs) : flowEmptyMessage(project, "exchange")}
          </PanelMessage>
        )}
      </TerminalPanel>

      <TerminalPanel
        fit
        title="Concentration"
        info={`Share of retail ${tk} held by the largest N retail wallets. Change is over the selected period (${period.label}).`}
        stat={
          stats && (
            <span className="text-xs text-muted-foreground">Gini <span className="font-semibold text-foreground">{Number.isFinite(stats.gini) ? stats.gini.toFixed(3) : "—"}</span></span>
          )
        }
        actions={<DetailsButton onClick={() => onExplore("concentration")} label="Concentration" />}
        flush
      >
        {!snapshot ? (
          <div className="p-3">{snapshotError ? <PanelError>Couldn't load the holder snapshot.</PanelError> : <PanelSkeleton />}</div>
        ) : (
          <table className="w-full text-sm tabular-nums">
            <caption className="sr-only">Share of retail {tk} held by the top wallets</caption>
            <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-1 text-left font-medium">Top</th>
                <th scope="col" className="px-2 py-1 text-left font-medium">Share</th>
                <th scope="col" className="px-3 py-1 text-right font-medium">
                  {tk}
                  {concentrationNoted && (
                    <>
                      {" · Change · "}
                      <PeriodNote period={period} span={concentrationSpan} />
                    </>
                  )}
                </th>
              </tr>
              {topRelabel.length > 0 && (
                <tr>
                  <td colSpan={3} className="px-3 pb-1">
                    <WithheldNote events={topRelabel} />
                  </td>
                </tr>
              )}
            </thead>
            <tbody>
              {[...shownConcentrationBuckets(holderTiersFor(project).concentrationBuckets, top, holderCount)]
                .sort((a, z) => a - z)
                .map((b) => [String(b), top[String(b)]] as const)
                .map(([n, bal]) => {
                  const share = retailTotal != null && retailTotal > 0 ? (bal / retailTotal) * 100 : null;
                  const prev = prevTop[n];
                  return (
                    <tr key={n} className="border-t border-border/50">
                      <th scope="row" className="px-3 py-1 text-left font-medium">{int.format(Number(n))}</th>
                      <td className="px-2 py-1">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-full min-w-[3rem] overflow-hidden rounded-full bg-muted" aria-hidden="true">
                            <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(share ?? 0, 100)}%` }} />
                          </div>
                          <span className="w-12 shrink-0 text-right">{share == null ? "—" : pct(share)}</span>
                        </div>
                      </td>
                      <td className="px-3 py-1 text-right">
                        <span className="mr-1.5">{formatCompact(bal)}</span>
                        <Delta inTable value={prev != null ? bal - prev : null} format={(x) => formatCompact(x, 1)} relabel={topRelabel} metric="concentration" row={`top-${n}`} span={stockSpan(period, concentrationSpan ?? undefined)} />
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        )}
      </TerminalPanel>
      </div>
      <Accordion type="single" collapsible className="shrink-0" data-testid="holders-details">
        <AccordionItem value="details" className="rounded-lg border border-border bg-card px-4">
          <AccordionTrigger className="py-3 text-sm font-semibold">
            Details: staked, wallet sizes, exchange balances
          </AccordionTrigger>
          <AccordionContent>
            <div className="grid grid-cols-3 gap-3" data-testid="holders-tables">
      <TerminalPanel
        chart="standard"
        title={`Staked ${tk}`}
        info={noStaking ? (networkStake ? NETWORK_STAKE_NOTE : stakingNoneText(project)) : <StakedPanelTip />}
        stat={
          s &&
          stakedNow != null && (
            <>
              <span className="font-semibold text-foreground" data-testid="staked-total">{formatCompact(stakedNow)}</span>
              <Delta
                value={stakedFirst != null ? stakedNow - stakedFirst : stakedRelabel.length ? 0 : null}
                format={(n) => formatCompact(n)}
                relabel={stakedRelabel}
                metric="staked"
                span={stockSpan(period, stakedSpan ?? undefined)}
              />
              {stakedRelabel.length === 0 && stakedFirst != null && <PeriodNote period={period} span={stakedSpan} />}
            </>
          )
        }
        actions={noStaking ? undefined : <DetailsButton onClick={() => onExplore("staking")} label="Staking" />}
      >
        {noStaking ? (
          // The feed decides between the note and the tile, so wait for it (same states as the Concentration panel).
          snapshot ? <StakingNoneNote networkStake={networkStake} /> : snapshotError ? <PanelError>Couldn't load the holder snapshot.</PanelError> : <PanelSkeleton />
        ) : !isCombined ? (
          <PanelMessage>Available for all chains combined only.</PanelMessage>
        ) : (
          series(
            splitStaking ? (
              <div className="flex h-full min-h-0 flex-col">
                {stakingSplit && combinedStaking?.legacy && (
                  // Doubles as the chart's legend (swatches match the series).
                  <p className="flex shrink-0 flex-wrap items-center gap-x-2 text-xs tabular-nums text-muted-foreground" data-testid="staked-split">
                    <span className="sr-only">{stakingSplit}</span>
                    <span aria-hidden="true" className="inline-flex items-center gap-1">
                      <span className="h-0.5 w-2.5 bg-primary" />
                      Total
                    </span>
                    <span aria-hidden="true" className="inline-flex items-center gap-1">
                      <span className="w-2.5 border-t border-dashed border-muted-foreground" />
                      {wording.legacyShort} <span className="font-semibold text-foreground">{formatCompact(combinedStaking.legacy.stakedTotal)}</span>
                    </span>
                    <span aria-hidden="true" className="inline-flex items-center gap-1">
                      <span className="h-1.5 w-1.5 rounded-full bg-ha-accent" />
                      {wording.v3Short} <span className="font-semibold text-foreground">{formatCompact(v3Staking?.stakedTotal ?? 0)}</span>
                    </span>
                  </p>
                )}
                <div className="min-h-0 flex-1">
                  <TimeChart
                    data={staking}
                    series={[
                      { key: "stakingTotal", label: "Total staked", color: "hsl(var(--primary))", connectNulls: false, measuredFromMs: stakedSince },
                      { key: "staking", label: wording.legacy, color: "hsl(var(--muted-foreground))", dashed: true },
                      { key: "stakingV3", label: wording.v3, color: "hsl(var(--ha-accent))", connectNulls: false },
                    ]}
                    markers={stakingMarkers}
                    breaks={stakingBreaks}
                    format={(n) => `${formatCompact(n)} ${tk}`}
                    tableTitle={`Staked ${tk} by date`}
                    label={`Staked ${tk} ${stakedNow != null ? formatCompact(stakedNow) : ""} now${stakingSplit ? ` (${stakingSplit})` : ""}. The ${wording.legacy.toLowerCase()} fell as stakers moved to the ${wording.v3}; ${wording.v3Short} balances before the latest snapshot weren't recorded.`}
                  />
                </div>
              </div>
            ) : (
              <TimeChart
                kind="area"
                breaks={stakingBreaks}
                data={staking.map((p) => ({ t: p.t, staking: p.stakingTotal ?? p.staking ?? p.stakingV3 }))}
                series={[{ key: "staking", label: "Staked", color: "hsl(var(--primary))", measuredFromMs: stakedSince }]}
                format={(n) => `${formatCompact(n)} ${tk}`}
                tableTitle={`Staked ${tk} by date`}
                label={s ? `Staked ${tk} ${formatCompact(s.last.stakingTotal ?? s.last.staking ?? s.last.stakingV3 ?? 0)} at the end of the period.` : `Staked ${tk}`}
              />
            ),
            staking.length,
            growth.data?.stakingSeries?.[0]?.timestamp,
          )
        )}
      </TerminalPanel>
      <TerminalPanel
        chart="standard"
        title="Wallet sizes"
        info={`Retail wallets by balance (${tk}). The gold bar contains the average balance${stats ? ` (${formatCompact(stats.average)} ${tk})` : ""}.`}
        stat={
          stats && (
            <span className="text-xs text-muted-foreground">
              median <span className="font-semibold text-foreground">{formatCompact(stats.median)}</span>
            </span>
          )
        }
        actions={<DetailsButton onClick={() => onExplore("balances")} label="Wallet sizes" />}
      >
        {!snapshot ? (
          snapshotError ? <PanelError>Couldn't load the holder snapshot.</PanelError> : <PanelSkeleton />
        ) : buckets.length ? (
          <div className="flex h-full flex-col">
            <div className="min-h-0 flex-1">
              <CategoryBars
                data={buckets.map((bk) => ({
                  name: shortBucketLabel(bk.rangeLabel),
                  full: bk.rangeLabel,
                  value: bk.count,
                  highlight: bk.rangeLabel === stats?.averageRangeLabel,
                }))}
                format={(n) => int.format(n)}
                label={`Retail wallets by balance: ${buckets.map((bk) => `${bk.rangeLabel} ${int.format(bk.count)}`).join(", ")}.`}
              />
            </div>
            {barsLeaveDust && (
              <p className="shrink-0 text-xs text-muted-foreground" data-testid="dust-note">
                Wallets holding less than {dustFloor} {tk} are not shown in these bars.
              </p>
            )}
          </div>
        ) : (
          <PanelMessage>No balance data.</PanelMessage>
        )}
      </TerminalPanel>
      <TerminalPanel
        fit
        title="Exchange balances"
        info={`${tk} held at each exchange's known wallets, with the change over the selected period.`}
        stat={
          cexTotal != null && cexTotal > 0 && (
            <>
              <span className="font-semibold text-foreground">{formatCompact(cexTotal)}</span>
              <Delta value={cexChange} format={(x) => formatCompact(x)} relabel={cexRelabel} metric="exchangeBalance" span={stockSpan(period, cexPick ?? undefined)} />
              {cexRelabel.length === 0 && cexChange != null && <PeriodNote period={period} span={cexPick} />}
            </>
          )
        }
        actions={<DetailsButton onClick={() => onExplore("exchanges")} label="Exchange balances" />}
        flush
      >
        {cexHistory.isError ? (
          <PanelError>Couldn't load exchange balances.</PanelError>
        ) : !exchangeHistory ? (
          <div className="p-3">{snapshotError ? <PanelError>Couldn't load the holder snapshot.</PanelError> : <PanelSkeleton />}</div>
        ) : (
          <table className="w-full text-sm tabular-nums">
            <caption className="sr-only">{tk} held per exchange</caption>
            <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-1 text-left font-medium">Exchange</th>
                <th scope="col" className="px-2 py-1 text-right font-medium">{tk}</th>
                <th scope="col" className="px-3 py-1 text-right font-medium">Change</th>
              </tr>
            </thead>
            <tbody>
              {exchanges.map((r) => (
                <tr key={r.name} className="border-t border-border/50">
                  <th scope="row" className="max-w-[8rem] truncate px-3 py-1 text-left font-medium" title={r.name}>
                    {r.name}
                    {r.walletSetChanges.length > 0 && (
                      <span
                        className="ml-1 text-warning cursor-help"
                        title={`Wallet set changed in this window: ${r.walletSetChanges.map((e) => `${e.date} ${e.summary}`).join("; ")}`}
                        aria-label="Wallet set changed in this window"
                      >
                        †
                      </span>
                    )}
                  </th>
                  <td className="px-2 py-1 text-right">{formatCompact(r.bal)}</td>
                  <td className="px-3 py-1 text-right">
                    {r.untracked ? (
                      <WithheldCell reason={r.untracked} />
                    ) : (
                      <Delta value={r.delta} format={(x) => formatCompact(x, 1)} metric="exchangeBalance" row={r.name} span={stockSpan(period, cexPick ?? undefined)} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {cexRelabel.length === 0 && cexChange != null && <SameExchangesNote note={cexPick?.sameExchanges} className="px-3 py-1" />}
        {exchangeShareNote}
      </TerminalPanel>
            </div>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
};
