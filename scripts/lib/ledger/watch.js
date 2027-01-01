/**
 * Outside wallets worth following next to the organizations (ledger config `watch`, optional): scanned like developer
 * wallets, reported apart, and never counted as any organization's selling.
 */
import { classifyTransfer } from "./classify.js";
import { addr, buildLedgerIndex } from "./config.js";

/** Classifies transfers from the watched wallets' side; a developer wallet on the other side is named with its organization. */
export function watchClassifier(cfg, { project, root, types }) {
  const ix = buildLedgerIndex({ ...cfg, developerWallets: cfg.watch.wallets, botCluster: null }, { project, root });
  const org = new Map(cfg.developerWallets.map((w) => [addr(w.address), w]));
  return (t) => {
    const e = classifyTransfer(t, ix, types);
    const other = e && org.get(e.counterparty);
    return other ? { ...e, type: e.direction === "in" ? "receive" : "transfer_out", headline: false, counterpartyLabel: other.label, counterpartyEntity: other.entity ?? null } : e;
  };
}

/** Days a watched wallet's rows are kept: longer than the ledger's history, so a transfer and its return stay side by side. */
export const WATCH_HISTORY_DAYS = 3650;

/**
 * One row per watched wallet: what went to `entity`, what came back, and what was sold or moved on since the first
 * dealing, or since `from` (unix seconds: where reading started) when that is later; `soldSince` says which day.
 * `sent` (config) lists transfers to the organization from before the ledger's history.
 */
export function watchReport(cfg, events, { entity, holdings, from = 0 }) {
  return {
    title: cfg.watch.title,
    note: cfg.watch.note,
    entity,
    wallets: cfg.watch.wallets.map((w) => {
      const a = addr(w.address);
      const mine = events.filter((e) => e.wallet === a && e.asset === "token").sort((x, y) => x.time - y.time);
      const sum = (list) => Math.round(list.reduce((s, e) => s + e.amount, 0));
      const withOrg = mine.filter((e) => e.counterpartyEntity === entity);
      const back = withOrg.filter((e) => e.direction === "in");
      const since = Math.max(from, w.sent ? Date.parse(w.sent[0].date) / 1000 : withOrg[0]?.time ?? 0);
      // What came back in the same transaction was not sold or moved (a swap of token versions, a refund).
      const returned = new Map();
      for (const e of mine) if (e.direction === "in") returned.set(e.hash, (returned.get(e.hash) ?? 0) + e.amount);
      const out = mine.filter((e) => e.direction === "out" && e.time >= since && e.counterpartyEntity !== entity).map((e) => {
        const refund = Math.min(e.amount, returned.get(e.hash) ?? 0);
        if (refund) returned.set(e.hash, returned.get(e.hash) - refund);
        return { ...e, amount: e.amount - refund };
      });
      const biggest = back.reduce((x, y) => (y.amount > (x?.amount ?? 0) ? y : x), null);
      return {
        address: a,
        chain: (withOrg.at(-1) ?? mine.at(-1))?.chain ?? w.chains[0],
        sent: sum(withOrg.filter((e) => e.direction === "out")) + sum(w.sent ?? []),
        back: sum(back),
        backDate: biggest ? new Date(biggest.time * 1000).toISOString().slice(0, 10) : null,
        soldSince: new Date(since * 1000).toISOString().slice(0, 10),
        sold: sum(out.filter((e) => e.headline)),
        moved: sum(out.filter((e) => !e.headline)),
        holds: holdings ? holdings.wallets.filter((h) => h.address === a).reduce((s, h) => s + h.amount, 0) : null,
      };
    }),
  };
}
