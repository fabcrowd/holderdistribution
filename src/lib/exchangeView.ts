/**
 * A wallet can be on the exchange list and carry another label in the supply
 * reconciliation. The reconciliation label wins, so the exchange total is the
 * same wherever it is shown. The two feeds are joined by address.
 */
import type { CexExchangeTotals, CexExchangeWallet, CexFlowSnapshot } from "@/hooks/useHolderSnapshot";
import type { SupplyReconciliationItem } from "@/hooks/useSupplyReconciliation";
import type { CexHistoryEntry } from "@/hooks/useCexBalanceHistory";
import type { WithAsOf } from "@/hooks/useFeedAsOf";
import { dayMsOf, formatDay, periodChange, periodChangeAfterBreaks, type PagePeriod, type PeriodChange } from "@/lib/period";
import { COMPACT_TOKEN_AMOUNT, formatCompact } from "@/lib/format";
import { breakReasonOn, seriesBreakIn } from "@/lib/periodBreaks";
import type { ClassificationChangelog } from "@/lib/classificationChangelog";

/** Totals closer than this are one figure: one token, or float noise on a large one. */
const sameTotal = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(1, Math.abs(a) * 1e-9);

/** Exchanges in only one of the two rows, and their balance in that row. */
export type LeftOut = { count: number; total: number };

export type ExchangeBalanceChange = PeriodChange<CexHistoryEntry> & {
  change: number;
  /** Both sides cover the exchanges present in both rows. */
  startTotal: number;
  endTotal: number;
  compared: number;
  /** Only in the end row. */
  added: LeftOut;
  /** Only in the start row. */
  dropped: LeftOut;
  /** Full sentences saying what is left out; absent when nothing material is. */
  sameExchanges?: string;
};

/**
 * Left-out balances under this share of the larger row total go unmentioned: a
 * dust-sized exchange joining or leaving the list is noise beside the change.
 */
const MATERIAL_LEFT_OUT_SHARE = 0.001;

/** The short mark beside a change that leaves exchanges out. */
export const SAME_EXCHANGES_MARK = "same exchanges";

/** A feed may record a zero; only a missing name means the exchange is not tracked. */
export const isTracked = (row: CexHistoryEntry, name: string): boolean =>
  Object.prototype.hasOwnProperty.call(row.exchanges, name);

const exchangeCount = (n: number): string => `${n} ${n === 1 ? "exchange" : "exchanges"}`;
const isAre = (n: number): string => (n === 1 ? "is" : "are");
const amountOf = (v: number): string => formatCompact(v, COMPACT_TOKEN_AMOUNT);

/** "the 8 exchanges tracked on both days" */
export const trackedOnBothDays = (compared: number): string => `the ${exchangeCount(compared)} tracked on both days`;

type Coverage = Pick<ExchangeBalanceChange, "added" | "dropped" | "startDayMs" | "endDayMs">;

/**
 * One sentence per kind of left-out exchange. `since` replaces the start day
 * where the surrounding text has just named it.
 */
export const leftOutSentences = (c: Coverage, verb: "left out" | "not counted", since?: string): string[] => {
  const day = formatDay(c.startDayMs, c.endDayMs);
  const out: string[] = [];
  if (c.added.count > 0) {
    out.push(`${exchangeCount(c.added.count)} added to tracking since ${since ?? day} (${amountOf(c.added.total)}) ${isAre(c.added.count)} ${verb}.`);
  }
  if (c.dropped.count > 0) {
    out.push(`${exchangeCount(c.dropped.count)} no longer tracked (${amountOf(c.dropped.total)} on ${day}) ${isAre(c.dropped.count)} ${verb}.`);
  }
  return out;
};

/**
 * The note under a chart of the exchange total; null when the change covers every
 * exchange. `subject` names the change where more than one is printed above.
 */
export const exchangeLineNote = (change: ExchangeBalanceChange | null, subject = "the change above"): string | null =>
  change?.sameExchanges
    ? `The line includes exchanges added to or dropped from tracking; ${subject} counts the ${change.compared} tracked on both days.`
    : null;

/** Why one exchange has no change figure; null when it has one. */
export const untrackedReason = (
  change: ExchangeBalanceChange | null,
  name: string,
  currentBalance: number,
): string | null => {
  if (!change) return null;
  const atStart = isTracked(change.start, name);
  const atEnd = isTracked(change.end, name);
  // In neither row and holding nothing: a zero the feed did not record.
  if (atStart === atEnd && (atStart || !(currentBalance > 0))) return null;
  const day = formatDay(change.startDayMs, change.endDayMs);
  return atStart ? `no longer tracked after ${day}` : `added to tracking after ${day}`;
};

/** The change over the exchanges present in both rows. */
const sameExchangeTotals = (start: CexHistoryEntry, end: CexHistoryEntry) => {
  const added = { count: 0, total: 0 };
  const dropped = { count: 0, total: 0 };
  let compared = 0;
  let startSum = 0;
  let endSum = 0;
  for (const [name, balance] of Object.entries(end.exchanges)) {
    if (isTracked(start, name)) {
      compared += 1;
      startSum += start.exchanges[name];
      endSum += balance;
    } else {
      added.count += 1;
      added.total += balance;
    }
  }
  for (const [name, balance] of Object.entries(start.exchanges)) {
    if (isTracked(end, name)) continue;
    dropped.count += 1;
    dropped.total += balance;
  }
  const complete = added.count === 0 && dropped.count === 0;
  // With nothing left out the rows' own totals are the figures, to the last digit.
  return { complete, compared, added, dropped, startTotal: complete ? start.total : startSum, endTotal: complete ? end.total : endSum };
};

/**
 * The period's rows, or those from the latest `cexBalance` break on, as for the
 * retail figures. When no row after the break can be compared, the period's own
 * rows come back and the caller, finding events after their start, withholds.
 */
const comparableRows = (
  history: readonly CexHistoryEntry[],
  period: PagePeriod,
  changelog: ClassificationChangelog | null | undefined,
): PeriodChange<CexHistoryEntry> | null => {
  const dayOf = (e: CexHistoryEntry) => dayMsOf(e.date);
  const whole = periodChange(history, period, dayOf);
  if (!whole) return null;
  const { events, breakMs } = seriesBreakIn(changelog, "cexBalance", whole.startDayMs, whole.endDayMs);
  if (breakMs == null) return whole;
  const after = periodChangeAfterBreaks(history, period, dayOf, [breakMs]);
  if (!after?.reason) return whole;
  return { ...after, reason: breakReasonOn(events, after.breakMs) };
};

/**
 * The one change in the exchange balance: end row minus start row of the
 * adjusted history over the exchanges in both, measured from a reclassification
 * day in `changelog` when one falls inside the period. `throughMs` also names
 * the end row's day when `currentTotal` (the total printed beside the change)
 * is another figure. Null when the two rows share no exchange.
 */
export const exchangeBalanceChange = (
  history: readonly CexHistoryEntry[] | null | undefined,
  period: PagePeriod,
  currentTotal?: number | null,
  changelog?: ClassificationChangelog | null,
): ExchangeBalanceChange | null => {
  const pick = history ? comparableRows(history, period, changelog) : null;
  if (!pick) return null;
  const { complete, compared, added, dropped, startTotal, endTotal } = sameExchangeTotals(pick.start, pick.end);
  if (!complete && compared === 0) return null;
  const departs = currentTotal != null && !sameTotal(currentTotal, pick.end.total);
  const material =
    !complete && added.total + dropped.total >= MATERIAL_LEFT_OUT_SHARE * Math.max(pick.start.total, pick.end.total);
  const note = !material
    ? null
    : [`The change counts ${trackedOnBothDays(compared)}.`, ...leftOutSentences({ added, dropped, startDayMs: pick.startDayMs, endDayMs: pick.endDayMs }, "left out")].join(" ");
  return {
    ...pick,
    throughMs: pick.throughMs ?? (departs ? pick.endDayMs : null),
    change: endTotal - startTotal,
    startTotal,
    endTotal,
    compared,
    added,
    dropped,
    ...(note ? { sameExchanges: note } : {}),
  };
};

export type MovedWallet = {
  exchange: string;
  address: string;
  /** Balance on the exchange list, which is what left the total. */
  balance: number;
  category: string;
  name: string;
};

export type ExchangeView = {
  total: number;
  exchanges: CexExchangeTotals[];
  moved: MovedWallet[];
  movedTotal: number;
  fullyMovedExchanges: string[];
};

const HEX_ADDRESS = /^0x[0-9a-f]+$/i;

/** Exact match first; case is ignored for 0x-hex only (other chains are case-sensitive). */
const relabelLookup = (items: readonly SupplyReconciliationItem[]) => {
  const exact = new Map<string, SupplyReconciliationItem>();
  const hex = new Map<string, SupplyReconciliationItem>();
  for (const item of items) {
    if (item.category === "cex") continue;
    exact.set(item.address, item);
    if (HEX_ADDRESS.test(item.address)) hex.set(item.address.toLowerCase(), item);
  }
  return (address: string) =>
    exact.get(address) ?? (HEX_ADDRESS.test(address) ? hex.get(address.toLowerCase()) : undefined);
};

/** The exchange's totals with these wallets taken out, by the feed's own counting rules. */
const without = (exchange: CexExchangeTotals, removed: readonly CexExchangeWallet[]): CexExchangeTotals => {
  const gone = new Set(removed);
  const out = { ...exchange, wallets: (exchange.wallets ?? []).filter((w) => !gone.has(w)) };
  for (const wallet of removed) {
    const current = wallet.currentBalance;
    const previous = wallet.previousBalance ?? current;
    const delta = current - previous;
    out.walletCount -= 1;
    if (current > 0) out.walletCountWithBalance -= 1;
    if (previous > 0) out.previousWalletCountWithBalance -= 1;
    out.currentBalance -= current;
    out.previousBalance -= previous;
    out.inflow -= Math.max(delta, 0);
    out.outflow -= Math.max(-delta, 0);
    out.net -= delta;
  }
  return out;
};

export const buildExchangeView = (
  cex: CexFlowSnapshot | null | undefined,
  reconItems: readonly SupplyReconciliationItem[] | null | undefined,
): ExchangeView => {
  const source = cex?.exchanges ?? [];
  const relabelled = relabelLookup(reconItems ?? []);
  const exchanges: CexExchangeTotals[] = [];
  const moved: MovedWallet[] = [];
  const fullyMovedExchanges: string[] = [];
  let movedTotal = 0;

  for (const exchange of source) {
    const removed: CexExchangeWallet[] = [];
    for (const wallet of exchange.wallets ?? []) {
      const item = relabelled(wallet.address);
      if (!item) continue;
      removed.push(wallet);
      movedTotal += wallet.currentBalance;
      moved.push({
        exchange: exchange.name,
        address: wallet.address,
        balance: wallet.currentBalance,
        category: item.category,
        name: item.name ?? wallet.walletName ?? "",
      });
    }
    if (removed.length === 0) {
      exchanges.push(exchange);
      continue;
    }
    const kept = without(exchange, removed);
    const lostFunds = removed.some((w) => w.currentBalance > 0);
    if (lostFunds && !kept.wallets?.some((w) => w.currentBalance > 0)) fullyMovedExchanges.push(exchange.name);
    else exchanges.push(kept);
  }

  const listed = cex?.overall?.currentBalance ?? source.reduce((sum, e) => sum + e.currentBalance, 0);
  return { total: listed - movedTotal, exchanges, moved, movedTotal, fullyMovedExchanges };
};

/**
 * History is per exchange name only, so just the fully moved exchanges can be
 * taken out; a partly moved one stays as recorded. Keeps the feed's `asOf`.
 */
export const adjustExchangeHistory = <T extends CexHistoryEntry>(
  entries: WithAsOf<T>,
  fullyMovedExchanges: readonly string[],
): WithAsOf<T> => {
  if (fullyMovedExchanges.length === 0) return entries;
  const gone = new Set(fullyMovedExchanges);
  const adjusted = entries.map((entry) => {
    const kept = Object.entries(entry.exchanges).filter(([name]) => !gone.has(name));
    const removed = Object.entries(entry.exchanges).reduce((sum, [name, balance]) => (gone.has(name) ? sum + balance : sum), 0);
    return { ...entry, exchanges: Object.fromEntries(kept), total: entry.total - removed };
  });
  return entries.asOf === undefined ? adjusted : Object.defineProperty(adjusted, "asOf", { value: entries.asOf, enumerable: false });
};
