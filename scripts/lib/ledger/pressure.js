/**
 * Daily selling pressure for whoever advises on spending the token: what the tracked groups sold each day and where,
 * next to price, volume per venue and what the market can absorb. Built inside buildLedgerReport from rows it already
 * has, plus the trading venues (tradingVenues.js) and the public exchange-flow feed. Gated with the rest of the ledger.
 */
import { addr } from "./config.js";

/** Venue id for everything that is not a DEX on one of the chains. */
export const EXCHANGES = "exchanges";
/** Group id of the watched outside wallets. */
export const WATCHED = "watched";
/** Days in the report. */
const DAYS = 90;

const round = (v) => Math.round(v);

/**
 * @param {object} p
 * @param {object[]} p.days          sellingDays(): market days with `sold` per organization
 * @param {object[]} p.events        relabelled developer-wallet events
 * @param {object[]} p.bots          bot sales with `devShare`
 * @param {object[]} p.watchEvents   classified rows of the watched wallets
 * @param {object|null} p.venues     mergeTradingVenues() state
 * @param {{ date:string, in:number, out:number }[]} [p.flows]  all holders' transfers to and from exchange wallets per day
 * @param {object|null} p.holdings   readHoldings() snapshot
 * @param {Record<string,string>} [p.chainLabels]
 */
export function pressureReport({ cfg, days, events, bots, watchEvents = [], venues = null, flows = [], holdings = null, chainLabels = {} }) {
  const owner = new Map((cfg.developerWallets ?? []).map((w) => [addr(w.address), w.entity]));
  const groups = [...cfg.entities.map((e) => ({ id: e.id, label: e.label })), ...(cfg.watch ? [{ id: WATCHED, label: cfg.watch.label ?? "Watched wallets" }] : [])];
  const at = new Map(); // date -> venue -> tokens sold there by every group
  const watched = new Map(); // date -> tokens sold by the watched wallets
  const sellAt = (date, venue, amount) => {
    const d = at.get(date) ?? {};
    d[venue] = (d[venue] ?? 0) + amount;
    at.set(date, d);
  };
  const venueOf = (e) => (e.type === "cex_deposit" ? EXCHANGES : e.chain);
  for (const e of events) if (e.headline && owner.has(e.wallet)) sellAt(e.date, venueOf(e), e.amount);
  for (const b of bots) sellAt(b.date, b.chain, b.amount * b.devShare);
  for (const e of watchEvents) {
    if (!e.headline || e.asset !== "token" || e.direction !== "out") continue;
    sellAt(e.date, venueOf(e), e.amount);
    watched.set(e.date, (watched.get(e.date) ?? 0) + e.amount);
  }
  const flowOn = new Map(flows.map((f) => [f.date, f]));
  const chains = Object.keys(cfg.market.pools?.networks ?? {});
  const state = new Map((venues?.chains ?? []).map((c) => [c.chain, c]));
  // A chain whose pools were never read would count as no trading, and its volume would land on the exchanges.
  const covered = chains.length > 0 && chains.every((c) => state.has(c));

  const rows = days.slice(-DAYS).map((d) => {
    const price = (d.open + d.close) / 2;
    const sold = { ...d.sold, ...(cfg.watch ? { [WATCHED]: round(watched.get(d.date) ?? 0) } : {}) };
    const total = Object.values(sold).reduce((s, v) => s + v, 0);
    const dex = covered ? venues.days?.[d.date] ?? null : null;
    const dexUsd = dex ? chains.reduce((s, c) => s + (dex[c] ?? 0), 0) : null;
    const flow = flowOn.get(d.date);
    return {
      date: d.date,
      complete: d.complete,
      close: d.close,
      change: d.change,
      benchmarkChange: d.benchmarkChange,
      volumeUsd: d.volume,
      sold,
      soldUsd: round(total * price),
      share: d.volume ? (total * price) / d.volume : null,
      soldAt: Object.fromEntries(Object.entries(at.get(d.date) ?? {}).map(([k, v]) => [k, round(v)])),
      // Exchanges: all trading minus what the pools did. CoinGecko leaves some pools out, so this cannot go below zero.
      venueUsd: dex && d.volume !== null ? { ...Object.fromEntries(chains.map((c) => [c, dex[c] ?? 0])), [EXCHANGES]: Math.max(0, d.volume - dexUsd) } : null,
      toExchanges: flow ? round(flow.in - flow.out) : null,
    };
  });

  const done = rows.filter((r) => r.complete);
  const last30 = done.slice(-30);
  const avg = (list, pick) => (list.length ? list.reduce((s, r) => s + pick(r), 0) / list.length : null);
  const withVenues = last30.filter((r) => r.venueUsd);
  const price = done.at(-1)?.close ?? null;
  const venueRow = (id, label, extra) => {
    const sold30 = round(last30.reduce((s, r) => s + (r.soldAt[id] ?? 0), 0));
    const volume30 = withVenues.reduce((s, r) => s + r.venueUsd[id], 0);
    const soldUsd = withVenues.reduce((s, r) => s + (r.soldAt[id] ?? 0) * r.close, 0);
    return { id, label, ...extra, latestUsd: done.at(-1)?.venueUsd?.[id] ?? null, avg30Usd: withVenues.length ? round(volume30 / withVenues.length) : null, sold30, soldShare30: volume30 > 0 ? soldUsd / volume30 : null };
  };
  const exchanges = venues?.exchanges ?? [];
  const depth = (key) => round(exchanges.filter((e) => !e.flagged).reduce((s, e) => s + (e[key] ?? 0), 0));
  const held = (pick) => round((holdings?.wallets ?? []).filter(pick).reduce((s, w) => s + w.amount, 0));
  const watchedSet = new Set((cfg.watch?.wallets ?? []).map((w) => addr(w.address)));

  return {
    asOf: venues?.asOf ?? null,
    groups,
    days: rows,
    price,
    avgVolumeUsd: avg(last30.filter((r) => r.volumeUsd !== null), (r) => r.volumeUsd),
    venues: venues ? [
      ...chains.map((c) => venueRow(c, `${chainLabels[c] ?? c} DEX`, { kind: "dex", liquidityUsd: state.get(c)?.liquidityUsd ?? null, pools: state.get(c)?.pools ?? [] })),
      venueRow(EXCHANGES, "Exchanges", { kind: "cex", liquidityUsd: null, pools: [] }),
    ] : [],
    exchanges: exchanges.slice(0, 10),
    depth: exchanges.length ? { down: depth("depthDown"), up: depth("depthUp") } : null,
    liquidityUsd: venues ? round(venues.chains.reduce((s, c) => s + c.liquidityUsd, 0)) : null,
    // Tokens in the hands of the groups, most likely seller first as configured.
    holders: holdings ? [
      ...cfg.entities.map((e) => ({ id: e.id, label: e.label, amount: held((w) => w.entity === e.id) })),
      ...(cfg.watch ? [{ id: WATCHED, label: cfg.watch.label ?? "Watched wallets", amount: held((w) => watchedSet.has(w.address)) }] : []),
    ] : [],
  };
}

/**
 * The private count of the supply and the plan behind it (ledger config `network.plan`): what exists on top of the
 * original supply, what is still to come, and the assumptions the plan rests on, each next to today's number.
 * @param {object} network   ledger config `network`
 * @param {object} state     readNetwork() state; `state.upgraded` is the log of upgraded tokens per day
 * @param {object} p
 * @param {number|null} p.price      latest price
 * @param {number|null} p.upgraded   old tokens swapped for the new one so far (supply-reconciliation.json)
 */
export function supplyPlan(network, state, { issued, price = null, upgraded = null }) {
  const plan = network.plan;
  const log = Object.entries(state.upgraded ?? {}).sort(([a], [b]) => (a < b ? -1 : 1));
  const weekAgo = log.filter(([date]) => Date.parse(log.at(-1)[0]) - Date.parse(date) >= 7 * 86_400_000).at(-1);
  const coming = plan.parts.filter((p) => !p.done);
  const planned = coming.reduce((s, p) => s + p.amount, 0);
  const budget = plan.budget ?? null;
  return {
    title: plan.title,
    url: plan.url ?? null,
    original: network.supply,
    issued,
    total: network.supply + issued,
    planned,
    totalAfter: network.supply + issued + planned,
    parts: plan.parts,
    schedule: plan.schedule ?? [],
    upgrade: upgraded === null ? null : {
      done: upgraded,
      limit: plan.upgradeLimit,
      room: plan.upgradeLimit - upgraded,
      left: network.supply - upgraded,
      perDay: weekAgo ? (upgraded - weekAgo[1]) / ((Date.parse(log.at(-1)[0]) - Date.parse(weekAgo[0])) / 86_400_000) : null,
      settles: plan.settles ?? null,
    },
    price: price === null || !plan.price ? null : { plan: plan.price, now: price, change: price / plan.price - 1 },
    budget: budget && price ? { ...budget, tokenNow: budget.usd / price } : budget,
  };
}
