/**
 * The plain-words summary under the header figures: what holders did on chain
 * over the period, next to what the price did. It states measurements only and
 * never says what moved the price (whatChanged.test.ts scans the wording).
 */
import type { CexHistoryEntry } from "@/hooks/useCexBalanceHistory";
import type { PriceHistoryEntry } from "@/hooks/usePriceHistory";
import type { TierOutflows } from "@/hooks/useTierOutflows";
import { outflowsKeyFor } from "@/hooks/useTierOutflows";
import type { PriceFigure } from "@/lib/answerCards";
import type { ClassificationChangelog, ClassificationEvent } from "@/lib/classificationChangelog";
import { isPartialOutflowWindow } from "@/lib/flowFeeds";
import { flowWindow } from "@/lib/flowWindow";
import { COMPACT_TOKEN_AMOUNT, formatCompact, formatPrice, isZeroText } from "@/lib/format";
import { formatSigned, toneFor, type MetricId, type Tone } from "@/lib/metricPolarity";
import { dayMsOf, flowSpan, formatDay, periodChange, spanLabel, stockSpan, type DataSpan, type DaySpan, type PagePeriod } from "@/lib/period";
import { walletSetChangesFor } from "@/lib/settledEnd";
import { exchangeBalanceChange, isTracked, leftOutSentences, trackedOnBothDays } from "@/lib/exchangeView";

const DAY_MS = 86_400_000;

/** Below this many percent the price reads as flat (it would print "0.0%"). */
const FLAT_PRICE_PERCENT = 0.05;

/** Balance change and tracked flow agree within the larger of these two. */
const FLOW_TOLERANCE_OF_BALANCE = 0.0025;
const FLOW_TOLERANCE_OF_CHANGE = 0.05;

/** A header figure as the tiles compute it, so both print the same change. */
export type FigureInput = DataSpan & {
  current: number;
  previous: number | null;
  span?: DaySpan | null;
  /** Reclassifications inside the comparison; any blocks the change. */
  events?: ClassificationEvent[];
};

export type WhatChangedInput = {
  ticker: string;
  period: PagePeriod;
  /** True when one chain is picked rather than all of them. */
  chainSelected: boolean;
  price: PriceFigure | null;
  /** Daily closes, to price the days of a line that differ from the period. */
  priceRows?: readonly PriceHistoryEntry[];
  exchange: {
    /** Current exchange balance, as the header prints it. */
    total: number;
    history: readonly CexHistoryEntry[];
    events?: ClassificationEvent[];
    /** Names exchanges whose wallet set changed inside the change's days. */
    changelog?: ClassificationChangelog | null;
  } | null;
  /** Settled exchange-flow rows, ascending, and where the settled days end (exclusive). */
  flow: { rows: ReadonlyArray<{ date: string; in: number; out: number }>; settledEnd: number } | null;
  retailWallets: FigureInput | null;
  retailHeld: FigureInput | null;
  staked: FigureInput | null;
  tierOutflows: TierOutflows | null;
};

export type WhatChangedLine = {
  id: "exchanges" | "retailWallets" | "retailHeld" | "staked" | "tier";
  text: string;
  /** Start of `text` that names the line's own days, when not the period's. */
  lead?: string;
  /** The figure in `text` that carries the tone. */
  figure?: string;
  tone: Tone;
  metric: MetricId;
  /** Signed change; null when the comparison is blocked. */
  value: number | null;
  from: string | null;
  to: string | null;
  /** The line's scope, when not the page's. */
  note?: string;
};

/** The headline's price move, in the header Price figure's unit (USD difference). */
export type HeadlinePrice = { value: number; tone: Tone; from: string | null; to: string | null };

export type WhatChangedSummary = {
  headline: string;
  /** Null when the headline states no price move. */
  price: HeadlinePrice | null;
  lines: WhatChangedLine[];
  footnote: string;
};

const integer = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const amount = (v: number): string => formatCompact(v, COMPACT_TOKEN_AMOUNT);
const signedPercent = (v: number): string => formatSigned(v, (abs) => `${abs.toFixed(1)}%`);
/** A percent that would print as "0.0%" is left out. */
const percentPrints = (v: number): boolean => Math.abs(v).toFixed(1) !== "0.0";
const moreOrLess = (diff: number): "more" | "less" => (diff < 0 ? "less" : "more");
/** A change that prints as zero is treated as none. */
const printsZero = (v: number): boolean => v === 0 || isZeroText(amount(Math.abs(v)));

const differs = (span: DataSpan): boolean => span.sinceMs != null || span.throughMs != null;

/** "price −31.2%" over exactly the given days, or null without a close on both. */
const priceOver = (rows: WhatChangedInput["priceRows"], fromMs: number, toMs: number): string | null => {
  const close = (day: number) => rows?.find((r) => dayMsOf(r.date) === day && r.usd > 0)?.usd;
  const from = close(fromMs);
  const to = close(toMs);
  if (!from || !to) return null;
  const percent = ((to - from) / from) * 100;
  return percentPrints(percent) ? `price ${signedPercent(percent)}` : null;
};

/** Puts the line's own days, and the price over them, in front of its sentence. */
const overItsDays = (l: WhatChangedLine, span: DataSpan, { period, priceRows }: WhatChangedInput): WhatChangedLine => {
  if (!differs(span)) return l;
  const label = spanLabel(period, span);
  const price = priceOver(priceRows, span.sinceMs ?? period.baselineMs, span.throughMs ?? period.lastDayMs);
  const lead = `${label.charAt(0).toUpperCase()}${label.slice(1)}${price ? ` (${price})` : ""}: `;
  return { ...l, lead, text: `${lead}${l.text}` };
};

/** Said after a figure measured from a reclassification day. */
const breakSentence = ({ reason, breakMs }: DataSpan, period: PagePeriod): string => {
  if (!reason || breakMs == null) return "";
  const what = reason === "remeasured" ? "what is measured changed" : "wallets were reclassified";
  return ` Earlier days are not comparable: ${what} on ${formatDay(breakMs, period.lastDayMs)}.`;
};

const reclassified = (events: ClassificationEvent[], period: PagePeriod): string => {
  const latest = events.map((e) => e.date).sort()[events.length - 1];
  const day = formatDay(dayMsOf(latest), period.lastDayMs);
  return events.every((e) => e.type === "other")
    ? `what is measured changed on ${day}`
    : `wallets were reclassified on ${day}`;
};

const line = (
  id: WhatChangedLine["id"],
  metric: MetricId,
  value: number | null,
  text: string,
  span: DaySpan | null | undefined,
  figure?: string,
  note?: string,
): WhatChangedLine => ({
  id,
  text,
  // A change that is zero or withheld colors nothing.
  ...(figure && value != null && !printsZero(value) ? { figure } : {}),
  metric,
  value,
  // A change that prints as zero is neutral, like the header figure.
  tone: toneFor(metric, value != null && printsZero(value) ? 0 : value),
  from: span?.from ?? null,
  to: span?.to ?? null,
  ...(note ? { note } : {}),
});

/** The measured flow over the balance change's own days, or null when the feed does not cover them. */
const netFlowBetween = (flow: WhatChangedInput["flow"], period: PagePeriod, startDayMs: number, endDayMs: number): number | null => {
  if (!flow) return null;
  const days: PagePeriod = { ...period, startMs: startDayMs + DAY_MS, endMs: endDayMs + DAY_MS, lastDayMs: endDayMs };
  const win = flowWindow(flow.rows, days, flow.settledEnd);
  if (win.rows.length === 0 || win.sinceMs != null || win.throughMs != null) return null;
  return win.rows.reduce((sum, r) => sum + (r.in ?? 0) - (r.out ?? 0), 0);
};

const flowSentence = (change: number, net: number, startBalance: number): string => {
  const tolerance = Math.max(FLOW_TOLERANCE_OF_BALANCE * startBalance, FLOW_TOLERANCE_OF_CHANGE * Math.abs(change));
  const agrees = Math.sign(change) === Math.sign(net) && Math.abs(change - net) <= tolerance;
  const flat = printsZero(net);
  if (agrees) {
    if (flat) return "Tracked transfers over the same days show the same: no net movement.";
    return `Tracked transfers over the same days show the same: ${amount(Math.abs(net))} net ${net < 0 ? "left" : "moved to"} exchanges.`;
  }
  const measured = flat ? "no net movement" : `${amount(Math.abs(net))} net ${net < 0 ? "leaving" : "moving to"} exchanges`;
  return `Tracked transfers over the same days show ${measured}; the two measures do not reconcile for these days.`;
};

/**
 * The largest exchange move in the total's own direction whose wallet set did
 * not change in those days, when it is at least a third of the total change.
 */
const largestMove = (
  start: CexHistoryEntry,
  end: CexHistoryEntry,
  change: number,
  walletSetChanged: (name: string) => boolean,
): string | null => {
  let best: { name: string; delta: number } | null = null;
  for (const name of new Set([...Object.keys(start.exchanges), ...Object.keys(end.exchanges)])) {
    // An exchange added to or dropped from tracking has no change of its own.
    if (!isTracked(start, name) || !isTracked(end, name) || walletSetChanged(name)) continue;
    const delta = end.exchanges[name] - start.exchanges[name];
    // "Rose" followed by a falling exchange would contradict the sentence.
    if (Math.sign(delta) !== Math.sign(change)) continue;
    if (!best || Math.abs(delta) > Math.abs(best.delta)) best = { name, delta };
  }
  if (!best || Math.abs(best.delta) < Math.abs(change) / 3) return null;
  return `Largest move: ${best.name} ${formatSigned(best.delta, (v) => formatCompact(v, 1))}.`;
};

const exchangeLine = (input: WhatChangedInput): WhatChangedLine | null => {
  const { exchange, period, ticker } = input;
  if (!exchange) return null;
  const change = exchangeBalanceChange(exchange.history, period, exchange.total, exchange.changelog);
  if (!change) return null;
  const span = stockSpan(period, change);
  if (exchange.events?.length) {
    const text = `Exchange balances are not comparable across these days (${reclassified(exchange.events, period)}).`;
    return overItsDays(line("exchanges", "exchangeBalance", null, text, span), change, input);
  }
  const diff = change.change;
  const sentences: string[] = [];
  // A total paired with the change belongs to the day the change ends on.
  const total = change.end.total;
  // With exchanges left out, the current total covers another set, so no "to <total>".
  const partial = change.sameExchanges != null;
  const where = `at ${trackedOnBothDays(change.compared)}`;
  const leftOut = partial ? leftOutSentences(change, "not counted", change.sinceMs != null ? "then" : undefined) : [];
  if (printsZero(diff)) {
    sentences.push(partial ? `Exchange balances were unchanged ${where}.` : `Exchange balances were unchanged at ${amount(total)} ${ticker}.`, ...leftOut);
  } else {
    const share = change.startTotal > 0 ? (diff / change.startTotal) * 100 : 0;
    const percent = percentPrints(share) ? ` (${signedPercent(share)})` : "";
    const end = partial ? ` ${where}.` : `, to ${amount(total)}.`;
    sentences.push(`Exchange balances ${diff < 0 ? "fell" : "rose"} ${amount(Math.abs(diff))} ${ticker}${percent}${end}`, ...leftOut);
    const move = largestMove(
      change.start,
      change.end,
      diff,
      (name) => walletSetChangesFor(exchange.changelog, name, change.startDayMs, change.endDayMs).length > 0,
    );
    if (move) sentences.push(move);
  }
  const net = netFlowBetween(input.flow, period, change.startDayMs, change.endDayMs);
  if (net != null) sentences.push(flowSentence(diff, net, change.startTotal));
  const figure = amount(Math.abs(diff));
  const text = `${sentences.join(" ")}${breakSentence(change, period)}`;
  return overItsDays(line("exchanges", "exchangeBalance", diff, text, span, figure), change, input);
};

const walletsLine = (input: WhatChangedInput): WhatChangedLine | null => {
  const { retailWallets: f, period, ticker } = input;
  if (!f || f.previous == null) return null;
  if (f.events?.length) {
    const text = `Retail wallet counts are not comparable across these days (${reclassified(f.events, period)}).`;
    return overItsDays(line("retailWallets", "retailWallets", null, text, f.span), f, input);
  }
  const diff = f.current - f.previous;
  const figure = integer.format(Math.abs(diff));
  const wallets = `${diff < 0 ? "fewer" : "more"} ${Math.abs(diff) === 1 ? "wallet holds" : "wallets hold"}`;
  const text =
    diff === 0
      ? `The number of wallets holding ${ticker} outside exchanges did not change (${integer.format(f.current)}).`
      : `${figure} ${wallets} ${ticker} outside exchanges (${integer.format(f.current)} now).`;
  return overItsDays(line("retailWallets", "retailWallets", diff, `${text}${breakSentence(f, period)}`, f.span, figure), f, input);
};

const heldLine = (input: WhatChangedInput): WhatChangedLine | null => {
  const { retailHeld: f, period, ticker } = input;
  if (!f || f.previous == null) return null;
  if (f.events?.length) {
    const text = `Retail holdings are not comparable across these days (${reclassified(f.events, period)}).`;
    return overItsDays(line("retailHeld", "retailHeld", null, text, f.span), f, input);
  }
  const diff = f.current - f.previous;
  const share = f.previous > 0 ? (diff / f.previous) * 100 : 0;
  const percent = percentPrints(share) ? `${signedPercent(share)}, ` : "";
  const figure = amount(Math.abs(diff));
  const text = printsZero(diff)
    ? `${ticker} held in wallets outside exchanges is unchanged (${amount(f.current)} now).`
    : `${figure} ${moreOrLess(diff)} ${ticker} is held in wallets outside exchanges (${percent}${amount(f.current)} now).`;
  return overItsDays(line("retailHeld", "retailHeld", diff, `${text}${breakSentence(f, period)}`, f.span, figure), f, input);
};

/** Left out, not explained, when there is no comparable baseline. */
const stakedLine = (input: WhatChangedInput): WhatChangedLine | null => {
  const { staked: f, ticker } = input;
  if (!f || f.previous == null || f.events?.length) return null;
  const diff = f.current - f.previous;
  const figure = amount(Math.abs(diff));
  const text = printsZero(diff)
    ? `Staked ${ticker} is unchanged (${amount(f.current)} now).`
    : `${figure} ${moreOrLess(diff)} ${ticker} is staked (${amount(f.current)} now).`;
  return overItsDays(line("staked", "staked", diff, text, f.span, figure), f, input);
};

/** Only when the feed is complete, its window is exactly the page's days and it counted all of them. */
const tierLine = ({ tierOutflows, period, ticker, chainSelected }: WhatChangedInput): WhatChangedLine | null => {
  if (!tierOutflows || tierOutflows.complete !== true) return null;
  const key = outflowsKeyFor(period.id);
  const range = tierOutflows.ranges?.[key];
  if (!range || isPartialOutflowWindow(tierOutflows, key)) return null;
  if (dayMsOf(range.from) !== period.startMs || dayMsOf(range.to) !== period.lastDayMs) return null;
  // `from` is the requested window; `totalDays` is how many of its days the feed holds.
  if (!((range.totalDays ?? 0) >= period.days)) return null;
  let top: { label: string; sent: number } | null = null;
  for (const [label, cell] of Object.entries(range.tiers)) {
    if (!top || cell.cex > top.sent) top = { label, sent: cell.cex };
  }
  if (!top || !(top.sent > 0) || printsZero(top.sent)) return null;
  const text = `The ${top.label} wallet tier sent the most to exchanges: ${amount(top.sent)} ${ticker}.`;
  // Signed as balance leaving the tier.
  const figure = `${amount(top.sent)} ${ticker}`;
  return line("tier", "tierBalance", -top.sent, text, flowSpan(period), figure, chainSelected ? "all chains" : undefined);
};

const headlineFor = ({ price, period }: WhatChangedInput, wholePeriod: boolean): string => {
  const plain = `What changed over ${period.label}:`;
  if (!price || price.previousUsd == null) return plain;
  const percent = ((price.usd - price.previousUsd) / price.previousUsd) * 100;
  const move =
    Math.abs(percent) < FLAT_PRICE_PERCENT ? "was flat" : `${percent < 0 ? "fell" : "rose"} ${Math.abs(percent).toFixed(1)}%`;
  const prices = `(${formatPrice(price.previousUsd)} to ${formatPrice(price.usd)})`;
  if (!differs(price)) return `Price ${move} over ${period.label} ${prices}. ${wholePeriod ? "Over the same days:" : "What holders did:"}`;
  // The price covers other days than the period, so it names its own.
  const from = formatDay(price.sinceMs ?? period.baselineMs, period.lastDayMs);
  const to = formatDay(price.throughMs ?? period.lastDayMs, period.lastDayMs);
  return `Price ${move} from ${from} to ${to} ${prices}. What holders did:`;
};

const headlinePrice = ({ price }: WhatChangedInput): HeadlinePrice | null => {
  if (!price || price.previousUsd == null) return null;
  const value = price.usd - price.previousUsd;
  // Same rule as ChangeIndicator: a move that prints as "0.0%" is neutral.
  const flat = isZeroText(Math.abs((value / price.previousUsd) * 100).toFixed(1));
  return {
    value,
    tone: toneFor("price", flat ? 0 : value),
    from: price.span?.from ?? null,
    to: price.span?.to ?? null,
  };
};

export const buildWhatChanged =(input: WhatChangedInput): WhatChangedSummary | null => {
  const lines = [exchangeLine(input), walletsLine(input), heldLine(input), stakedLine(input), tierLine(input)].filter(
    (l): l is WhatChangedLine => l !== null,
  );
  if (lines.length === 0) return null;
  const { period, price, chainSelected } = input;
  const scope = price ? "Price and exchange figures are for all chains." : "Exchange figures are for all chains.";
  const footnote = [
    `On-chain measurements through ${formatDay(period.lastDayMs)}.`,
    "They describe what holders did, not why the price moved.",
    ...(chainSelected ? [scope] : []),
  ].join(" ");
  return { headline: headlineFor(input, lines.every((l) => !l.lead)), price: headlinePrice(input), lines, footnote };
};
