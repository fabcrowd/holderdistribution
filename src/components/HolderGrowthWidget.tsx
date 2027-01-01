import { ZoomFrame } from "@/components/chart/ZoomFrame";
import { useChartZoom } from "@/hooks/useChartZoom";
import { useSeriesToggle } from "@/hooks/useSeriesToggle";
import { ChartLegend } from "@/components/chart/ChartLegend";
import { toggleHidden, sliceWindow } from "@/lib/chartZoom";
import { useMemo, useState } from "react";
import { useProjectCopy } from "@/hooks/useProjectCopy";
import { SubPanelTabs } from "@/components/SubPanelTabs";
import { TabsContent } from "@/components/ui/tabs";
import { WithheldChange } from "@/components/terminal/TerminalPanel";
import { PeriodNote, SameExchangesNote } from "@/components/PeriodNote";
import { useExchangeView } from "@/hooks/useExchangeView";
import { useCexBalanceHistory } from "@/hooks/useCexBalanceHistory";
import { withExchangeHistory } from "@/components/buildCexHistoryTiles";
import { exchangeBalanceChange, exchangeLineNote } from "@/lib/exchangeView";
import { TONE_CLASS, toneFor, type MetricId } from "@/lib/metricPolarity";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Callout } from "@/components/ui/callout";
import { NotedTooltip, markerLines } from "@/components/chart/ChartMarkers";
import { baseValueFrom, beforeKeyOf, measuredFromDay, measuredFromLine, measuredFromSentence, withMeasuredBefore, withStartRow } from "@/components/terminal/MiniCharts";
import { groupMarkers, markerCollapseGap, markerNotesByRow, reclassMarkers } from "@/lib/chartMarkers";
import { useHolderGrowth } from "@/hooks/useHolderGrowth";
import { useHeadlineTiles } from "@/hooks/useHeadlineTiles";
import { useHolderLiteSnapshot, type DisplaySelection } from "@/hooks/useHolderSnapshot";
import { chartLagsPage } from "@/lib/chartFreshness";
import { useProject } from "@/hooks/useProject";
import { hasNoStaking } from "@/lib/stakingNote";
import { chainViewLabel } from "@/lib/chainViews";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, ReferenceLine } from "recharts";
import "@/lib/rechartsMotion";
import { Clock, Database, Layers, Loader2, TrendingDown, TrendingUp } from "lucide-react";
import { COMPACT_AXIS, formatCompact, formatRelativeAge, formatShortDate } from "@/lib/format";
import { InfoTooltip } from "@/components/InfoTooltip";
import { useClassificationChangelog, getEventsAffecting } from "@/hooks/useClassificationChangelog";
import { insertGapBreaks } from "@/lib/seriesGaps";
import { stakingDeployDate, stakingSplitText, stakingWording, v3ChannelValue, v3StakingGapEvents, type StakingWording } from "@/lib/staking";
import { computeSeriesDomain, computeBreakAwareDomain, activeKeys, maskExcludedSegments } from "@/lib/chartDomain";
import { computeYAxis, computeYAxisFromRows, distinctTickFormatter } from "@/lib/chartAxes";
import { AxisBaselineNote } from "@/components/chart/AxisBaselineNote";
import { ChartDataTable } from "@/components/chart/ChartDataTable";
import { HistoryStartNote } from "@/components/chart/HistoryStartNote";
import { breakTooltip, getSeriesBreaks, insertBreakSpacers } from "@/lib/seriesBreaks";
import { dayMsOf, periodChange, stockSpan, type DataSpan, type PagePeriod, type RangeId } from "@/lib/period";

type HolderGrowthWidgetProps = {
  selectedView: DisplaySelection;
  period: PagePeriod;
  onRangeChange: (id: RangeId) => void;
};



const holdersChartConfig = (ticker: string) => ({
  holders: {
    label: `Wallets with >0 ${ticker}`,
    color: "hsl(var(--primary))",
  },
});

// No blended "Total" series here by design (removed 2026-08-22). Summing these
// three is invariant to the movement this chart exists to show — 1B rotating
// from exchanges into self-custody leaves a total flat while Retail and CEX
// move in opposite directions — and it inherited every component's measurement
// gaps. Plot the components; the rotation is the signal. See tasks/todo.md.
const balanceChartConfig = {
  retail: {
    label: "Retail Only",
    color: "hsl(217 91% 60%)",
  },
  cex: {
    label: "Exchange Balance",
    color: "hsl(28 90% 55%)",
  },
  dex: {
    label: "DEX Liquidity",
    color: "hsl(262 70% 62%)",
  },
} as const;

type BalanceSeriesKey = keyof typeof balanceChartConfig;

/** Below this many snapshots the Wallets line is a stub; say so rather than show a near-empty plot. */
const SPARSE_HISTORY_POINTS = 8;

const stakingChartConfigFor = (wording: StakingWording) => ({
  stakingTotal: { label: "Total staked", color: "hsl(var(--primary))" },
  staking: { label: wording.legacy, color: "hsl(var(--muted-foreground))" },
  stakingV3: { label: wording.v3, color: "hsl(var(--ha-accent))" },
});
const STAKING_SERIES_KEYS = ["stakingTotal", "staking", "stakingV3"] as const;

/** Dot only where a series has a value with no neighbour (no line drawn). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const isolatedDot = (rows: Array<Record<string, number | null>>, key: string, color: string) => (props: any) => {
  const i = props?.index as number;
  const has = (j: number) => rows[j] != null && rows[j][key] != null;
  return has(i) && !has(i - 1) && !has(i + 1) && Number.isFinite(props?.cx) ? (
    <circle key={`${key}-${i}`} cx={props.cx} cy={props.cy} r={3.5} fill={color} />
  ) : (
    <g key={`${key}-${i}`} />
  );
};

const formatInteger = (value: number) => new Intl.NumberFormat().format(value);

const isoDay = (ms: number | null): string | undefined => (ms == null ? undefined : new Date(ms).toISOString().slice(0, 10));

/** NotedTooltip without the muted overlay lines, which repeat their series' value. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const DrawnTooltip = ({ payload, ...props }: any) => (
  <NotedTooltip
    {...props}
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    payload={payload?.filter((p: any) => !String(p.dataKey).endsWith(beforeKeyOf("")))}
  />
);

// Tier is picked from the MAGNITUDE while the printed number keeps its sign, so
// a negative delta renders "-1.23B <ticker>". Testing `value >= 1e9` directly (as this
// did before the Change view existed) sends every negative straight to the
// integer branch and prints "-1,234,567,890 <ticker>".
// `digits` lets a tight y-axis add precision so neighbouring gridlines stay distinct.
const compactAmount = (value: number, unit: string, digits = 2) =>
  `${formatCompact(value, { ...COMPACT_AXIS, digits })} ${unit}`;

// Explicit +/- so a rebased delta reads as a direction, not just a quantity.
const signedAmount = (value: number, unit: string, digits = 2) => {
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${compactAmount(Math.abs(value), unit, digits)}`;
};

type BalanceMode = "balance" | "change";

const HolderGrowthWidget = ({ selectedView, period, onRangeChange }: HolderGrowthWidgetProps) => {
  const { data: pageSnapshot } = useHolderLiteSnapshot();
  const { project } = useProject();
  // Label from the project's chains[] (TEL: Combined / Ethereum / Polygon / Base).
  const config = { label: chainViewLabel(project, selectedView) };
  const { ticker } = useProjectCopy();
  const chartConfig = useMemo(() => holdersChartConfig(ticker), [ticker]);
  const stakingChartConfig = useMemo(() => stakingChartConfigFor(stakingWording(project)), [project]);
  const v3DeployDate = stakingDeployDate(pageSnapshot?.views.combined?.stakingStats?.v3?.deployDate, project);
  const v3DeployMs = v3DeployDate ? Date.parse(v3DeployDate) : null;
  const formatCompactAmount = (value: number, digits?: number) => compactAmount(value, ticker, digits);
  const formatSignedAmount = (value: number, digits?: number) => signedAmount(value, ticker, digits);

  const { data, isLoading, error } = useHolderGrowth({
    view: selectedView,
    period,
  });

  const { data: changelog } = useClassificationChangelog();

  // The headline tiles' baselines, so this widget's delta badges cannot
  // disagree with theirs for the same range.
  const { historicalDelta, compared } = useHeadlineTiles({
    view: selectedView,
    period,
  });
  const walletsBase = compared.retailWallets.row;
  const heldBase = compared.retailHeld.row;
  const pageMetrics = pageSnapshot?.views?.[selectedView]?.metrics;

  // The exchange line and its note follow the adjusted exchange history, as every exchange figure does.
  const { view: exchangeView, history: exchangeHistory, movedNote } = useExchangeView();
  const { isError: exchangeHistoryFailed } = useCexBalanceHistory();

  const chartData = useMemo(() => {
    const series = data?.series ?? [];
    return series
      .map((point) => {
        const timestamp = Date.parse(point.timestamp);
        const holders = Number(point.holders);
        if (!Number.isFinite(timestamp) || !Number.isFinite(holders)) return null;
        const cumulativeHolders = Number.isFinite(point.cumulativeHolders)
          ? (point.cumulativeHolders as number)
          : null;
        return { timestamp, holders, cumulativeHolders, gapDays: point.gapDays ?? null };
      })
      .filter((entry): entry is {
        timestamp: number;
        holders: number;
        cumulativeHolders: number | null;
        gapDays: number | null;
      } => !!entry)
      .sort((a, b) => a.timestamp - b.timestamp);
  }, [data?.series]);

  // Text alternative for the holders line: start, end and net change in
  // one sentence (the chart's points are mouse-only tooltips).
  const holdersAriaSummary = useMemo(() => {
    if (chartData.length === 0) return "Retail wallets: no data for this range.";
    const f = chartData[0];
    const l = chartData[chartData.length - 1];
    const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
    const n = new Intl.NumberFormat();
    const d = l.holders - f.holders;
    const change = d === 0 ? "no net change" : `${d > 0 ? "up" : "down"} ${n.format(Math.abs(d))}`;
    return `Retail wallets line chart: ${n.format(f.holders)} on ${day.format(f.timestamp)} to ${n.format(l.holders)} on ${day.format(l.timestamp)}, ${change}.`;
  }, [chartData]);

  // Render-only view of chartData: breaks the line across days the pipeline
  // never sampled instead of drawing a straight segment through them (see
  // src/lib/seriesGaps.ts and the 2026-08-11-pipeline-outage changelog event).
  // Kept separate from chartData so the domain, delta, and tick calculations
  // below keep operating on real observations only and never see a null.
  const holdersBreaks = useMemo(
    () => getSeriesBreaks(changelog, ["retail.count", "holderCount"], chartData[0]?.timestamp, chartData[chartData.length - 1]?.timestamp),
    [changelog, chartData],
  );
  const holdersLineData = useMemo(
    () =>
      insertBreakSpacers(
        insertGapBreaks(chartData, ["holders", "cumulativeHolders"]) as Record<string, unknown>[],
        holdersBreaks.map((b) => b.t),
        "timestamp",
        ["holders", "cumulativeHolders"],
      ) as typeof chartData,
    [chartData, holdersBreaks],
  );

  // The printed wallets change can start after the chart's first point: mark that day.
  const holdersSince =
    compared.retailWallets.withheld.length === 0 && walletsBase?.holderCount != null
      ? measuredFromDay(walletsBase.sinceMs, chartData, "holders", "timestamp")
      : null;

  const holdersZoom = useChartZoom(holdersLineData, (p) => p.timestamp);
  // Segments the domain rule excludes are not drawn (see maskExcludedSegments).
  const holdersRows = useMemo(
    () => withMeasuredBefore(maskExcludedSegments(holdersZoom.rows, ["holders"], holdersBreaks.map((b) => b.t), "timestamp"), "holders", holdersSince, "timestamp"),
    [holdersZoom.rows, holdersBreaks, holdersSince],
  );
  // Text alternative: the full observed series, not the zoom window.
  const holdersTableRows = useMemo(() => chartData.map((p) => ({ date: p.timestamp, wallets: p.holders })), [chartData]);
  // Rows the zoom window shows; domains are computed from these so Y rescales.
  const holdersInView = useMemo(() => sliceWindow(chartData, (p) => p.timestamp, holdersZoom.window), [chartData, holdersZoom.window]);

  const stakingChartData = useMemo(() => {
    const series = data?.stakingSeries ?? [];
    const num = (v: number | null | undefined) => (v != null && Number.isFinite(v) ? v : null);
    return series
      .map((point) => {
        const timestamp = Date.parse(point.timestamp);
        if (!Number.isFinite(timestamp)) return null;
        // Number(null) is 0. A program-only row has no legacy figure; turning
        // that into 0 would pin the axis at zero and hide the staked total.
        const staking = num(point.staking);
        // Before the v3 module's deploy it held nothing. Without a deploy date
        // the channel is not cut off (a program-only token records on it).
        const stakingV3 = v3ChannelValue(v3DeployMs, timestamp, num(point.stakingV3));
        const stakingTotal = num(point.stakingTotal);
        if (staking == null && stakingV3 == null && stakingTotal == null) return null;
        return { timestamp, staking, stakingV3, stakingTotal };
      })
      .filter(
        (entry): entry is { timestamp: number; staking: number | null; stakingV3: number | null; stakingTotal: number | null } => !!entry,
      )
      .sort((a, b) => a.timestamp - b.timestamp);
  }, [data?.stakingSeries, v3DeployMs]);

  const stakingStats = useMemo(() => {
    const none = { latest: null, change: null, changePct: null, gap: [] as ReturnType<typeof v3StakingGapEvents> };
    if (stakingChartData.length === 0) return none;
    const last = stakingChartData[stakingChartData.length - 1];
    // Split only when both channels were measured. A program-only series
    // (Solana staking on stakingV3Balance, no legacy contract) is one total.
    const hasV3 = (last.staking ?? 0) > 0 && (last.stakingV3 ?? 0) > 0;
    const latest = last.stakingTotal ?? last.staking;
    // Same period baseline as the hero's Staked TEL tile — see
    // the Wallets `stats` comment above for why this matters. With v3 in the
    // total, a baseline inside the unmeasured v3 window has no honest delta.
    if (hasV3 && historicalDelta?.referenceDate) {
      const gap = v3StakingGapEvents(historicalDelta.referenceDate, historicalDelta.stakingV3Balance, v3DeployDate ?? undefined, ticker);
      if (gap.length) return { ...none, latest, gap };
    }
    const baseline = last.stakingTotal != null
      ? historicalDelta?.stakingTotal ?? null
      : historicalDelta?.stakingBalance ?? null;
    if (baseline !== null && latest != null) {
      const change = latest - baseline;
      const changePct = baseline > 0 ? (change / baseline) * 100 : null;
      return { latest, change, changePct, gap: none.gap };
    }
    const first = stakingChartData[0].stakingTotal ?? stakingChartData[0].staking;
    if (first == null || latest == null) return { ...none, latest, gap: hasV3 ? v3StakingGapEvents(stakingChartData[0].timestamp, null, v3DeployDate ?? undefined, ticker) : none.gap };
    const change = latest - first;
    const changePct = first > 0 ? (change / first) * 100 : null;
    return { latest, change, changePct, gap: none.gap };
  }, [stakingChartData, historicalDelta, ticker, v3DeployDate]);

  const showStakingSplit = stakingChartData.some((p) => (p.staking ?? 0) > 0 && (p.stakingV3 ?? 0) > 0);
  const showV3Marker = showStakingSplit && v3DeployMs != null && stakingChartData[0] != null && stakingChartData[0].timestamp <= v3DeployMs && stakingChartData.some((p) => p.stakingV3 != null);
  const stakingMarkers = useMemo(
    () => (showV3Marker && v3DeployMs != null ? groupMarkers([{ t: v3DeployMs, text: stakingWording(project).marker, tone: "accent" as const }], 0) : []),
    [showV3Marker, v3DeployMs, project],
  );
  const stakingNotes = useMemo(() => markerNotesByRow(stakingChartData.map((p) => p.timestamp), stakingMarkers), [stakingChartData, stakingMarkers]);

  const stakingZoom = useChartZoom(stakingChartData, (p) => p.timestamp);
  const stakingToggle = useSeriesToggle(STAKING_SERIES_KEYS);
  const stakingInView = useMemo(() => sliceWindow(stakingChartData, (p) => p.timestamp, stakingZoom.window), [stakingChartData, stakingZoom.window]);
  // Fitted to the rows in the zoom window and the lines switched on.
  const stakingYAuto = useMemo(
    () => computeYAxisFromRows(stakingInView, STAKING_SERIES_KEYS.filter((k) => stakingToggle.isVisible(k)), { kind: "line", allowNegative: false }),
    [stakingInView, stakingToggle],
  );
  const stakingY = stakingZoom.yScale("left", stakingYAuto);
  const stakingFmt = useMemo(() => distinctTickFormatter(stakingY.ticks, (v, d) => compactAmount(v, ticker, Math.max(2, d))), [stakingY, ticker]);

  // The exchange line draws the feed's total; the change above may count fewer exchanges.
  const exchangeChange = exchangeBalanceChange(exchangeHistory, period, exchangeView?.total, changelog);
  const exchangeRelabel = exchangeChange == null ? [] : getEventsAffecting(changelog, "cexBalance", exchangeChange.startDayMs, exchangeChange.endDayMs);
  const exchangeChangeShown = exchangeChange != null && exchangeRelabel.length === 0;

  // The rows the two stated changes start from: each line must contain its own.
  // Primitives, so the chart data keeps its identity (and zoom) across renders.
  const retailStartValue = compared.retailHeld.withheld.length === 0 ? (heldBase?.totalBalance ?? null) : null;
  const retailStartMs = retailStartValue != null && heldBase?.referenceDate ? dayMsOf(heldBase.referenceDate) : null;
  const exchangeStartMs = exchangeChangeShown ? exchangeChange.startDayMs : null;
  const exchangeStartValue = exchangeChangeShown ? exchangeChange.start.total : null;

  const balanceChartData = useMemo(() => {
    const series = withExchangeHistory(data?.balanceSeries ?? [], exchangeHistory, exchangeView?.fullyMovedExchanges);
    const rows = series
      .map((point) => {
        const timestamp = Date.parse(point.timestamp);
        if (!Number.isFinite(timestamp)) return null;
        // Deliberately NOT Number(v): Number(null) is 0, which passes
        // Number.isFinite and would turn "unmeasured on this date" into
        // "was zero" — the exact cliff the null is there to prevent.
        const num = (v: number | null | undefined) => (v !== null && v !== undefined && Number.isFinite(v) ? v : null);
        return { timestamp, retail: point.retail as number | null, cex: num(point.cex), dex: num(point.dex) };
      })
      .filter((entry): entry is { timestamp: number; retail: number | null; cex: number | null; dex: number | null } => !!entry)
      .sort((a, b) => a.timestamp - b.timestamp);
    const start = (ms: number | null, value: number | null) => (ms != null && value != null ? { ms, value } : null);
    return withStartRow(
      withStartRow(rows, "retail", start(retailStartMs, retailStartValue), "timestamp"),
      "cex",
      start(exchangeStartMs, exchangeStartValue),
      "timestamp",
    );
  }, [data?.balanceSeries, exchangeHistory, exchangeView, retailStartMs, retailStartValue, exchangeStartMs, exchangeStartValue]);

  // Toggleable series — all default-on. Total is derived client-side from
  // the other three (see useHolderGrowth.ts), never stored, so it can't
  // drift from its components.
  const [visibleBalanceSeries, setVisibleBalanceSeries] = useState<Record<BalanceSeriesKey, boolean>>({
    retail: true,
    cex: true,
    dex: true,
  });
  const toggleBalanceSeries = (key: BalanceSeriesKey) =>
    setVisibleBalanceSeries((prev) => {
      const keys = Object.keys(prev) as BalanceSeriesKey[];
      // The last visible series cannot be switched off.
      const hidden = toggleHidden(new Set(keys.filter((k) => !prev[k])), key, keys);
      return Object.fromEntries(keys.map((k) => [k, !hidden.has(k)])) as Record<BalanceSeriesKey, boolean>;
    });

  // DEX and CEX history is sparse until the respective backfills have run
  // (see tasks/todo.md) — a single snapshot can't show a trend.
  const hasDexLiquidityHistory = balanceChartData.filter((p) => p.dex !== null).length >= 2;
  const hasCexHistory = balanceChartData.filter((p) => p.cex !== null).length >= 2;

  // A series being toggled ON is not the same as it being DRAWN: a sparse series
  // is suppressed regardless of its chip. Both the Y domain and the <Line> list
  // must key off THIS, not off visibleBalanceSeries — computing "is it showing?"
  // in two places is what let a hidden single DEX point (0.93B, the only one
  // populated) drag the axis floor from 17.4B down to 0 and squash all three
  // real lines into the top fifth of the plot.
  const renderedBalanceSeries = useMemo(
    (): Record<BalanceSeriesKey, boolean> => ({
      retail: visibleBalanceSeries.retail,
      cex: visibleBalanceSeries.cex && hasCexHistory,
      dex: visibleBalanceSeries.dex && hasDexLiquidityHistory,
    }),
    [visibleBalanceSeries, hasCexHistory, hasDexLiquidityHistory],
  );

  // Three charts that used to stack vertically inside this one card, which on
  // a phone meant scrolling past two of them to reach the third. One at a
  // time behind a selector instead — and because inactive TabsContent
  // unmounts, the hidden charts leave the DOM entirely rather than merely
  // being scrolled past.
  const GROWTH_PANELS = [
    { id: "wallets", label: "Wallets" },
    { id: "balance", label: "Balance" },
    ...(hasNoStaking(project) ? [] : [{ id: "staked", label: "Staked" }]),
  ];
  const [selectedGrowthPanel, setGrowthPanel] = useState("wallets");
  // A panel the open project lacks (Staked after switching to a token without staking) falls back to Wallets.
  const growthPanel = GROWTH_PANELS.some((p) => p.id === selectedGrowthPanel) ? selectedGrowthPanel : "wallets";

  const [balanceMode, setBalanceMode] = useState<BalanceMode>("balance");
  // Balance mode only. Retail (~67.7B) beside DEX (~0.94B) is a 70x spread that
  // a linear axis flattens; a log axis fixes that but cannot render the signed
  // deltas Change mode plots, so the control is hidden there rather than
  // silently producing a wrong picture.
  const [logScale, setLogScale] = useState(false);

  // Each series' change has its own measured-from day.
  const balanceSince =
    retailStartValue != null ? measuredFromDay(heldBase?.sinceMs, balanceChartData, "retail", "timestamp") : null;
  const exchangeSince = exchangeChangeShown
    ? measuredFromDay(exchangeChange.sinceMs, balanceChartData, "cex", "timestamp")
    : null;

  // In "change" mode each series is rebased to its value on the row its stated
  // change starts from (else its first in-range value), so that point is 0, the
  // line ends on the stated change, and the axis spans actual movement (~±3B)
  // rather than absolute levels (17-93B). That's ~25x more resolution, and it's
  // what makes Retail/CEX/Total comparable despite differing ~4x in size.
  // Rebasing lives here rather than in useHolderGrowth because the baseline depends on the
  // selected range, which that hook has already filtered by this point.
  const balanceDisplayData = useMemo(() => {
    if (balanceMode === "balance") return balanceChartData;
    // Each series gets its OWN baseline. CEX and DEX can start later than Retail
    // (sparse backfills), and rebasing them to a date they don't cover would
    // offset the whole line.
    const baseRetail = baseValueFrom(balanceChartData, "retail", retailStartMs, "timestamp");
    const baseCex = baseValueFrom(balanceChartData, "cex", exchangeStartMs, "timestamp");
    const baseDex = baseValueFrom(balanceChartData, "dex", null, "timestamp");
    return balanceChartData.map((p) => ({
      timestamp: p.timestamp,
      // Null must survive rebasing: in JS `null - 5` is -5, not NaN, so a bare
      // subtraction would turn an unmeasured point into a real-looking -85B.
      retail: p.retail === null || baseRetail === null ? null : p.retail - baseRetail,
      cex: p.cex !== null && baseCex !== null ? p.cex - baseCex : null,
      dex: p.dex !== null && baseDex !== null ? p.dex - baseDex : null,
    }));
  }, [balanceChartData, balanceMode, retailStartMs, exchangeStartMs]);

  const exchangeLineFrom = renderedBalanceSeries.cex ? balanceChartData.find((p) => p.cex !== null)?.timestamp : undefined;

  const lineNote = renderedBalanceSeries.cex && exchangeChangeShown ? exchangeLineNote(exchangeChange, "the exchange change above") : null;

  const balanceMeasured = (
    [
      ["retail", balanceSince],
      ["cex", exchangeSince],
    ] as const
  ).flatMap(([key, fromMs]) => (fromMs != null && renderedBalanceSeries[key] ? [{ key, fromMs }] : []));
  const balanceMeasuredNote = balanceMeasured.map((m) => `. ${measuredFromSentence(m.fromMs, balanceChartConfig[m.key].label)}`).join("");

  const balanceZoom = useChartZoom(balanceDisplayData, (p) => p.timestamp);
  const balanceRows = useMemo(
    () => withMeasuredBefore(withMeasuredBefore(balanceZoom.rows, "retail", balanceSince, "timestamp"), "cex", exchangeSince, "timestamp"),
    [balanceZoom.rows, balanceSince, exchangeSince],
  );
  const balanceInView = useMemo(() => sliceWindow(balanceDisplayData, (p) => p.timestamp, balanceZoom.window), [balanceDisplayData, balanceZoom.window]);

  const holdersChangelogEvents = useMemo(() => {
    if (chartData.length === 0) return [];
    return getEventsAffecting(changelog, "retail.count", chartData[0].timestamp, chartData[chartData.length - 1].timestamp);
  }, [changelog, chartData]);

  // Methodology breaks and reclassifications: one marker per collapsed group on the
  // line, their wording listed in the tooltip (see ChartMarkers).
  const holdersMarkers = useMemo(
    () =>
      groupMarkers(
        [
          ...holdersBreaks.map((b) => ({ t: b.t, text: b.description, tone: "warning" as const, tooltip: breakTooltip(b) })),
          ...reclassMarkers(holdersChangelogEvents.filter((e) => !e.breaksSeries)),
        ],
        markerCollapseGap(holdersZoom.rows.map((p) => p.timestamp)),
      ),
    [holdersBreaks, holdersChangelogEvents, holdersZoom.rows],
  );
  const holdersNotes = useMemo(() => markerNotesByRow(holdersZoom.rows.map((p) => p.timestamp), holdersMarkers), [holdersZoom.rows, holdersMarkers]);

  const balanceChangelogEvents = useMemo(() => {
    if (balanceChartData.length === 0) return [];
    return getEventsAffecting(changelog, "totalHeld", balanceChartData[0].timestamp, balanceChartData[balanceChartData.length - 1].timestamp);
  }, [changelog, balanceChartData]);
  const balanceMarkers = useMemo(
    () => groupMarkers(reclassMarkers(balanceChangelogEvents), markerCollapseGap(balanceZoom.rows.map((p) => p.timestamp))),
    [balanceChangelogEvents, balanceZoom.rows],
  );
  const balanceNotes = useMemo(() => markerNotesByRow(balanceZoom.rows.map((p) => p.timestamp), balanceMarkers), [balanceZoom.rows, balanceMarkers]);

  const stats = useMemo(() => {
    if (chartData.length === 0) {
      return {
        latest: null,
        change: null,
        changePct: null,
      };
    }

    // The header's current figure, so the change matches it too.
    const latest = pageMetrics?.holderCount ?? chartData[chartData.length - 1]?.holders ?? null;
    if (latest === null) {
      return { latest, change: null, changePct: null };
    }

    // Baseline sourced from useHeadlineTiles — the row the hero tile
    // uses — not chartData[0], so the two never
    // disagree due to picking different baseline dates around an archive
    // gap. The delta itself reads NET holderCount change — same metric the
    // hero tile and TierFlowDiagram's "Retail Wallets, net change" panel
    // show off the same baseline, so all three agree. (cumulativeHolders —
    // gross new-ever-retail wallets, ignoring churn — is surfaced separately
    // as a tooltip below, not as this primary badge; see HolderKpiHero.tsx
    // for why showing it here instead was tried and reverted.)
    if (walletsBase?.holderCount !== null && walletsBase?.holderCount !== undefined) {
      const change = latest - walletsBase.holderCount;
      const changePct = walletsBase.holderCount > 0 ? (change / walletsBase.holderCount) * 100 : null;
      return { latest, change, changePct };
    }

    // No baseline, no change: the same rule as the headline tiles.
    return { latest, change: null, changePct: null };
  }, [chartData, walletsBase, pageMetrics]);

  // Withheld and measured exactly as in the header.
  const holdersRelabel = compared.retailWallets.withheld;
  const holdersSpan = walletsBase?.referenceDate ? walletsBase : null;

  // Secondary, clearly-labeled context only — see HolderKpiHero.tsx's
  // identical comment for why this isn't the primary badge.
  const cumulativeHoldersTooltip = useMemo(() => {
    if (selectedView !== "combined") return null;
    const latestCumulative = walletsBase?.latestCumulativeHolders ?? null;
    const baselineCumulative = walletsBase?.cumulativeHolders ?? null;
    if (latestCumulative === null || baselineCumulative === null || !walletsBase?.referenceDate) return null;
    const delta = latestCumulative - baselineCumulative;
    return `${delta >= 0 ? "+" : ""}${formatInteger(delta)} wallets have newly appeared since ${walletsBase.referenceDate}, before accounting for wallets that left or were reclassified (e.g. later identified as an exchange). The net change above reflects the current total's actual movement.`;
  }, [walletsBase, selectedView]);

  const balanceStats = useMemo(() => {
    // Retail, not a blended total — this header sits above a chart that no
    // longer draws one. It also can't use totalHeld as its baseline: that
    // field is retail + CEX. The header's current figure and baseline row.
    const measured = balanceChartData.filter((p): p is typeof p & { retail: number } => p.retail !== null);
    if (measured.length === 0) return { latest: null, change: null, changePct: null };
    const latest = pageMetrics?.totalBalance ?? measured[measured.length - 1].retail;
    // strictNullChecks is off here, and in JS `5 - null` is 5.
    const first = heldBase?.totalBalance ?? null;
    if (first === null) return { latest, change: null, changePct: null };
    const change = latest - first;
    const changePct = first > 0 ? (change / first) * 100 : null;
    return { latest, change, changePct };
  }, [balanceChartData, heldBase, pageMetrics]);

  // renderedBalanceSeries, NOT visibleBalanceSeries — a series toggled on but
  // suppressed for sparseness draws no line, so it must not set a bound either.
  // See src/lib/chartDomain.ts (and its regression test) for the bug this fixes.
  const balanceLog = balanceMode === "balance" && logScale;
  const balanceYAuto = useMemo(
    () => computeYAxisFromRows(balanceInView, activeKeys(renderedBalanceSeries), { kind: "line", allowNegative: balanceMode === "change" }),
    [balanceInView, renderedBalanceSeries, balanceMode],
  );
  const balanceY = balanceZoom.yScale("left", balanceYAuto);
  // A log axis can't be zero-based or use linear ticks: it keeps its own padded bounds.
  const balanceYDomain = useMemo(
    () => (balanceLog ? computeSeriesDomain(balanceInView, activeKeys(renderedBalanceSeries), { log: true }) : balanceY.domain),
    [balanceLog, balanceInView, renderedBalanceSeries, balanceY],
  );
  const balanceFmt = useMemo(
    () => distinctTickFormatter(balanceY.ticks, (v, d) => (balanceMode === "change" ? signedAmount(v, ticker, d) : compactAmount(v, ticker, d))),
    [balanceY, balanceMode, ticker],
  );

  const holdersYAuto = useMemo(() => {
    // A declared methodology break must not decide the axis (see seriesBreaks.ts).
    if (holdersBreaks.length > 0) {
      const [lo, hi] = computeBreakAwareDomain(holdersInView, ["holders"], holdersBreaks.map((b) => b.t), "timestamp");
      if (typeof lo === "number" && typeof hi === "number") return computeYAxis([lo, hi], { kind: "line", allowNegative: false, integer: true });
    }
    return computeYAxisFromRows(holdersInView, ["holders"], { kind: "line", allowNegative: false, integer: true });
  }, [holdersInView, holdersBreaks]);
  const holdersY = holdersZoom.yScale("left", holdersYAuto);

  // Compute explicit tick timestamps so Recharts renders exactly what we want.
  // 7D → daily; 30D → weekly (every 7 days); 90D → biweekly; YTD/1Y → 1st of each month.
  const xTicks = useMemo(() => {
    if (chartData.length === 0) return [];
    const last = chartData[chartData.length - 1].timestamp;
    const first = chartData[0].timestamp;

    // All tick math in UTC: the feed's rows sit on UTC midnights, and the
    // axis formatters render in UTC, so a local-midnight tick would land a
    // few hours off its row (and read as the previous day west of UTC).
    if (period.days <= 7) {
      // One tick per day
      const ticks: number[] = [];
      for (let t = first; t <= last + 86400000; t += 86400000) {
        const d = new Date(t);
        ticks.push(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
      }
      return [...new Set(ticks)];
    }

    if (period.days <= 30) {
      // Weekly ticks — Sundays
      const ticks: number[] = [];
      const d = new Date(first);
      d.setUTCDate(d.getUTCDate() - d.getUTCDay()); // roll back to Sunday
      d.setUTCHours(0, 0, 0, 0);
      while (d.getTime() <= last + 86400000) {
        if (d.getTime() >= first) ticks.push(d.getTime());
        d.setUTCDate(d.getUTCDate() + 7);
      }
      return ticks.length ? ticks : [first, last];
    }

    if (period.days <= 90) {
      // Biweekly ticks — every 14 days from start
      const ticks: number[] = [];
      const d = new Date(first);
      d.setUTCHours(0, 0, 0, 0);
      while (d.getTime() <= last + 86400000) {
        ticks.push(d.getTime());
        d.setUTCDate(d.getUTCDate() + 14);
      }
      return ticks;
    }

    // YTD / 1Y — 1st of each month
    const ticks: number[] = [];
    const d = new Date(first);
    d.setUTCDate(1);
    d.setUTCHours(0, 0, 0, 0);
    while (d.getTime() <= last + 86400000) {
      ticks.push(d.getTime());
      d.setUTCMonth(d.getUTCMonth() + 1);
    }
    return ticks;
  }, [chartData, period.days]);

  const tickFormatter = useMemo(() => {
    if (period.days <= 7) return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
    if (period.days <= 90) return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
    return new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric", timeZone: "UTC" });
  }, [period.days]);

  const tooltipFormatter = useMemo(() => {
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
  }, []);

  const formatDateValue = (value: unknown, formatter: Intl.DateTimeFormat) => {
    if (typeof value === "number" && Number.isFinite(value)) {
      return formatter.format(new Date(value));
    }
    if (typeof value === "string") {
      const parsed = Date.parse(value);
      if (Number.isFinite(parsed)) {
        return formatter.format(new Date(parsed));
      }
    }
    return "";
  };

  // Where the balance and staked changes depart from the period.
  const balanceSpan = heldBase?.referenceDate ? heldBase : null;
  const balanceRelabel = compared.retailHeld.withheld;
  const stakingSpan = periodChange(stakingChartData, period, (p) => p.timestamp);
  const stakingSince =
    stakingStats.change != null ? measuredFromDay(stakingSpan?.sinceMs, stakingChartData, "stakingTotal", "timestamp") : null;
  const stakingRows = withMeasuredBefore(stakingZoom.rows, "stakingTotal", stakingSince, "timestamp");
  const lastOf = (rows: ReadonlyArray<{ timestamp: number }>) => rows[rows.length - 1]?.timestamp;
  const measuredNote = (fromMs: number | null) => (fromMs == null ? "" : `. ${measuredFromSentence(fromMs)}`);
  // Colored by the metric's polarity, with the data attributes every change carries.
  const changeProps = (metric: MetricId, value: number, departs: DataSpan | null) => {
    const tone = toneFor(metric, value);
    const span = stockSpan(period, departs ?? undefined);
    return {
      "data-metric": metric,
      "data-value": String(value),
      "data-tone": tone,
      "data-from": span?.from,
      "data-to": span?.to,
      className: `inline-flex items-center gap-1 ${TONE_CLASS[tone]}`,
    };
  };

  const ChangeIcon = stats.change !== null && stats.change >= 0 ? TrendingUp : TrendingDown;

  return (
    <div>
      <div>
        <div>
          <div className="flex items-center gap-2 text-base sm:text-lg font-bold tracking-tight flex-wrap">
            <span className="p-1.5 rounded-xl bg-primary/10 border border-primary/20 shrink-0">
              <TrendingUp className="h-4 w-4 text-primary" />
            </span>
            Holder Growth
                      </div>
        </div>
        <div>
          <div className="space-y-4 pt-4">
            <SubPanelTabs panels={GROWTH_PANELS} value={growthPanel} onValueChange={setGrowthPanel} variant="filter">
            <TabsContent value="wallets" className="mt-4 space-y-4 focus-visible:outline-none">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <Badge variant="outline">{config.label}</Badge>
                {stats.latest !== null && (
                  <span>Wallets: {formatInteger(stats.latest)}</span>
                )}
                {stats.change !== null && stats.changePct !== null && (
                  holdersRelabel.length > 0 ? (
                    <WithheldChange events={holdersRelabel} />
                  ) : (
                    <span {...changeProps("retailWallets", stats.change, holdersSpan)}>
                      <ChangeIcon className="h-4 w-4" />
                      {stats.change >= 0 ? "+" : ""}
                      {formatInteger(stats.change)} ({stats.changePct.toFixed(2)}%)
                      {cumulativeHoldersTooltip && <InfoTooltip text={cumulativeHoldersTooltip} />}
                    </span>
                  )
                )}
                {stats.changePct !== null && holdersRelabel.length === 0 && <PeriodNote period={period} span={holdersSpan} />}
                {holdersChangelogEvents.length > 0 && (
                  <InfoTooltip
                    label="Classification changed in this range"
                    text={`Classification changed in this range. The dashed marker(s) on this chart mark a reclassification, not real holder movement:\n\n${holdersChangelogEvents.map((e) => `${e.date}: ${e.summary}`).join("\n\n")}`}
                  />
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-border/50 bg-muted/10 p-4">
              {isLoading && (
                <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading holder growth...
                </div>
              )}

              {/* The page header already states freshness. This note appears only
                  when this chart's feed trails the page's snapshot, so the reader
                  knows the line is older than the rest of the page. */}
              {!isLoading && !error && chartLagsPage(data?.updatedAt, pageSnapshot?.generatedAt) && (
                <Callout icon={Clock} className="mb-3 py-1 text-xs">
                  {(() => {
                    const rel = formatRelativeAge(data?.updatedAt);
                    const date = formatShortDate(data?.updatedAt);
                    return date ? `Last updated ${date}${rel ? ` (${rel})` : ""}` : "Data feed delayed";
                  })()}
                </Callout>
              )}

              {!isLoading && error && (
                <Alert variant="destructive" className="border-dashed">
                  <AlertTitle>Unable to load holder growth</AlertTitle>
                  <AlertDescription>{error instanceof Error ? error.message : "Unexpected error"}</AlertDescription>
                </Alert>
              )}

              {!isLoading && !error && chartData.length === 0 && (
                <div className="flex items-center justify-center py-10 text-sm text-muted-foreground">
                  No holder history available for this range.
                </div>
              )}

              {!isLoading && !error && chartData.length > 0 && (<>
                <ZoomFrame zoom={holdersZoom} className="h-56 w-full sm:h-64" yAxes={{ left: holdersYAuto.domain }} notes={<><HistoryStartNote firstTimestamp={chartData[0]?.timestamp} period={period} /><AxisBaselineNote baseline={holdersY.baseline} format={(n) => formatInteger(Math.round(n))} /></>}>
                <div className="h-full w-full" role="group" aria-label={holdersSince == null ? holdersAriaSummary : `${holdersAriaSummary} ${measuredFromSentence(holdersSince)}`} data-testid="holder-growth-chart" data-measured-from={isoDay(holdersSince)}>
                  <ChartContainer config={chartConfig} className="h-full w-full aspect-auto">
                    <LineChart data={holdersRows} accessibilityLayer>
                      <CartesianGrid vertical={false} />
                      <XAxis
                        dataKey="timestamp"
                        type="number"
                        domain={["dataMin", "dataMax"]}
                        scale="time"
                        ticks={holdersZoom.zoomed ? undefined : xTicks}
                        tickFormatter={(value) => formatDateValue(value, tickFormatter)}
                        tickMargin={8}
                      />
                      <YAxis
                        // Whole numbers only: the domain's "nice" ticks are fractional
                        // (97,235.75) and, at the default 60px axis width, the
                        // leading digits were clipped off ("0,053.25").
                        tickFormatter={(value) => formatInteger(Math.round(value))}
                        domain={holdersY.domain}
                        ticks={holdersY.ticks}
                        allowDataOverflow={holdersBreaks.length > 0 || holdersZoom.yRanges.left != null}
                        tickMargin={8}
                        width={64}
                      />
                      <ChartTooltip
                        position={{ y: 0 }}
                        content={
                          <DrawnTooltip notes={holdersNotes} base={
                            <ChartTooltipContent
                              className="min-w-0 px-2 py-1 text-xs"
                            labelFormatter={(value) => formatDateValue(value, tooltipFormatter)}
                            />
                          } />
                          }
                      />
                      <Line
                        dataKey="holders"
                        type="monotone"
                        stroke="var(--color-holders)"
                        strokeWidth={2}
                        dot={false}
                      />
                      {holdersSince != null && (
                        <Line dataKey={beforeKeyOf("holders")} type="monotone" stroke="hsl(var(--muted-foreground))" strokeWidth={2.5} dot={false} activeDot={false} isAnimationActive={false} />
                      )}
                      {holdersSince != null && measuredFromLine(holdersSince, lastOf(chartData))}
                      {markerLines(holdersMarkers, "holders")}
                    </LineChart>
                  </ChartContainer>
                </div>
                </ZoomFrame>
                {chartData.length < SPARSE_HISTORY_POINTS && (
                  <p className="mt-2 text-xs text-muted-foreground" data-testid="history-building">
                    History is still building: {chartData.length} snapshot{chartData.length === 1 ? "" : "s"} in this range.
                  </p>
                )}
                <ChartDataTable
                  caption={`Retail wallets by date, ${config.label}${measuredNote(holdersSince)}`}
                  title={`Retail wallets by date, ${config.label}`}
                  columns={[
                    { key: "date", label: "Date", format: (v) => formatDateValue(v, tooltipFormatter) },
                    { key: "wallets", label: "Wallets", align: "right", format: (v) => (typeof v === "number" ? formatInteger(v) : "") },
                  ]}
                  rows={holdersTableRows}
                  className="mt-2"
                />
              </>)}
            </div>

            </TabsContent>

            {/* Balance by holder type over time. The pt-4/border-t that used to
                separate these stacked sections is gone with the stack — the
                selector above now marks the boundary. */}
            <TabsContent value="balance" className="mt-4 space-y-4 focus-visible:outline-none">
            <div>
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between mb-3">
                <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">{ticker} Balance by Holder Type</span>
                  {selectedView !== "combined" ? (
                    <span className="text-xs text-muted-foreground">(combined view only)</span>
                  ) : (
                    <>
                      {balanceStats.latest !== null && (
                        <span>Retail {formatCompactAmount(balanceStats.latest)}</span>
                      )}
                      {balanceStats.change !== null && balanceStats.changePct !== null && (
                        balanceRelabel.length > 0 ? (
                          <WithheldChange events={balanceRelabel} />
                        ) : (
                          <span {...changeProps("retailHeld", balanceStats.change, balanceSpan)}>
                            {balanceStats.change >= 0 ? <TrendingUp className="h-4 w-4" /> : <TrendingDown className="h-4 w-4" />}
                            {formatSignedAmount(balanceStats.change)}
                          </span>
                        )
                      )}
                      {balanceStats.changePct !== null && balanceRelabel.length === 0 && <PeriodNote period={period} span={balanceSpan} />}
                      {exchangeChange != null && (
                        <span className="inline-flex flex-wrap items-center gap-2">
                          <span>Exchanges</span>
                          {exchangeRelabel.length > 0 ? (
                            <WithheldChange events={exchangeRelabel} />
                          ) : (
                            <>
                              <span {...changeProps("exchangeBalance", exchangeChange.change, exchangeChange)}>
                                {formatSignedAmount(exchangeChange.change)}
                              </span>
                              <PeriodNote period={period} span={exchangeChange} />
                            </>
                          )}
                        </span>
                      )}
                      {balanceChangelogEvents.length > 0 && (
                        <InfoTooltip
                          label="Classification changed in this range"
                          text={`Classification changed in this range. The dashed marker(s) on this chart mark a reclassification, not real balance movement:\n\n${balanceChangelogEvents.map((e) => `${e.date}: ${e.summary}`).join("\n\n")}`}
                        />
                      )}
                    </>
                  )}
                </div>
              </div>

              {selectedView === "combined" && balanceChartData.length > 0 && (
                <div className="flex items-center gap-2 mb-3 overflow-x-auto sm:flex-wrap sm:overflow-visible [-webkit-overflow-scrolling:touch] max-sm:[mask-image:linear-gradient(to_right,#000_calc(100%-28px),transparent)]">
                  {/* Balance = absolute levels; Change = each series rebased to 0 at
                      the start of the range, which is what makes accumulation vs
                      selling legible when the series differ ~4x in size.
                      Below sm this row scrolls instead of wrapping to 3 lines —
                      same overflow-x-auto/flex-nowrap pattern as SubPanelTabs — since
                      five controls don't fit one mobile-width line and wrapping cost
                      ~230px of vertical chrome before any chart pixel. */}
                  <div className="inline-flex shrink-0 rounded-full border border-border/60 bg-card/80 p-0.5 mr-1">
                    {([["balance", "Balance"], ["change", "Change"]] as const).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setBalanceMode(key)}
                        className={`min-h-[44px] shrink-0 text-xs font-semibold rounded-full px-3 py-1 transition-colors whitespace-nowrap ${
                          balanceMode === key
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-primary"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {balanceMode === "balance" && (
                    <button
                      type="button"
                      onClick={() => setLogScale((prev) => !prev)}
                      aria-pressed={logScale}
                      className={`min-h-[44px] shrink-0 whitespace-nowrap rounded-full border px-3 text-xs font-semibold transition-colors mr-1 ${
                        logScale
                          ? "border-transparent bg-primary text-primary-foreground"
                          : "border-border/60 text-muted-foreground hover:text-primary"
                      }`}
                    >
                      Log scale
                    </button>
                  )}
                  {(Object.keys(balanceChartConfig) as BalanceSeriesKey[]).map((key) => {
                    const active = visibleBalanceSeries[key];
                    const disabled =
                      (key === "dex" && !hasDexLiquidityHistory) || (key === "cex" && !hasCexHistory);
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={disabled}
                        onClick={() => toggleBalanceSeries(key)}
                        className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                          disabled
                            ? "opacity-40 cursor-not-allowed border-border/40 text-muted-foreground"
                            : active
                              ? "bg-card text-foreground border-2"
                              : "border-border/60 text-muted-foreground hover:text-foreground"
                        }`}
                        aria-pressed={active}
                        style={active && !disabled ? { borderColor: balanceChartConfig[key].color } : undefined}
                        title={disabled ? "Not enough history yet" : undefined}
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: balanceChartConfig[key].color }}
                        />
                        {balanceChartConfig[key].label}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="rounded-2xl border border-border/50 bg-muted/10 p-4">
                {selectedView !== "combined" ? (
                  <div className="flex items-center justify-center py-10 text-sm text-muted-foreground">
                    Balance history is only available for the combined view.
                  </div>
                ) : isLoading ? (
                  <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading balance history...
                  </div>
                ) : balanceChartData.length === 0 ? (
                  <div className="flex items-center justify-center py-10 text-sm text-muted-foreground">
                    No balance history available for this range.
                  </div>
                ) : (
                  <ZoomFrame zoom={balanceZoom} className="h-56 w-full sm:h-64" yAxes={balanceLog ? undefined : { left: balanceYAuto.domain }} notes={<AxisBaselineNote baseline={balanceLog ? null : balanceY.baseline} format={(n) => (balanceMode === "change" ? formatSignedAmount(n) : formatCompactAmount(n))} />}>
                    <div className="h-full w-full" role="group" aria-label={`Balance by holder type over time${balanceMeasuredNote}${lineNote ? `. ${lineNote}` : ""}`} data-measured-from={balanceMeasured.map((m) => `${m.key}:${isoDay(m.fromMs)}`).join(" ") || undefined} data-exchange-from={isoDay(exchangeLineFrom ?? null)}>
                    <ChartContainer config={balanceChartConfig} className="h-full w-full aspect-auto">
                      <LineChart data={balanceRows} accessibilityLayer>
                        <CartesianGrid vertical={false} />
                        <XAxis
                          dataKey="timestamp"
                          type="number"
                          domain={["dataMin", "dataMax"]}
                          scale="time"
                          ticks={balanceZoom.zoomed ? undefined : xTicks}
                          tickFormatter={(value) => formatDateValue(value, tickFormatter)}
                          tickMargin={8}
                        />
                        <YAxis
                          {...(balanceMode === "balance" && logScale
                            ? { scale: "log" as const, allowDataOverflow: true }
                            : {})}
                          tickFormatter={balanceFmt}
                          domain={balanceYDomain}
                          ticks={balanceLog ? undefined : balanceY.ticks}
                          tickMargin={8}
                          width={56}
                        />
                        <ChartTooltip
                        position={{ y: 0 }}
                          content={
                            <DrawnTooltip notes={balanceNotes} base={
                              <ChartTooltipContent
                                className="min-w-0 px-2 py-1 text-xs"
                              labelFormatter={(value) => formatDateValue(value, tooltipFormatter)}
                              formatter={(value, name) => [
                                balanceMode === "change" ? formatSignedAmount(Number(value)) : formatCompactAmount(Number(value)),
                                balanceChartConfig[name as BalanceSeriesKey]?.label ?? String(name),
                              ]}
                              />
                            } />
                            }
                        />
                        {/* Zero baseline: in Change mode every series starts here, so
                            the line is the read-off point for accumulation vs selling. */}
                        {balanceMode === "change" && <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" />}
                        {renderedBalanceSeries.retail && (
                          <Line
                            dataKey="retail"
                            type="monotone"
                            stroke="var(--color-retail)"
                            strokeWidth={2}
                            dot={false}
                            connectNulls
                          />
                        )}
                        {renderedBalanceSeries.cex && (
                          <Line
                            dataKey="cex"
                            type="monotone"
                            stroke="var(--color-cex)"
                            strokeWidth={2}
                            dot={false}
                            connectNulls
                          />
                        )}
                        {renderedBalanceSeries.dex && (
                          <Line
                            dataKey="dex"
                            type="monotone"
                            stroke="var(--color-dex)"
                            strokeWidth={2}
                            dot={false}
                            connectNulls
                          />
                        )}
                        {balanceMeasured.map(({ key }) => (
                          <Line key={beforeKeyOf(key)} dataKey={beforeKeyOf(key)} type="monotone" stroke="hsl(var(--muted-foreground))" strokeWidth={2.5} dot={false} activeDot={false} isAnimationActive={false} connectNulls />
                        ))}
                        {[...new Set(balanceMeasured.map((m) => m.fromMs))].map((fromMs) => measuredFromLine(fromMs, lastOf(balanceChartData)))}
                        {markerLines(balanceMarkers, "balance")}
                      </LineChart>
                    </ChartContainer>
                    </div>
                  </ZoomFrame>
                )}
              </div>
              {selectedView === "combined" && exchangeHistoryFailed && (exchangeView?.total ?? 0) > 0 && (
                <p className="mt-2 text-xs text-muted-foreground">Couldn&apos;t load exchange balances.</p>
              )}
              {selectedView === "combined" && <SameExchangesNote note={lineNote} className="mt-2" />}
              {selectedView === "combined" && movedNote && (
                <p className="mt-2 text-xs text-muted-foreground" data-testid="moved-note">{movedNote}</p>
              )}
            </div>

            </TabsContent>

            {/* Staking balance over time */}
            <TabsContent value="staked" className="mt-4 space-y-4 focus-visible:outline-none">
            <div>
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between mb-3">
                <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">Staked {ticker}</span>
                  {selectedView !== "combined" ? (
                    <span className="text-xs text-muted-foreground">(combined view only)</span>
                  ) : stakingChartData.length === 0 ? null : (
                    <>
                      {stakingStats.latest !== null && (
                        <span>{formatCompactAmount(stakingStats.latest)}</span>
                      )}
                      {(() => {
                        const last = stakingChartData[stakingChartData.length - 1];
                        return last && showStakingSplit ? (
                          <span className="text-sm tabular-nums" data-testid="staked-split">
                            {stakingSplitText(stakingWording(project), formatCompactAmount(last.staking ?? 0), formatCompactAmount(last.stakingV3 ?? 0))}
                          </span>
                        ) : null;
                      })()}
                      {stakingStats.gap.length > 0 && (
                        <WithheldChange events={stakingStats.gap} />
                      )}
                      {stakingStats.change !== null && stakingStats.changePct !== null && (
                        <span {...changeProps("staked", stakingStats.change, stakingSpan)}>
                          {stakingStats.change >= 0 ? <TrendingUp className="h-4 w-4" /> : <TrendingDown className="h-4 w-4" />}
                          {formatSignedAmount(stakingStats.change)} ({stakingStats.changePct.toFixed(2)}%)
                        </span>
                      )}
                      {stakingStats.changePct !== null && <PeriodNote period={period} span={stakingSpan} />}
                    </>
                  )}
                </div>
              </div>

              <div className="rounded-2xl border border-border/50 bg-muted/10 p-4">
                {selectedView !== "combined" ? (
                  <div className="flex items-center justify-center py-10 text-sm text-muted-foreground">
                    Staking history is only available for the combined view.
                  </div>
                ) : isLoading ? (
                  <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading staking history...
                  </div>
                ) : stakingChartData.length === 0 ? (
                  <div className="flex items-center justify-center py-10 text-sm text-muted-foreground">
                    No staking history for this period.
                  </div>
                ) : (
                  <>
                  {showStakingSplit && (
                    <ChartLegend
                      className="mb-2"
                      hidden={stakingToggle.hidden}
                      onToggle={stakingToggle.toggle}
                      items={STAKING_SERIES_KEYS.map((key) => ({
                        key,
                        label: String(stakingChartConfig[key]?.label ?? key),
                        color: stakingChartConfig[key].color,
                        dashed: key === "staking",
                      }))}
                    />
                  )}
                  <ZoomFrame zoom={stakingZoom} className="h-56 w-full sm:h-64" yAxes={{ left: stakingYAuto.domain }} notes={<AxisBaselineNote baseline={stakingY.baseline} format={(n) => formatCompactAmount(n)} />}>
                    <div className="h-full w-full" role="group" aria-label={`Staked supply over time${measuredNote(stakingSince)}`} data-measured-from={isoDay(stakingSince)}>
                    <ChartContainer config={stakingChartConfig} className="h-full w-full aspect-auto">
                      <LineChart data={stakingRows} accessibilityLayer>
                        <CartesianGrid vertical={false} />
                        <XAxis
                          dataKey="timestamp"
                          type="number"
                          domain={["dataMin", "dataMax"]}
                          scale="time"
                          ticks={stakingZoom.zoomed ? undefined : xTicks}
                          tickFormatter={(value) => formatDateValue(value, tickFormatter)}
                          tickMargin={8}
                        />
                        <YAxis
                          tickFormatter={stakingFmt}
                          domain={stakingY.domain}
                          ticks={stakingY.ticks}
                          tickMargin={8}
                          width={64}
                        />
                        <ChartTooltip
                        position={{ y: 0 }}
                          content={
                            <DrawnTooltip notes={stakingNotes} base={
                              <ChartTooltipContent
                                className="min-w-0 px-2 py-1 text-xs"
                              labelFormatter={(value) => formatDateValue(value, tooltipFormatter)}
                              formatter={(value, name) => [
                                formatCompactAmount(Number(value)),
                                stakingChartConfig[name as keyof typeof stakingChartConfig]?.label ?? "Staked",
                              ]}
                              />
                            } />
                            }
                        />
                        {stakingSince != null && measuredFromLine(stakingSince, lastOf(stakingChartData))}
                        {markerLines(stakingMarkers, "staking")}
                        {stakingToggle.isVisible("stakingTotal") && <Line
                          dataKey="stakingTotal"
                          type="monotone"
                          stroke="var(--color-stakingTotal)"
                          strokeWidth={2}
                          dot={isolatedDot(stakingChartData, "stakingTotal", "hsl(var(--primary))")}
                        />}
                        {showStakingSplit && stakingToggle.isVisible("staking") && (
                          <Line
                            dataKey="staking"
                            type="monotone"
                            stroke="var(--color-staking)"
                            strokeWidth={1.5}
                            strokeDasharray="4 3"
                            dot={false}
                            connectNulls
                          />
                        )}
                        {showStakingSplit && stakingToggle.isVisible("stakingV3") && (
                          <Line
                            dataKey="stakingV3"
                            type="monotone"
                            stroke="var(--color-stakingV3)"
                            strokeWidth={2}
                            dot={isolatedDot(stakingChartData, "stakingV3", "hsl(var(--ha-accent))")}
                          />
                        )}
                        {/* Last, so it covers the total: the part before the measured-from day, muted. */}
                        {stakingSince != null && stakingToggle.isVisible("stakingTotal") && (
                          <Line dataKey={beforeKeyOf("stakingTotal")} type="monotone" stroke="hsl(var(--muted-foreground))" strokeWidth={2.5} dot={false} activeDot={false} isAnimationActive={false} />
                        )}
                      </LineChart>
                    </ChartContainer>
                    </div>
                  </ZoomFrame>
                  </>
                )}
              </div>
            </div>

            </TabsContent>
            </SubPanelTabs>

          </div>
        </div>
      </div>
    </div>
  );
};

export default HolderGrowthWidget;
