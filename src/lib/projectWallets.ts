/**
 * Types + pure helpers for the gated Developer wallets view
 * (src/components/projectWallets/ProjectWalletsView.tsx). The report is
 * data/<slug>/ledger/ledger.json from scripts/build-ledger.js, served only by
 * the forensics gate ("project-ledger"). See docs/LEDGER.md.
 */
import type { MarketDay } from "@/lib/sellingImpact";
import type { LimitLog } from "@/lib/sellingLimit";
import type { TxTypeInfo } from "@/lib/txTypes";
import type { RangeId } from "@/lib/period";

export const LEDGER_WINDOWS = ["24h", "72h", "30d", "90d"] as const;
export type LedgerWindow = (typeof LEDGER_WINDOWS)[number];
export const DEFAULT_LEDGER_WINDOW: LedgerWindow = "30d";

export type LedgerEvent = {
  chain: string;
  hash: string;
  time: number;
  date: string;
  type: string;
  direction: "in" | "out";
  wallet: string;
  walletLabel: string;
  counterparty: string;
  counterpartyLabel: string | null;
  asset: "token" | "stable";
  symbol: string;
  amount: number;
  reason: string;
  internal?: boolean;
  headline?: boolean;
};

export type EntitySelling = { id: string; label: string; sold: { dex: number; cex: number; bot: number; total: number; usd?: number }; sales: number; sellDays: number };
export type EntityPayment = { from: string; to: string; count: number; token: number; stable: number; usd?: number | null };
export type PaymentRow = { date: string; time: number; from: string; to: string; asset: "token" | "stable"; symbol: string; amount: number; usd: number | null; chain: string; hash: string };

type Destination = { address: string; label: string | null; asset: string; symbol: string; type: string; count: number; amount: number; lastHash: string | null; lastTime: number };

export type WindowSummary = {
  from: string;
  to: string;
  devSold: { dex: number; cex: number; botDevShare: number; total: number };
  sellCount: number;
  botSaleCount: number;
  botSold: number;
  sellDays: number;
  internal: { count: number; amount: number };
  received: number;
  payments: {
    stableOut: number;
    stableOutCount: number;
    stableIn: number;
    stableInCount: number;
    bySymbol: Record<string, number>;
    topStableRecipients: Destination[];
    topTokenDestinations: Destination[];
  };
  byType: Record<string, { count: number; amount: number }>;
  /** Only for projects whose ledger config lists separate organizations (`entities`). */
  entities?: EntitySelling[];
  entityPayments?: EntityPayment[];
};

export type PressureDay = {
  date: string;
  complete: boolean;
  close: number;
  change: number;
  benchmarkChange: number | null;
  volumeUsd: number | null;
  sold: Record<string, number>;
  soldUsd: number;
  share: number | null;
  soldAt: Record<string, number>;
  venueUsd: Record<string, number> | null;
  toExchanges: number | null;
};
export type Pressure = {
  asOf: string | null;
  groups: { id: string; label: string }[];
  days: PressureDay[];
  price: number | null;
  avgVolumeUsd: number | null;
  venues: { id: string; label: string; kind: "dex" | "cex"; liquidityUsd: number | null; pools: { name: string; dex: string | null; liquidityUsd: number; volume24hUsd: number }[]; latestUsd: number | null; avg30Usd: number | null; sold30: number; soldShare30: number | null }[];
  exchanges: { exchange: string; pair: string; volumeUsd: number; spread: number | null; depthUp: number | null; depthDown: number | null; flagged: boolean }[];
  depth: { down: number; up: number } | null;
  liquidityUsd: number | null;
  holders: { id: string; label: string; amount: number }[];
};

export type LedgerPattern = { kind: string; wallet: string; walletLabel: string; count: number; description: string; sampleHashes: string[] };

export type LedgerReport = {
  version: 1;
  slug: string;
  name: string;
  ticker: string;
  generated: string;
  windows: LedgerWindow[];
  defaultWindow: LedgerWindow;
  historyDays: number;
  rule: string;
  entities?: { id: string; label: string; note?: string }[] | null;
  /** Every transfer between organizations in the history window. */
  payments?: PaymentRow[];
  /** Price, volume and selling per day (ledger config `market`). */
  market?: { benchmarkLabel: string; focusEntity: string; days: MarketDay[] } | null;
  /** Daily selling limit and the permanent record against it (ledger config `market.limit`). */
  limits?: LimitLog | null;
  /** Supply and bridge of the token's own network (scripts/lib/ledger/network.js). */
  network?: {
    label: string;
    asOf: string;
    released: number;
    atLaunch: number;
    bridgedOut: number;
    bridgedIn: number;
    netOut: number;
    onNetwork: number;
    reserve: number;
    chains: { chain: string; out: number; in: number }[];
    daily: { date: string; out: number; in: number }[];
    releases: { date: string; to: string; label: string | null; amount: number; hash: string }[];
    largest: { date: string; out: boolean; chain: string; address: string; label: string | null; amount: number; hash: string }[];
    checks: { key: string; label: string; expected: number; actual: number; ok: boolean }[];
    /** The private count of the supply and the plan behind it (supplyPlan() in scripts/lib/ledger/pressure.js). */
    plan?: {
      title: string;
      url: string | null;
      original: number;
      issued: number;
      total: number;
      planned: number;
      totalAfter: number;
      parts: { label: string; entity?: string; amount: number; done?: boolean }[];
      schedule: { year: number; amount: number }[];
      upgrade: { done: number; limit: number; room: number; left: number; perDay: number | null; settles: string | null } | null;
      price: { plan: number; now: number; change: number } | null;
      budget: { year: number; label: string; usd: number; token: number; incentives?: number; tokenNow?: number } | null;
    };
    /** What is above the fixed supply on the other networks, by who got it. Missing until the first refresh that writes it. */
    over?: {
      supply: number;
      amount: number;
      rows: { kind: "source" | "recipient"; address: string; label: string | null; amount: number; sold: number | null; holds: number | null; date: string | null }[];
      sold: number;
      small: number;
      others: number;
      onNetwork: { label: string; entity: string | null; amount: number }[];
    };
  };
  /** Tokens each organization's tracked wallets hold (scripts/lib/ledger/holdings.js). */
  holdings?: { asOf: string; entities: { id: string; total: number; wallets: { label: string; amount: number }[] }[] } | null;
  /** Outside wallets followed next to the organizations (scripts/lib/ledger/watch.js); never part of any selling total. */
  watch?: { title: string; note: string; entity: string; wallets: { address: string; chain: string; sent: number; back: number; backDate: string | null; soldSince: string; sold: number; moved: number; holds: number | null }[] };
  /** Daily selling pressure: who sold, where, and what the market can absorb (scripts/lib/ledger/pressure.js). */
  pressure?: Pressure;
  /** One-off agreements between the organizations, entered by hand in the ledger config. */
  deals?: { date: string; from: string; to: string; amount: number; symbol: string; usd?: number; title: string; note?: string; url?: string }[];
  txTypes: Record<string, TxTypeInfo>;
  coverage: Record<string, { status?: string; [k: string]: unknown }>;
  crossCheck: unknown;
  botCluster: null | {
    label: string;
    chain: string;
    addresses: string[];
    devShare: number;
    entity?: string | null;
    evidence: unknown[];
    windows: Record<string, { sold: number; sales: number; devShare: number }>;
    recentSales: { hash: string; time: number; amount: number; venue?: string }[];
  };
  byWindow: Partial<Record<LedgerWindow, WindowSummary>>;
  headlines: Partial<Record<LedgerWindow, string[]>>;
  developerWallets: {
    address: string;
    label: string;
    group: string | null;
    entityClass: string | null;
    entity?: string | null;
    chains: string[];
    windows: Partial<Record<LedgerWindow, { sold: number; stableOut: number; internal: number; txs: number }>>;
    lastActivity: string | null;
  }[];
  daily: ({ date: string; devSold: number; botSold: number; botDevShare: number } & Record<string, number | string>)[];
  patterns: LedgerPattern[];
  events: LedgerEvent[];
  eventsTruncated: boolean;
};

export type BotProceedsReport = {
  version: 1;
  slug: string;
  generated: string;
  status: string;
  rule?: string;
  evidence?: { summary: string; devShare: number; funding: { source: string; label: string; address: string | null; amount: number; txs: string[]; counted: boolean }[] };
  detection?: { rule?: string; candidates: { chain: string; address: string; label: string | null; fundings: number; amount: number; funders: string[]; shareOfOutflow: number; sampleHashes: string[]; reason: string }[] };
  summary?: { salesTraced: number; tokenSold: number; tokenSoldDevShare: number; byAsset: Record<string, { proceeds: number; devAttributed: number; sales: number }>; destinations: { kind?: string; label?: string; amount: number; devAttributed: number; symbol: string; sampleHashes: string[] }[] };
};

const WINDOW_DAYS: Record<LedgerWindow, number> = { "24h": 1, "72h": 3, "30d": 30, "90d": 90 };

const WINDOW_FOR_RANGE: Record<RangeId, LedgerWindow> = { "1d": "24h", "7d": "30d", "30d": "30d", "90d": "90d", ytd: "90d", "1y": "90d" };

/** Page range -> the ledger window that covers it best; anything over 90 days -> 90d. */
export function windowForRange(rangeId: RangeId | null | undefined): LedgerWindow {
  return rangeId ? WINDOW_FOR_RANGE[rangeId] : DEFAULT_LEDGER_WINDOW;
}

export const windowDays = (w: LedgerWindow) => WINDOW_DAYS[w];

export type FlowEdge = { key: string; label: string; amount: number; kind: "sell" | "payment" | "move" | "internal"; tip: string };

/** Flow map edges out of the developer wallets for one window, biggest first; zero edges dropped. */
export function flowEdges(s: WindowSummary | undefined, ticker: string): FlowEdge[] {
  if (!s) return [];
  const by = (t: string) => s.byType?.[t]?.amount ?? 0;
  const org = !!s.entities;
  const edges: FlowEdge[] = [
    { key: "dex", label: "DEX sales", amount: s.devSold.dex, kind: "sell", tip: `${ticker} swapped on a DEX by a developer wallet.` },
    { key: "cex", label: "Exchange deposits", amount: s.devSold.cex, kind: "sell", tip: `${ticker} sent to an exchange deposit or hot wallet.` },
    { key: "bot", label: org ? "Sold by selling bots" : "Bot cluster (dev share)", amount: s.devSold.botDevShare, kind: "sell", tip: "Only the developer-funded share of the bot cluster's sales counts." },
    { key: "transfer_out", label: "Other wallets", amount: by("transfer_out"), kind: "move", tip: `${ticker} sent to an unlabelled wallet (not counted as selling).` },
    { key: "bridge", label: "Bridges", amount: by("bridge"), kind: "move", tip: "Moved to another chain." },
    { key: "custody", label: "Custody / escrow", amount: by("custody"), kind: "move", tip: "BitGo / Anchorage and escrow contracts: custody, not a sale." },
    { key: "staking", label: "Staking", amount: by("staking"), kind: "move", tip: "Staking and reward contracts." },
    { key: "bot_funding", label: org ? "Moved to selling bots" : "Bot funding", amount: by("bot_funding"), kind: "move", tip: "Developer wallets funding the bot cluster (its sales count pro-rata)." },
    { key: "entity_payment", label: "Paid to the other organization", amount: (s.entityPayments ?? []).reduce((n, p) => n + p.token, 0), kind: "payment", tip: "Payments from one organization to another. Not a sale." },
    { key: "internal", label: org ? "Same organization" : "Internal shuffles", amount: s.internal.amount, kind: "internal", tip: "Between developer wallets: noted, never counted." },
  ];
  return edges.filter((e) => e.amount > 0).sort((a, b) => b.amount - a.amount);
}

/** "How often": sale days / window days, as a short phrase. */
export function sellFrequency(s: WindowSummary | undefined, w: LedgerWindow): string {
  if (!s || (s.sellCount === 0 && s.botSaleCount === 0)) return "No selling";
  const days = WINDOW_DAYS[w];
  return `${s.sellDays} of ${days} day${days === 1 ? "" : "s"}`;
}

export const eventsInWindow = (events: LedgerEvent[], w: LedgerWindow, nowSec: number): LedgerEvent[] =>
  events.filter((e) => e.time >= nowSec - WINDOW_DAYS[w] * 86400);

export const dailyInWindow = (daily: LedgerReport["daily"], w: LedgerWindow) => daily.slice(-WINDOW_DAYS[w]);

/** The Supply view shows the Developer wallets tab (#supply/project-wallets) for flagged projects only. */
export const showsProjectWallets = (cfg: { capabilities?: { projectWallets?: boolean } } | null | undefined): boolean => cfg?.capabilities?.projectWallets === true;
