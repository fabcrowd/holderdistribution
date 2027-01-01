/**
 * Daily price and trading volume next to each organization's daily selling (ledger config `market`, optional).
 * CoinGecko's daily point at 00:00 UTC is the previous day's close and trailing 24h volume, so a UTC day opens at
 * its own point and closes at the next one.
 */
import { addr } from "./config.js";

const DAY = 86400;
const URL = (id, days) => `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=${days}&interval=daily`;
const isoDay = (n) => new Date(n * DAY * 1000).toISOString().slice(0, 10);

/** CoinGecko market_chart body -> Map(day number -> {price, volume}); `latest` = the live point after the last midnight. */
export function parseMarketChart(body) {
  const points = new Map();
  let latest = null;
  const volumes = new Map((body?.total_volumes ?? []).map(([t, v]) => [t, v]));
  for (const [t, price] of body?.prices ?? []) {
    if (!(price > 0)) continue;
    if (t % (DAY * 1000) === 0) points.set(t / (DAY * 1000), { price, volume: volumes.get(t) ?? 0 });
    else latest = { day: Math.floor(t / (DAY * 1000)), price };
  }
  return { points, latest };
}

/**
 * [{ date, open, close, change, benchmarkChange, volume, complete }] oldest first. Prices come from the first
 * `priceId`; volume adds every `volumeIds` listing (an upgraded token trades under two).
 */
export async function fetchMarketDays(cfg, { days, fetchImpl = globalThis.fetch, pauseMs = 2500 } = {}) {
  const get = async (id) => {
    const res = await fetchImpl(URL(id, days), { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`CoinGecko ${id}: HTTP ${res.status}`);
    return parseMarketChart(await res.json());
  };
  const charts = new Map();
  for (const id of new Set([cfg.priceId, ...cfg.volumeIds, cfg.benchmarkId])) {
    if (charts.size) await new Promise((r) => setTimeout(r, pauseMs)); // keyless rate limit
    charts.set(id, await get(id));
  }
  const main = charts.get(cfg.priceId);
  const bench = charts.get(cfg.benchmarkId).points;
  const out = [];
  for (const [d, open] of [...main.points].sort((a, b) => a[0] - b[0])) {
    const next = main.points.get(d + 1);
    const close = next?.price ?? (main.latest?.day === d ? main.latest.price : null);
    if (close === null) continue;
    const complete = !!next && bench.has(d) && bench.has(d + 1) && cfg.volumeIds.every((id) => charts.get(id).points.has(d + 1));
    out.push({
      date: isoDay(d),
      open: open.price,
      close,
      change: close / open.price - 1,
      benchmarkChange: complete ? bench.get(d + 1).price / bench.get(d).price - 1 : null,
      volume: complete ? Math.round(cfg.volumeIds.reduce((s, id) => s + charts.get(id).points.get(d + 1).volume, 0)) : null,
      complete,
    });
  }
  if (!out.length) throw new Error(`CoinGecko ${cfg.priceId}: no daily prices`);
  return out;
}

/** USD price for a UTC date: that day's average of open and close, else the nearest earlier day. */
export function priceLookup(marketDays) {
  const days = [...(marketDays ?? [])].sort((a, b) => (a.date < b.date ? -1 : 1));
  return (date) => {
    const d = days.filter((x) => x.date <= date).at(-1);
    return d ? (d.open + d.close) / 2 : null;
  };
}

/** Market days joined with what each organization sold that day. Starts where bot sales are fully attributable. */
export function sellingDays(events, bots, cfg, marketDays) {
  const owner = new Map((cfg.developerWallets ?? []).map((w) => [addr(w.address), w.entity]));
  const since = (cfg.botCluster?.sharePeriods ?? []).map((p) => p.from.slice(0, 10)).sort().at(-1) ?? "";
  const sold = new Map();
  const add = (date, id, amount) => sold.set(`${date}|${id}`, (sold.get(`${date}|${id}`) ?? 0) + amount);
  for (const e of events) if (e.headline && owner.has(e.wallet)) add(e.date, owner.get(e.wallet), e.amount);
  for (const b of bots) add(b.date, cfg.botCluster.entity, b.amount * b.devShare);
  return marketDays.filter((d) => d.date >= since).map((d) => {
    const perOrg = Object.fromEntries(cfg.entities.map(({ id }) => [id, Math.round(sold.get(`${d.date}|${id}`) ?? 0)]));
    const price = (d.open + d.close) / 2;
    return { ...d, sold: perOrg, share: d.volume ? Object.fromEntries(cfg.entities.map(({ id }) => [id, (perOrg[id] * price) / d.volume])) : null };
  });
}
