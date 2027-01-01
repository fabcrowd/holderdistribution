/**
 * Does one organization's selling line up with price drops? Pure helpers over the ledger report's `market.days`
 * (scripts/lib/ledger/market.js). Everything here compares timing: it can show that selling and drops coincide,
 * never that one caused the other, and the wording says so.
 */
export type MarketDay = {
  date: string;
  open: number;
  close: number;
  /** Close over open, minus 1. */
  change: number;
  benchmarkChange: number | null;
  volume: number | null;
  /** False for today: no close and no full-day volume yet, so it is drawn but left out of every statistic. */
  complete: boolean;
  sold: Record<string, number>;
  /** Sold value as a fraction of that day's trading volume, per organization. */
  share: Record<string, number> | null;
  /** The daily selling limit in tokens (scripts/lib/ledger/limits.js); null before there is enough volume history. */
  limit?: number | null;
};

/** Selling under 1% of volume is background noise. */
export const LIGHT_SHARE = 0.01;
/** Fewer over-limit (or other) days than this and comparing the two says nothing. */
export const MIN_GROUP_DAYS = 5;
/** Over-limit days count as worse only when both gaps are at least this big: average move vs the benchmark, and share of down days. */
const MIN_MOVE_GAP = 0.01;
const MIN_DOWN_GAP = 0.2;

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export type ImpactGroup = { key: "over" | "within" | "none"; label: string; days: number; avgChange: number; avgVsBenchmark: number; downDays: number };
export type SellingRun = { from: string; to: string; days: number; sold: number; usd: number; share: number; change: number; benchmarkChange: number };
export type Impact = {
  days: number;
  sold: number;
  usd: number;
  /** Sold value over all trading volume in the period. */
  share: number;
  peak: MarketDay | null;
  groups: ImpactGroup[];
  runs: SellingRun[];
  /** Of the ten worst price days, how many had selling of at least 1% of volume. */
  worst: { total: number; withSelling: number };
  /** Every day not over the limit, for the comparison. */
  other: ImpactGroup;
};

const shareOf = (d: MarketDay, id: string) => d.share?.[id] ?? 0;
const usdOf = (d: MarketDay, id: string) => ((d.sold[id] ?? 0) * (d.open + d.close)) / 2;
const isOver = (d: MarketDay, id: string) => d.limit != null && (d.sold[id] ?? 0) > d.limit;
const vsBenchmark = (d: MarketDay) => d.change - (d.benchmarkChange ?? 0);

/** Stretches of selling (at least 1% of volume a day; one quiet day in between does not end a stretch). */
export function sellingRuns(days: MarketDay[], id: string): SellingRun[] {
  const groups: number[][] = [];
  days.forEach((d, i) => {
    if (shareOf(d, id) < LIGHT_SHARE) return;
    const last = groups.at(-1);
    if (last && i - last.at(-1)! <= 2) last.push(i);
    else groups.push([i]);
  });
  return groups.map((g) => {
    const run = days.slice(g[0], g.at(-1)! + 1);
    const usd = run.reduce((s, d) => s + usdOf(d, id), 0);
    return {
      from: run[0].date,
      to: run.at(-1)!.date,
      days: run.length,
      sold: run.reduce((s, d) => s + (d.sold[id] ?? 0), 0),
      usd,
      share: usd / run.reduce((s, d) => s + (d.volume ?? 0), 0),
      change: run.at(-1)!.close / run[0].open - 1,
      benchmarkChange: run.reduce((p, d) => p * (1 + (d.benchmarkChange ?? 0)), 1) - 1,
    };
  });
}

export function sellingImpact(all: MarketDay[], id: string): Impact {
  const days = all.filter((d) => d.complete);
  const usd = days.reduce((s, d) => s + usdOf(d, id), 0);
  const volume = days.reduce((s, d) => s + (d.volume ?? 0), 0);
  const group = (key: ImpactGroup["key"], label: string, test: (d: MarketDay) => boolean): ImpactGroup => {
    const g = days.filter((d) => test(d));
    return { key, label, days: g.length, avgChange: mean(g.map((d) => d.change)), avgVsBenchmark: mean(g.map(vsBenchmark)), downDays: g.filter((d) => d.change < 0).length };
  };
  const worst = [...days].sort((a, b) => a.change - b.change).filter((d) => d.change < 0).slice(0, 10);
  return {
    days: days.length,
    sold: days.reduce((s, d) => s + (d.sold[id] ?? 0), 0),
    usd,
    share: volume ? usd / volume : 0,
    peak: days.reduce<MarketDay | null>((p, d) => (shareOf(d, id) > (p ? shareOf(p, id) : 0) ? d : p), null),
    groups: [
      group("over", "Over the limit", (d) => isOver(d, id)),
      group("within", "Selling, within the limit", (d) => !isOver(d, id) && shareOf(d, id) >= LIGHT_SHARE),
      group("none", "Little or no selling", (d) => !isOver(d, id) && shareOf(d, id) < LIGHT_SHARE),
    ],
    runs: sellingRuns(days, id),
    worst: { total: worst.length, withSelling: worst.filter((d) => shareOf(d, id) >= LIGHT_SHARE).length },
    other: group("none", "All other days", (d) => !isOver(d, id)),
  };
}

/**
 * Plain-English answer to "is this selling moving the price?": what over-limit days looked like against the other
 * days, and how much of the biggest drops that leaves unexplained. The numbers themselves are drawn from `groups`.
 */
export function impactVerdict(i: Impact, name: string): { headline: string; caveat: string } {
  const [over] = i.groups;
  const o = i.other;
  if (over.days < MIN_GROUP_DAYS || o.days < MIN_GROUP_DAYS) {
    return { headline: "Too few over-limit days to tell.", caveat: `${name} sold more than the daily limit on ${over.days} of ${i.days} days.` };
  }
  const worse = o.avgVsBenchmark - over.avgVsBenchmark >= MIN_MOVE_GAP && over.downDays / over.days - o.downDays / o.days >= MIN_DOWN_GAP;
  const without = i.worst.total - i.worst.withSelling;
  return {
    headline: worse ? `The price usually fell when ${name} sold more than the limit.` : `The price did no worse when ${name} sold more than the limit.`,
    caveat: worse && without > 0 ? `It is not the whole story: ${without} of the ${i.worst.total} biggest drops came on days with little or no selling by ${name}.` : "",
  };
}
