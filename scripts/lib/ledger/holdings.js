/**
 * TEL each organization's tracked wallets hold right now: what could still be sold. Reads every token generation on
 * every ledger chain, plus chains where the token is the native coin (ledger config `nativeChains`: { key, label, url }).
 * One failed read fails the whole snapshot, so a total is never silently short; the caller keeps the previous one.
 */
import { addr } from "./config.js";

const balanceOf = (a) => `0x70a08231${addr(a).slice(2).padStart(64, "0")}`;
/** Base units to whole tokens; the integer part is exact, two decimals are enough here. */
const toTokens = (hex, decimals) => Number((BigInt(hex === "0x" ? 0 : hex) * 100n) / 10n ** BigInt(decimals)) / 100;

/**
 * @param {object} p
 * @param {object} p.cfg         ledger config
 * @param {object} p.chainMap    chain key -> project chain config (tokens)
 * @param {(chain:string)=>string[]} p.urlsFor
 * @param {(url:string, method:string, params:any[])=>Promise<any>} p.rpc
 */
export async function readHoldings({ cfg, chainMap, urlsFor, rpc, nowSec }) {
  const owners = [...cfg.developerWallets.map((w) => ({ address: addr(w.address), label: w.label, entity: w.entity })), ...(cfg.botCluster?.addresses ?? []).map((a) => ({ address: addr(a), label: "Selling bots", entity: cfg.botCluster.entity })), ...(cfg.watch?.wallets ?? []).map((w) => ({ address: addr(w.address), label: "Watched", entity: null }))];
  const call = async (urls, method, params) => {
    let last;
    for (const u of urls) try { return await rpc(u, method, params); } catch (err) { last = err; }
    throw last ?? new Error("no RPC");
  };
  const places = [
    ...cfg.chains.map((key) => ({ key, read: async (a) => {
      let sum = 0;
      for (const t of Object.values(chainMap[key].tokens)) sum += toTokens(await call(urlsFor(key), "eth_call", [{ to: t.address, data: balanceOf(a) }, "latest"]), t.decimals);
      return sum;
    } })),
    ...(cfg.nativeChains ?? []).map((c) => ({ key: c.key, read: async (a) => toTokens(await call([c.url], "eth_getBalance", [a, "latest"]), 18) })),
  ];
  // Chains side by side, wallets one after another, so no public endpoint gets a burst.
  const rows = await Promise.all(places.map(async (p) => {
    const out = [];
    for (const o of owners) {
      const amount = Math.round(await p.read(o.address));
      if (amount > 0) out.push({ ...o, chain: p.key, amount });
    }
    return out;
  }));
  return { asOf: new Date(nowSec * 1000).toISOString(), wallets: rows.flat() };
}

/** [{ id, total, wallets: [{ label, amount }] }], largest first, one row per wallet label across chains. */
export function entityHoldings(snapshot, entities) {
  return entities.map(({ id }) => {
    const by = new Map();
    for (const w of snapshot.wallets) if (w.entity === id) by.set(w.label, (by.get(w.label) ?? 0) + w.amount);
    const wallets = [...by].map(([label, amount]) => ({ label, amount })).sort((a, b) => b.amount - a.amount);
    return { id, total: wallets.reduce((s, w) => s + w.amount, 0), wallets };
  });
}
