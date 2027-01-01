import { useExchangeFlow } from "@/hooks/useExchangeFlow";
import { useExchangeView } from "@/hooks/useExchangeView";
import { getEventsAffecting, useClassificationChangelog } from "@/hooks/useClassificationChangelog";
import { feedAsOf, type FeedAsOf } from "@/hooks/useFeedAsOf";
import { WithheldCell, WithheldNote } from "@/components/terminal/TerminalPanel";
import { useProjectCopy } from "@/hooks/useProjectCopy";
import { settledEntries } from "@/lib/flowFeeds";
import { formatFeedDate } from "@/lib/flowWindow";
import { settledEndMs } from "@/lib/settledEnd";
import { dayMsOf, formatDay, stockSpan, type PagePeriod } from "@/lib/period";
import { exchangeBalanceChange } from "@/lib/exchangeView";
import { PeriodNote, SameExchangesNote } from "@/components/PeriodNote";
import { formatSignedCompact } from "@/lib/format";
import { TONE_CLASS, toneFor, type MetricId } from "@/lib/metricPolarity";

/** "as of 2026-11-05 (block 123)", one block per chain; null without blocks. */
export const asOfBlockCaption = (asOf: FeedAsOf | null | undefined): string | null => {
  const entries = Object.entries(asOf?.blocks ?? {});
  if (!asOf || entries.length === 0) return null;
  const blocks = entries.length === 1
    ? `block ${entries[0][1]}`
    : entries.map(([chain, n]) => `${chain} block ${n}`).join(", ");
  return `as of ${asOf.date} (${blocks})`;
};

const DAY_MS = 86_400_000;

/**
 * Balance change (stock) beside measured netflow (Transfer logs) over the same
 * days: from the end of the balance's start day B to the end of its end day E,
 * so flow days B+1..E. Without flow data for all of them it says so instead of
 * showing a difference. Renders nothing without both feeds.
 */
export const ExchangeNetDiff = ({ period }: { period: PagePeriod }) => {
  const flow = useExchangeFlow();
  const { view, history } = useExchangeView();
  const { data: changelog } = useClassificationChangelog();
  const { ticker } = useProjectCopy();

  const asOf = feedAsOf(flow.data) ?? feedAsOf(history);
  // The flow panels' settled-day rule: no partial row, nothing on or after the settled end.
  const settledFlow = settledEntries(flow.data ?? []);
  const lastRow = settledFlow[settledFlow.length - 1] ?? history?.[history.length - 1];
  const endMs = settledEndMs({ asOf }, undefined, lastRow ? Date.parse(lastRow.date) : null);
  const flowRows = settledFlow.map((e) => ({ e, day: dayMsOf(e.date) })).filter((x) => x.day < endMs);
  const blockCaption = asOfBlockCaption(asOf);
  const pick = exchangeBalanceChange(history, period, view?.total, changelog);
  if (!view || !pick || flowRows.length === 0) return null;

  // End row minus start row, so it ends on the day the line below states.
  const balanceDelta = pick.change;
  const firstFlowDay = pick.startDayMs + DAY_MS;
  const feedFirst = Math.min(...flowRows.map((x) => x.day));
  // A feed with an asOf is scanned through its settled end even without a row for that day.
  const feedLast = Math.max(...flowRows.map((x) => x.day), feedAsOf(flow.data) ? endMs - DAY_MS : -Infinity);
  const covered = feedFirst <= firstFlowDay && feedLast >= pick.endDayMs;
  const measuredNet = flowRows
    .filter((x) => x.day >= firstFlowDay && x.day <= pick.endDayMs)
    .reduce((s, x) => s + (x.e.in ?? 0) - (x.e.out ?? 0), 0);
  const day = (ms: number) => formatDay(ms, period.lastDayMs);
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const diff = balanceDelta - measuredNet;
  const events = getEventsAffecting(changelog, "cexBalance", pick.startDayMs, pick.endDayMs);
  const fmt = (n: number) => `${formatSignedCompact(n)} ${ticker}`;
  const figure = (metric: MetricId, value: number, span: ReturnType<typeof stockSpan>) => (
    <div
      className={`font-semibold ${TONE_CLASS[toneFor(metric, value)]}`}
      data-metric={metric}
      data-value={String(value)}
      data-tone={toneFor(metric, value)}
      data-from={span?.from}
      data-to={span?.to}
    >
      {fmt(value)}
    </div>
  );
  // Not exactly the period's baseline and last day.
  const approximate = pick.startDayMs !== period.baselineMs || pick.endDayMs !== period.lastDayMs;

  return (
    <div className="premium-surface-card p-3 text-sm" data-testid="exchange-net-diff">
      <div className="text-xs text-muted-foreground font-semibold mb-2">
        Balance Δ vs measured netflow · {formatFeedDate(pick.startDayMs)} – {formatFeedDate(pick.endDayMs)}
        {approximate ? " (nearest snapshot)" : ""}
      </div>
      <p className="-mt-1 mb-2 text-xs text-muted-foreground" data-testid="exchange-net-diff-days">
        {covered
          ? `Balance at the end of ${day(pick.startDayMs)} against ${day(pick.endDayMs)}; netflow counts ${day(firstFlowDay)} to ${day(pick.endDayMs)}.`
          : `The flow data runs from ${day(feedFirst)} to ${day(feedLast)} and does not cover ${day(firstFlowDay)} to ${day(pick.endDayMs)}, so there is no netflow or difference to compare.`}
      </p>
      {blockCaption ? (
        <div className="-mt-1 mb-2 text-xs text-muted-foreground font-mono" data-testid="exchange-net-diff-asof">{blockCaption}</div>
      ) : null}
      <WithheldNote events={events} className="mb-2" />
      <div className="grid grid-cols-3 gap-2 tabular-nums">
        <div><div className="text-xs text-muted-foreground">Balance Δ</div>{events.length ? <WithheldCell /> : figure("exchangeBalance", balanceDelta, stockSpan(period, pick))}{!events.length && <PeriodNote period={period} span={pick} />}</div>
        <div><div className="text-xs text-muted-foreground">Measured netflow</div>{covered ? figure("exchangeNetFlow", measuredNet, { from: iso(firstFlowDay), to: iso(pick.endDayMs) }) : <div className="font-semibold">—</div>}</div>
        <div><div className="text-xs text-muted-foreground">Difference</div>{events.length ? <WithheldCell /> : <div className="font-semibold">{covered ? fmt(diff) : "—"}</div>}</div>
      </div>
      {!events.length && <SameExchangesNote note={pick.sameExchanges} className="mt-2" />}
      <p className="mt-2 text-xs text-muted-foreground">
        The two can differ when exchange wallet lists change (wallets added or relabelled), or when balances change in ways the transfer scan does not count, such as a token upgrade. Transfers between two tracked exchanges are not counted as flow.
      </p>
    </div>
  );
};
