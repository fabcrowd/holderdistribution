/**
 * The daily selling limit: who stayed inside it, who went over, and a report to send. Pure helpers over the ledger
 * report's `limits` (scripts/lib/ledger/limits.js, kept for good in data/<slug>/ledger/limit-log.json).
 */
import { fmtTel } from "@/components/tierflow/format";

export type LimitRule = { share: number; maxToken: number; days: number; minDays: number; label: string; url?: string; appliesTo?: string };
export type LimitDay = {
  date: string;
  /** Average tokens traded per day over the `rule.days` days before. */
  reference: number;
  limit: number;
  /** Spread (standard deviation) of daily price moves over the same days. */
  volatility: number;
  open: number;
  close: number;
  change: number;
  volume: number | null;
  sold: Record<string, number>;
  /** False while the UTC day is still running. */
  complete: boolean;
  /** Every chain was read past the end of the day, so the sold amounts are final. */
  checked: boolean;
};
export type LimitLog = { version: 1; rule: LimitRule; days: LimitDay[] };

/** From here on a day counts as close to the limit. */
export const NEAR_LIMIT = 0.8;
/** Key for all organizations added up. */
export const ALL = "all";

export type LimitStatus = "over" | "near" | "within" | "unchecked";
export const soldBy = (d: LimitDay, id: string) => (id === ALL ? Object.values(d.sold).reduce((s, v) => s + v, 0) : (d.sold[id] ?? 0));
export const usedOf = (d: LimitDay, id: string) => soldBy(d, id) / d.limit;

/** Over is certain as soon as it is seen; "within" is only claimed once every chain was read for the whole day. */
export function statusOf(d: LimitDay, id: string): LimitStatus {
  const used = usedOf(d, id);
  if (used > 1) return "over";
  if (!d.checked) return "unchecked";
  return used >= NEAR_LIMIT ? "near" : "within";
}

export type LimitSummary = { days: number; unchecked: number; sellDays: number; sold: number; over: LimitDay[]; excess: number; peak: LimitDay | null };
/** One organization over finished days. */
export function summarizeLimit(days: LimitDay[], id: string): LimitSummary {
  const done = days.filter((d) => d.complete);
  const over = done.filter((d) => statusOf(d, id) === "over");
  return {
    days: done.length,
    unchecked: done.filter((d) => statusOf(d, id) === "unchecked").length,
    sellDays: done.filter((d) => soldBy(d, id) > 0).length,
    sold: done.reduce((s, d) => s + soldBy(d, id), 0),
    over,
    excess: over.reduce((s, d) => s + soldBy(d, id) - d.limit, 0),
    peak: done.reduce<LimitDay | null>((p, d) => (soldBy(d, id) > (p ? soldBy(p, id) : 0) ? d : p), null),
  };
}

/** The one-line answer for a finished day. */
export function limitHeadline(d: LimitDay, orgs: Org[]): { status: LimitStatus; text: string } {
  const names = (list: Org[]) => list.map((o) => o.label).join(" and ");
  const over = orgs.filter((o) => statusOf(d, o.id) === "over");
  if (over.length) return { status: "over", text: `${names(over)} sold more than the limit on ${dayLabel(d.date)}.` };
  if (!d.checked) return { status: "unchecked", text: `${dayLabel(d.date)} is not fully read yet, so it cannot be confirmed.` };
  return { status: "within", text: `Nobody sold more than the limit on ${dayLabel(d.date)}.` };
}

/** A month as calendar weeks (Sunday first); null pads the days outside the month. */
export function monthGrid(month: string): (string | null)[] {
  const first = new Date(`${month}-01T00:00:00Z`);
  const count = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return [...Array<null>(first.getUTCDay()).fill(null), ...Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`)];
}

/** Months in the record, newest first ("2026-12"). */
export const limitMonths = (days: LimitDay[]) => [...new Set(days.filter((d) => d.complete).map((d) => d.date.slice(0, 7)))].reverse();

/**
 * Rough price push from selling `amount` in a day: volatility x sqrt(amount / average day), the "square-root law" of
 * market impact. An average across many trades, not a forecast for one day.
 */
export const estimatedPush = (amount: number, d: LimitDay) => d.volatility * Math.sqrt(amount / d.reference);

const utc = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...o, timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
export const dayLabel = (iso: string) => utc(iso, { month: "short", day: "numeric" });
export const monthLabel = (month: string) => utc(`${month}-01`, { month: "long", year: "numeric" });
const usd = (v: number) => `$${Math.round(v).toLocaleString("en-US")}`;
const pct = (v: number) => `${Math.round(v * 100)}%`;
export const valueOf = (d: LimitDay, id: string) => (soldBy(d, id) * (d.open + d.close)) / 2;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

type Org = { id: string; label: string };

/** Plain-text report for one month, ready to paste into an email or a council update. */
export function limitReport(log: LimitLog, orgs: Org[], month: string, ticker: string): string {
  const days = log.days.filter((d) => d.complete && d.date.startsWith(month));
  const limits = [...new Set(days.map((d) => d.limit))];
  const limitText = limits.length === 1 ? `${fmtTel(limits[0])} ${ticker} a day` : `${fmtTel(Math.min(...limits))} to ${fmtTel(Math.max(...limits))} ${ticker} a day`;
  const lines = [
    `${ticker} selling limit report: ${monthLabel(month)}`,
    `Covers ${dayLabel(days[0].date)} to ${dayLabel(days.at(-1)!.date)} (${plural(days.length, "day")}, UTC)`,
    `Limit: ${limitText}. ${ruleText(log.rule, ticker)}`,
    "",
  ];
  for (const o of orgs) {
    const s = summarizeLimit(days, o.id);
    const verdict = s.over.length ? `LIMIT EXCEEDED on ${plural(s.over.length, "day")}` : s.unchecked ? "NOT FULLY CHECKED" : "WITHIN LIMIT";
    lines.push(`${o.label}: ${verdict}`);
    lines.push(`- Sold ${fmtTel(s.sold)} ${ticker} (${usd(days.reduce((t, d) => t + valueOf(d, o.id), 0))}) on ${plural(s.sellDays, "day")}`);
    if (s.peak) lines.push(`- Busiest day: ${dayLabel(s.peak.date)}, ${fmtTel(soldBy(s.peak, o.id))} ${ticker}, ${pct(usedOf(s.peak, o.id))} of the limit`);
    for (const d of s.over) lines.push(`- Over on ${dayLabel(d.date)}: sold ${fmtTel(soldBy(d, o.id))} ${ticker} (${usd(valueOf(d, o.id))}), ${fmtTel(soldBy(d, o.id) - d.limit)} over the limit`);
    if (s.unchecked) lines.push(`- ${plural(s.unchecked, "day")} not fully checked yet`);
    lines.push("");
  }
  const owner = orgs.find((o) => o.id === log.rule.appliesTo);
  if (owner) lines.push(`The rule was written for ${owner.label}. Others are measured against it for comparison and are not bound by it.`);
  lines.push("Counts sales visible on-chain, including deposits to exchanges. Payments between the organizations are not sales.");
  return lines.join("\n");
}

export const ruleText = (r: LimitRule, ticker: string) => `The lower of ${pct(r.share)} of the ${r.days}-day average daily volume and ${fmtTel(r.maxToken)} ${ticker} (${r.label}).`;

/** Every day in the record as CSV. */
export function limitCsv(log: LimitLog, orgs: Org[]): string {
  const head = ["date_utc", "limit", "average_daily_volume", ...orgs.flatMap((o) => [`${o.id}_sold`, `${o.id}_pct_of_limit`, `${o.id}_status`]), "price_open_usd", "price_close_usd", "price_change_pct"];
  const rows = log.days.filter((d) => d.complete).map((d) => [
    d.date, d.limit, d.reference, ...orgs.flatMap((o) => [soldBy(d, o.id), (usedOf(d, o.id) * 100).toFixed(1), statusOf(d, o.id)]), d.open, d.close, (d.change * 100).toFixed(2),
  ]);
  return [head, ...rows].map((r) => r.join(",")).join("\n") + "\n";
}
