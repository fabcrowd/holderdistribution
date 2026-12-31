/**
 * Separate organizations inside one project's developer wallets (ledger config `entities`, optional).
 * Each developer wallet and the bot cluster name their organization, so the report can say who sold,
 * and a transfer from one organization to another is a payment instead of an internal shuffle. Pure: no I/O.
 */
import { addr, ZERO_EVM } from "./config.js";

/**
 * Bring stored events in line with the current config: wallet labels, organization payments, and moves that are
 * really bridging (`venues.zeroAddress` = label for mints and burns; `venues.bridges` for stablecoins).
 * Runs on every report, so a config change also corrects events that an earlier run classified.
 */
export function relabelEvents(events, cfg, types) {
  const wallets = new Map((cfg.developerWallets ?? []).map((w) => [addr(w.address), w]));
  const bridges = new Map(Object.entries(cfg.venues?.bridges ?? {}).map(([a, l]) => [addr(a), l]));
  const zeroLabel = cfg.venues?.zeroAddress ?? null;
  const as = (e, type, extra) => ({ ...e, type, internal: types[type]?.internal === true, headline: types[type]?.headline === true, ...extra });
  return events.map((ev) => {
    const w = wallets.get(ev.wallet);
    const c = wallets.get(ev.counterparty);
    const e = { ...ev, walletLabel: w?.label ?? ev.walletLabel, ...(c ? { counterpartyLabel: c.label } : {}) };
    if (w && c && cfg.entities && w.entity !== c.entity) {
      const name = (id) => cfg.entities.find((x) => x.id === id).label;
      return as(e, "entity_payment", { reason: `${w.label} belongs to ${name(w.entity)} and ${c.label} to ${name(c.entity)}, which are separate organizations.` });
    }
    const bridge = ev.counterparty === ZERO_EVM ? zeroLabel : ev.asset === "stable" ? bridges.get(ev.counterparty) : null;
    if (!bridge) return e;
    // The arriving side of a token bridge stays a receipt, so the bridged amount is counted once (on the way out).
    if (ev.asset === "token" && ev.direction === "in") return { ...e, counterpartyLabel: bridge };
    return as(e, ev.asset === "stable" ? "stable_bridge" : "bridge", { counterpartyLabel: bridge, reason: `Counterparty is "${bridge}": the same owner's funds changing chain or token version.` });
  });
}

const inRange = ({ fromSec, toSec }) => (e) => e.time >= fromSec && e.time <= toSec;
const total = (xs) => Math.round(xs.reduce((s, e) => s + (e.amount || 0), 0));

/** What each organization sold in the window: its own DEX sales and exchange deposits, plus its selling bots. */
export function entitySelling(events, bots, cfg, range, priceOn = () => null) {
  const owner = new Map((cfg.developerWallets ?? []).map((w) => [addr(w.address), w.entity]));
  return cfg.entities.map(({ id, label }) => {
    const mine = events.filter(inRange(range)).filter((e) => owner.get(e.wallet) === id);
    const botRows = cfg.botCluster?.entity === id ? bots.filter(inRange(range)).filter((b) => b.devShare > 0) : [];
    const sales = mine.filter((e) => e.headline);
    const dex = total(sales.filter((e) => e.type === "dex_sell"));
    const cex = total(sales.filter((e) => e.type === "cex_deposit"));
    const bot = Math.round(botRows.reduce((s, b) => s + b.amount * b.devShare, 0));
    const usd = Math.round([...sales.map((e) => [e.date, e.amount]), ...botRows.map((b) => [b.date, b.amount * b.devShare])].reduce((s, [date, amount]) => s + amount * (priceOn(date) ?? 0), 0));
    return { id, label, sold: { dex, cex, bot, total: dex + cex + bot, usd }, sales: sales.length + botRows.length, sellDays: new Set([...sales, ...botRows].map((e) => e.date)).size };
  });
}

/** Transfers between organizations in the window, one row per direction. */
export function entityPayments(events, cfg, range, priceOn = () => null) {
  const owner = new Map((cfg.developerWallets ?? []).map((w) => [addr(w.address), w.entity]));
  const rows = events.filter(inRange(range)).filter((e) => e.type === "entity_payment");
  return cfg.entities.flatMap((from) => cfg.entities.map((to) => {
    const pair = rows.filter((e) => owner.get(e.wallet) === from.id && owner.get(e.counterparty) === to.id);
    return { from: from.id, to: to.id, count: pair.length, token: total(pair.filter((e) => e.asset === "token")), stable: total(pair.filter((e) => e.asset === "stable")), usd: pair.some((e) => e.asset === "token" && priceOn(e.date) === null) ? null : Math.round(pair.reduce((s, e) => s + e.amount * (e.asset === "stable" ? 1 : priceOn(e.date)), 0)) };
  })).filter((p) => p.count > 0);
}

/** Every transfer between organizations in the report, newest first: what was sent, and its USD value that day. */
export function paymentRows(events, cfg, priceOn = () => null) {
  const owner = new Map((cfg.developerWallets ?? []).map((w) => [addr(w.address), w.entity]));
  return events.filter((e) => e.type === "entity_payment").map((e) => ({ date: e.date, time: e.time, from: owner.get(e.wallet), to: owner.get(e.counterparty), asset: e.asset, symbol: e.symbol, amount: e.amount, usd: e.asset === "stable" ? Math.round(e.amount) : priceOn(e.date) === null ? null : Math.round(e.amount * priceOn(e.date)), chain: e.chain, hash: e.hash }));
}

/** Plain-English lines for one window. */
export function entityHeadlines(win, s, cfg, { ticker, fmt }) {
  const name = (id) => cfg.entities.find((x) => x.id === id).label;
  return [
    ...s.entities.map((e) => (e.sold.total ? `${e.label} sold ${fmt(e.sold.total)} ${ticker} in the last ${win}.` : `${e.label} sold no ${ticker} in the last ${win}.`)),
    ...s.entityPayments.map((p) => `${name(p.from)} paid ${name(p.to)} ${[p.token && `${fmt(p.token)} ${ticker}`, p.stable && `$${fmt(p.stable)}`].filter(Boolean).join(" and ")}. This is a payment, not a sale.`),
  ];
}
