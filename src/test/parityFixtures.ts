/**
 * Variants of shapeFixtures for the parity test. `buildFeeds` draws the
 * exchange history and the exchange snapshot independently, so their last
 * totals differ; a real run writes both from the same balances. These variants
 * make them agree, then add one classification event or one relabelled wallet.
 */
import type { ProjectConfig } from "@/lib/projects";
import { addressFor, buildFeeds, EXCHANGES, type Feeds } from "./shapeFixtures";

type CexHistory = { generatedAt: string; entries: Array<{ date: string; exchanges: Record<string, number>; total: number }> };
type Metrics = { holderCount: number; totalBalance: number; retail: { count: number; balance: number } };
type StakingStats = { stakedTotal: number; stakerCount: number; v3?: { deployDate: string } };
type Lite = {
  cex: { overall: { currentBalance: number }; exchanges: Array<{ name: string; currentBalance: number }> };
  views: Record<string, { metrics: Metrics; previousMetrics: Metrics; stakingStats: StakingStats }>;
};
type Recon = {
  categories: Record<string, number>;
  items: Array<{ address: string; category: string; name: string; balance: number; counted: boolean }>;
  circulating: number;
};

/** Before the first history row, so every row measures the staking module. */
const MODULE_AGE_DAYS = 100;

/** The pipeline writes one retail figure under both names: totalBalance is retail.balance, holderCount is retail.count. */
const oneRetailFigure = (m: Metrics): Metrics => ({
  ...m,
  totalBalance: m.retail.balance,
  retail: { ...m.retail, count: m.holderCount },
});

/**
 * The history records staked balances on the module column (stakingV3Balance),
 * so the snapshot carries the matching `v3` block, as the pipeline writes it.
 */
const withModule = (project: ProjectConfig, stats: StakingStats): StakingStats => {
  if (!project.staking?.length) return stats;
  const deployDate = new Date(Date.now() - MODULE_AGE_DAYS * 86_400_000).toISOString().slice(0, 10);
  if (stats.v3) return { ...stats, v3: { ...stats.v3, deployDate } };
  const v3 = { stakerCount: stats.stakerCount, stakedTotal: stats.stakedTotal, deployDate, deployBlock: 1, module: project.staking[0].address };
  return { ...stats, legacy: { stakerCount: 0, stakedTotal: 0 }, v3, stakedInBoth: 0 } as StakingStats;
};

/**
 * Feeds that agree with each other the way one pipeline run's do: the exchange
 * history ends on the snapshot's balances, and retail and staking figures are
 * the ones the history rows carry.
 */
export const consistentFeeds = (project: ProjectConfig): Feeds => {
  const feeds = buildFeeds(project);
  const history = feeds["cex-balance-history.json"] as CexHistory;
  const lite = feeds["holders-lite.json"] as Lite;
  const held = lite.cex.exchanges;
  const views = Object.fromEntries(
    Object.entries(lite.views).map(([key, view]) => [
      key,
      { ...view, metrics: oneRetailFigure(view.metrics), previousMetrics: oneRetailFigure(view.previousMetrics), stakingStats: withModule(project, view.stakingStats) },
    ]),
  );
  const last = history.entries.length - 1;
  const entries = history.entries.map((entry, i) => {
    // The first exchange grows a little each day up to its balance today; the second is flat.
    const exchanges = {
      [EXCHANGES[0]]: held[0].currentBalance * (1 - (last - i) * 0.001),
      [EXCHANGES[1]]: held[1].currentBalance,
    };
    return { date: entry.date, exchanges, total: exchanges[EXCHANGES[0]] + exchanges[EXCHANGES[1]] };
  });
  return { ...feeds, "holders-lite.json": { ...lite, views }, "cex-balance-history.json": { ...history, entries } };
};

/** Days before the newest history row on which the event of `reclassifiedFeeds` falls. */
export const EVENT_AGE_DAYS = 10;

const daysAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

export const eventDay = (): string => daysAgo(EVENT_AGE_DAYS);

/** One reclassification of exchange wallets, `ageDays` before today. */
export const cexReclassifiedFeeds = (project: ProjectConfig, ageDays: number = EVENT_AGE_DAYS): Feeds => ({
  ...consistentFeeds(project),
  "classification-changelog.json": {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    events: [
      {
        id: "parity-cex-relabel",
        date: daysAgo(ageDays),
        type: "cex-relabel",
        summary: "An exchange wallet list was changed.",
        affects: { artifacts: ["cex-balance-history.json"], metrics: ["cexBalance"] },
        backfillStatus: "not-planned",
      },
    ],
  },
});

/**
 * One reclassification that touches retail wallets and retail held, `ageDays`
 * before the newest history row (negative: after it).
 */
export const reclassifiedFeeds = (project: ProjectConfig, ageDays: number = EVENT_AGE_DAYS): Feeds => ({
  ...consistentFeeds(project),
  "classification-changelog.json": {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    events: [
      {
        id: "parity-relabel",
        date: daysAgo(ageDays),
        type: "exclusion-add",
        summary: "A wallet was moved out of retail.",
        affects: { artifacts: ["holders-history.json"], metrics: ["retail.count", "retail.balance"] },
        backfillStatus: "not-planned",
      },
    ],
  },
});

/**
 * Drops the exchange-history rows for the first `days` days of a period of
 * `periodDays`, so the change starts on the day before the period's baseline.
 */
export const withHistoryHole = (feeds: Feeds, periodDays: number, days = 3): Feeds => {
  const history = feeds["cex-balance-history.json"] as CexHistory;
  const day = (date: string) => Date.parse(date.slice(0, 10)) / 86_400_000;
  const baseline = day(history.entries[history.entries.length - 1].date) - periodDays;
  const entries = history.entries.filter((e) => day(e.date) < baseline || day(e.date) >= baseline + days);
  return { ...feeds, "cex-balance-history.json": { ...history, entries } };
};

export const ADDED_EXCHANGE ="Gamma Exchange";
export const DROPPED_EXCHANGE = "Delta Exchange";

/**
 * The history gains one exchange and loses another inside the period: the added
 * one is in the newest 15 rows and the snapshot, the dropped one only in rows
 * before the newest 8.
 */
export const exchangeSetFeeds = (project: ProjectConfig): Feeds => {
  const feeds = consistentFeeds(project);
  const history = feeds["cex-balance-history.json"] as CexHistory;
  const lite = feeds["holders-lite.json"] as Lite;
  const like = lite.cex.exchanges[1];
  const balance = like.currentBalance * 3;
  const entries = history.entries.map((entry, i) => {
    const fromEnd = history.entries.length - 1 - i;
    const exchanges = {
      ...entry.exchanges,
      ...(fromEnd < 15 ? { [ADDED_EXCHANGE]: balance } : {}),
      ...(fromEnd >= 8 ? { [DROPPED_EXCHANGE]: like.currentBalance } : {}),
    };
    return { date: entry.date, exchanges, total: Object.values(exchanges).reduce((a, b) => a + b, 0) };
  });
  const added = { ...like, name: ADDED_EXCHANGE, currentBalance: balance, previousBalance: balance, inflow: 0, outflow: 0, net: 0, wallets: [] };
  const cex = {
    ...lite.cex,
    overall: { ...lite.cex.overall, currentBalance: lite.cex.overall.currentBalance + balance },
    exchanges: [...lite.cex.exchanges, added],
  };
  return { ...feeds, "holders-lite.json": { ...lite, cex }, "cex-balance-history.json": { ...history, entries } };
};

/**
 * The second exchange's wallet is on the exchange list but labelled as the
 * project's own in the supply reconciliation, whose categories count it there.
 */
export const relabelledFeeds = (project: ProjectConfig): Feeds => {
  const feeds = consistentFeeds(project);
  const lite = feeds["holders-lite.json"] as Lite;
  const recon = feeds["supply-reconciliation.json"] as Recon;
  const moved = lite.cex.exchanges[1].currentBalance;
  const kept = lite.cex.overall.currentBalance - moved;
  const category = project.supply?.developerHoldings?.subcategories?.[0]?.category ?? "treasury";
  const categories = {
    ...recon.categories,
    cex: kept,
    [category]: (recon.categories[category] ?? 0) + moved,
    retail: recon.categories.retail + recon.categories.cex - kept - moved,
  };
  const items = [
    ...recon.items.map((item) => (item.category in categories ? { ...item, balance: categories[item.category] } : item)),
    { address: addressFor(project, 51), category, name: "Relabelled wallet", balance: moved, counted: false },
  ];
  return { ...feeds, "supply-reconciliation.json": { ...recon, categories, items } };
};
