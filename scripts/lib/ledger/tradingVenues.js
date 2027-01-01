/**
 * Where the token trades (ledger config `market.pools`, optional): DEX pools per chain from GeckoTerminal (money in the
 * pools, and volume per UTC day) and each exchange's 24h volume, spread and 2% depth from CoinGecko tickers.
 * Both APIs are keyless and allow only a few calls a minute, so calls are spaced out and a refusal is retried after a minute.
 */
const GT = "https://api.geckoterminal.com/api/v2";
const CG = "https://api.coingecko.com/api/v3";
/** Days of venue history kept in the ledger checkpoint. */
export const VENUE_HISTORY_DAYS = 400;
/** Pools per chain whose daily volume is read; the rest of a chain's pools trade too little to matter. */
const TOP_POOLS = 3;

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const isoDay = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);
const isAddress = (s) => /^0x[0-9a-f]{40}$/i.test(String(s ?? ""));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** GeckoTerminal `/tokens/<address>/pools` body -> pools. */
export function parsePools(body) {
  return (body?.data ?? []).map((p) => ({
    address: p.attributes.address,
    name: p.attributes.name,
    dex: p.relationships?.dex?.data?.id ?? null,
    liquidityUsd: num(p.attributes.reserve_in_usd),
    volume24hUsd: num(p.attributes.volume_usd?.h24),
  }));
}

/** GeckoTerminal `/pools/<address>/ohlcv/day` body -> Map(UTC date -> USD volume). */
export function parseOhlcv(body) {
  return new Map((body?.data?.attributes?.ohlcv_list ?? []).map((row) => [isoDay(row[0]), num(row[5])]));
}

/**
 * CoinGecko `/coins/<id>/tickers` body -> one row per exchange market. Pairs quoted by contract address are DEX pools,
 * which the pool reader already covers, so they are left out. `flagged`: CoinGecko marks the market as an outlier or stale.
 */
export function parseTickers(body) {
  return (body?.tickers ?? [])
    .filter((t) => !isAddress(t.base) && !isAddress(t.target))
    .map((t) => ({
      exchange: t.market?.name ?? "Unknown",
      pair: `${t.base}/${t.target}`,
      volumeUsd: num(t.converted_volume?.usd),
      spread: t.bid_ask_spread_percentage == null ? null : num(t.bid_ask_spread_percentage) / 100,
      depthUp: t.cost_to_move_up_usd == null ? null : num(t.cost_to_move_up_usd),
      depthDown: t.cost_to_move_down_usd == null ? null : num(t.cost_to_move_down_usd),
      flagged: Boolean(t.is_anomaly || t.is_stale),
    }));
}

/**
 * One reading of every venue. A chain whose pools cannot be read is left out (the caller keeps its earlier days);
 * throws only when nothing at all could be read.
 * @param {object} p
 * @param {{ networks: Record<string,string> }} p.pools  chain key -> GeckoTerminal network id
 * @param {Record<string,string[]>} p.tokens             chain key -> token contract addresses (every generation)
 * @param {string[]} p.tickerIds                         CoinGecko coin ids
 * @param {number} [p.budgetMs]                          no new call starts after this long
 */
export async function readTradingVenues({ pools, tokens, tickerIds = [], nowSec, fetchImpl = globalThis.fetch, pauseMs = 6500, retryMs = 65_000, budgetMs = 300_000, logger = console }) {
  let calls = 0;
  const started = Date.now();
  // The whole reading has a time budget, so refusals cannot hold up the ledger run: what is left is read next time.
  const get = async (url) => {
    if (calls++) await sleep(pauseMs);
    for (let attempt = 0; ; attempt++) {
      if (Date.now() - started > budgetMs) throw new Error("time budget used");
      const res = await fetchImpl(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(25_000) });
      if (res.ok) return res.json();
      if (res.status !== 429 || attempt >= 1) throw new Error(`${new URL(url).host}: HTTP ${res.status}`);
      await sleep(retryMs);
    }
  };
  const chains = [];
  const days = {};
  for (const [chain, network] of Object.entries(pools.networks)) {
    try {
      const found = new Map();
      for (const token of tokens[chain] ?? []) for (const p of parsePools(await get(`${GT}/networks/${network}/tokens/${token}/pools?page=1`))) found.set(p.address, p);
      const list = [...found.values()].sort((a, b) => b.volume24hUsd - a.volume24hUsd);
      for (const p of list.slice(0, TOP_POOLS).filter((x) => x.volume24hUsd > 0 || x.liquidityUsd > 0)) {
        for (const [date, usd] of parseOhlcv(await get(`${GT}/networks/${network}/pools/${p.address}/ohlcv/day?aggregate=1&limit=90&currency=usd`))) {
          (days[date] ??= {})[chain] = (days[date][chain] ?? 0) + usd;
        }
      }
      chains.push({
        chain,
        liquidityUsd: Math.round(list.reduce((s, p) => s + p.liquidityUsd, 0)),
        volume24hUsd: Math.round(list.reduce((s, p) => s + p.volume24hUsd, 0)),
        pools: list.slice(0, TOP_POOLS).map((p) => ({ ...p, liquidityUsd: Math.round(p.liquidityUsd), volume24hUsd: Math.round(p.volume24hUsd) })),
      });
    } catch (err) {
      logger.warn(`[trading-venues] ${chain}: ${String(err?.message ?? err).slice(0, 120)}; keeping earlier days`);
    }
  }
  let exchanges = null;
  try {
    const rows = [];
    for (const id of tickerIds) rows.push(...parseTickers(await get(`${CG}/coins/${encodeURIComponent(id)}/tickers?depth=true&order=volume_desc`)));
    exchanges = rows.sort((a, b) => b.volumeUsd - a.volumeUsd);
  } catch (err) {
    logger.warn(`[trading-venues] exchanges: ${String(err?.message ?? err).slice(0, 120)}; keeping the earlier list`);
  }
  if (!chains.length && !exchanges) throw new Error("no trading venue could be read");
  for (const d of Object.values(days)) for (const c of Object.keys(d)) d[c] = Math.round(d[c]);
  return { asOf: new Date(nowSec * 1000).toISOString(), chains, days, exchanges };
}

/** The stored state with a new reading added: days are overwritten per chain, and one exchange snapshot is kept per UTC day. */
export function mergeTradingVenues(previous, next) {
  const days = { ...(previous?.days ?? {}) };
  for (const [date, byChain] of Object.entries(next.days)) days[date] = { ...(days[date] ?? {}), ...byChain };
  const today = next.asOf.slice(0, 10);
  const exchanges = next.exchanges ?? previous?.exchanges ?? [];
  const sum = (key) => Math.round(exchanges.filter((e) => !e.flagged).reduce((s, e) => s + (e[key] ?? 0), 0));
  const log = { ...(previous?.log ?? {}), ...(next.exchanges ? { [today]: { depthDown: sum("depthDown"), depthUp: sum("depthUp"), liquidityUsd: next.chains.reduce((s, c) => s + c.liquidityUsd, 0) } } : {}) };
  const keep = (obj) => Object.fromEntries(Object.entries(obj).sort(([a], [b]) => (a < b ? -1 : 1)).slice(-VENUE_HISTORY_DAYS));
  const read = new Set(next.chains.map((c) => c.chain));
  return {
    asOf: next.asOf,
    chains: [...next.chains, ...(previous?.chains ?? []).filter((c) => !read.has(c.chain))],
    exchanges,
    days: keep(days),
    log: keep(log),
  };
}
