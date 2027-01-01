import { useMemo, useState } from "react";
import { useProjectCopy } from "@/hooks/useProjectCopy";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { LineChart, Line, XAxis, YAxis, ReferenceLine } from "recharts";
import { beforeKeyOf, measuredFromSentence, withMeasuredBefore } from "@/components/terminal/MiniCharts";
import { computeYAxisFromRows } from "@/lib/chartAxes";
import "@/lib/rechartsMotion";
import { ChevronDown, ChevronUp } from "lucide-react";
import { ZoomFrame } from "@/components/chart/ZoomFrame";
import { useChartZoom } from "@/hooks/useChartZoom";
import { useExchangeView } from "@/hooks/useExchangeView";
import { buildCexHistoryTiles, MIN_CEX_TILE_BALANCE } from "@/components/buildCexHistoryTiles";
import { ChangeIndicator } from "@/components/ChangeIndicator";
import { PeriodNote, SameExchangesNote } from "@/components/PeriodNote";
import { WithheldCell, WithheldChange } from "@/components/terminal/TerminalPanel";
import { dayMsOf, stockSpan, type PagePeriod } from "@/lib/period";
import { formatFeedDate } from "@/lib/flowWindow";
import { COMPACT_CEX_TILE, formatCompact } from "@/lib/format";
import { useClassificationChangelog, getEventsAffecting } from "@/hooks/useClassificationChangelog";

export { MIN_CEX_TILE_BALANCE } from "@/components/buildCexHistoryTiles";

const formatCompactAmount = (value: number) => formatCompact(value, COMPACT_CEX_TILE);

const tileChartConfig = (ticker: string) => ({
  balance: {
    label: `${ticker} Balance`,
    color: "hsl(var(--primary))",
  },
});

type CexHistoryTilesProps = {
  period: PagePeriod;
};

/**
 * Tiles shown before the reader asks for the rest. buildCexHistoryTiles sorts
 * descending by current balance, so these are always the exchanges that hold
 * the most TEL — the long tail below them is real but rarely what someone came
 * to see, and on a phone the grid is one column, so ~15 tiles was ~2000px of
 * scroll before the footnote.
 */
const DEFAULT_VISIBLE_TILES = 6;

type TileRow = { timestamp: number; balance: number };

/** The tooltip without the muted overlay line, which repeats the balance. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const SparklineTooltip = ({ payload, ...props }: any) => (
  <ChartTooltipContent
    {...props}
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    payload={payload?.filter((p: any) => p.dataKey !== beforeKeyOf("balance"))}
  />
);

type CexSparklineProps = {
  series: TileRow[];
  name: string;
  ticker: string;
  /** Set when the tile's change starts after the series: the line before is muted. */
  measuredFromMs: number | null;
};

/** One exchange's balance sparkline, with the shared zoom gestures. */
const CexSparkline = ({ series, name, ticker, measuredFromMs }: CexSparklineProps) => {
  const zoom = useChartZoom(series, (d) => d.timestamp);
  const chartConfig = useMemo(() => tileChartConfig(ticker), [ticker]);
  // Hidden axis, but still fitted to the visible window so a flat balance isn't drawn as a cliff or a void.
  const yScale = useMemo(() => computeYAxisFromRows(zoom.rows, ["balance"], { kind: "line", allowNegative: false }), [zoom.rows]);
  const rows = useMemo(() => withMeasuredBefore(zoom.rows, "balance", measuredFromMs, "timestamp"), [zoom.rows, measuredFromMs]);
  const note = measuredFromMs == null ? undefined : measuredFromSentence(measuredFromMs);
  const chart = (
    <ZoomFrame zoom={zoom} className="h-20 w-full">
      <ChartContainer config={chartConfig} className="h-full w-full aspect-auto">
                <LineChart data={rows} margin={{ top: 2, right: 2, bottom: 0, left: 2 }} accessibilityLayer>
                  <XAxis dataKey="timestamp" type="number" domain={["dataMin", "dataMax"]} scale="time" hide />
                  <YAxis hide domain={yScale.domain} />
                  <ChartTooltip
                    content={
                      <SparklineTooltip
                        labelFormatter={(_, payload) => {
                          const ts = payload?.[0]?.payload?.timestamp;
                          return ts ? new Date(ts).toLocaleDateString(undefined, { timeZone: "UTC" }) : "";
                        }}
                        formatter={(value) => [`${formatCompactAmount(Number(value))} ${ticker}`, "Balance"]}
                      />
                    }
                  />
                  <Line
                    dataKey="balance"
                    type="monotone"
                    stroke="var(--color-balance)"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                  {measuredFromMs != null && (
                    <Line dataKey={beforeKeyOf("balance")} type="monotone" stroke="hsl(var(--muted-foreground))" strokeWidth={2.5} dot={false} activeDot={false} isAnimationActive={false} />
                  )}
                  {measuredFromMs != null && (
                    <ReferenceLine x={measuredFromMs} stroke="hsl(var(--muted-foreground))" strokeDasharray="3 3" strokeWidth={1} />
                  )}
                </LineChart>
              </ChartContainer>
    </ZoomFrame>
  );
  if (!note) return chart;
  return (
    <div role="group" aria-label={`${name} balance history. ${note}`} title={note} data-measured-from={new Date(measuredFromMs as number).toISOString().slice(0, 10)}>
      {chart}
    </div>
  );
};

export const CexHistoryTiles = ({ period }: CexHistoryTilesProps) => {
  const { view, history: entries } = useExchangeView();
  const { data: changelog } = useClassificationChangelog();
  const [showAll, setShowAll] = useState(false);
  const { ticker } = useProjectCopy();

  // The level shown per exchange is the view's, as in the exchange tables.
  const tiles = useMemo(() => {
    const held = new Map((view?.exchanges ?? []).map((e) => [e.name, e.currentBalance]));
    return buildCexHistoryTiles(entries, period, MIN_CEX_TILE_BALANCE, changelog)
      .map((t) => ({ ...t, current: held.get(t.name) ?? t.current }))
      .sort((a, b) => b.current - a.current);
  }, [view, entries, period, changelog]);

  // A reclassification (e.g. the 2026-08-08 KuCoin vault relabel) between a
  // tile's baseline point and end point means its change conflates real inflow
  // with a bookkeeping move — see ChangeIndicator's changelogEvents doc.
  // Per-tile because each exchange's own series' baseline date can differ
  // (shorter series near the archive's start).
  const cexEventsByTile = useMemo(() => {
    const map = new Map<string, ReturnType<typeof getEventsAffecting>>();
    for (const tile of tiles) {
      // The day the change is measured from, which is later than the sparkline's first after a break.
      const baselineTs = tile.sinceMs ?? tile.series[0]?.timestamp;
      map.set(
        tile.name,
        // The change ends on `throughMs`, or on the period's last day.
        Number.isFinite(baselineTs) ? getEventsAffecting(changelog, "cexBalance", baselineTs, tile.throughMs ?? period.lastDayMs) : [],
      );
    }
    return map;
  }, [tiles, changelog, period.lastDayMs]);

  if (tiles.length === 0) return null;

  const hidden = Math.max(0, tiles.length - DEFAULT_VISIBLE_TILES);
  const visibleTiles = showAll ? tiles : tiles.slice(0, DEFAULT_VISIBLE_TILES);
  // How much of the exchange book the shown tiles actually account for, so
  // collapsing the tail is honest rather than silently partial.
  const shownShare = (() => {
    const total = view?.total ?? 0;
    if (total <= 0) return null;
    return (visibleTiles.reduce((sum, t) => sum + t.current, 0) / total) * 100;
  })();

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-muted-foreground font-semibold">
          Exchange Balance History
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {visibleTiles.map((tile) => {
          const events = cexEventsByTile.get(tile.name) ?? [];
          return (
          <div
            key={tile.name}
            className="premium-surface-card p-4"
          >
            <div className="flex items-baseline justify-between gap-2 mb-2">
              <span className="text-sm font-medium text-foreground truncate">{tile.name}</span>
              <span className="text-sm text-muted-foreground tabular-nums whitespace-nowrap">
                {formatCompactAmount(tile.current)} {ticker}
                {tile.change !== null && (
                  <span className="ml-1.5">
                    {events.length > 0 ? (
                      <WithheldChange events={events} />
                    ) : (
                      <ChangeIndicator
                        variant="plain"
                        current={tile.current}
                        previous={tile.current - tile.change}
                        formatter={formatCompactAmount}
                        metric="exchangeBalance"
                        row={tile.name}
                        span={stockSpan(period, tile)}
                      />
                    )}
                  </span>
                )}
                {tile.untracked && (
                  <span className="ml-1.5">
                    <WithheldCell reason={tile.untracked} />
                  </span>
                )}
                {tile.change !== null && events.length === 0 && <PeriodNote period={period} span={tile} className="ml-1.5" />}
              </span>
            </div>
            {/* A withheld change is measured from no day, so nothing is marked. */}
            <CexSparkline series={tile.series} name={tile.name} ticker={ticker} measuredFromMs={events.length > 0 ? null : tile.measuredFromMs} />
          </div>
          );
        })}
      </div>
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setShowAll((prev) => !prev)}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full border border-border/60 bg-card/80 px-4 text-xs font-semibold text-muted-foreground transition-colors hover:text-primary sm:w-auto"
        >
          {showAll ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" />
              Show top {DEFAULT_VISIBLE_TILES} only
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" />
              Show {hidden} smaller {hidden === 1 ? "exchange" : "exchanges"}
            </>
          )}
        </button>
      )}
      <SameExchangesNote note={tiles.find((t) => t.change !== null && !cexEventsByTile.get(t.name)?.length)?.sameExchanges} />
      <p className="text-xs text-muted-foreground">
        Daily {ticker} held in known wallets per exchange.
        {entries?.length ? ` History begins ${formatFeedDate(dayMsOf(entries[0].date))}.` : ""}
        {hidden > 0 && !showAll && shownShare !== null
          ? ` Showing the ${DEFAULT_VISIBLE_TILES} largest, ${shownShare.toFixed(1)}% of tracked exchange balance.`
          : ""}
        Exchanges holding under {MIN_CEX_TILE_BALANCE.toLocaleString()} {ticker} are omitted here (still listed in the table above).
      </p>
    </div>
  );
};
