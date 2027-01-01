/**
 * Daily USD close prices from CoinGecko's keyless market_chart (price-history.json,
 * scripts/generate-price-history.js). The point at 00:00Z of day D is the close of
 * day D-1; the last point of a response is the current price and is never written.
 * History is merge-only: the public API serves 365 days, the file grows past that.
 */
export const PRICE_HISTORY_FILE = "price-history.json";
export const PRICE_HISTORY_SCHEMA = "price-history/1";

const DAY_MS = 86_400_000;
const TIMEOUT_MS = 20_000;
const BACKOFF_MS = Object.freeze([5_000, 10_000, 20_000]);
const USER_AGENT = "price-history/1";

export const marketChartUrl = (id) =>
  `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=365&interval=daily`;

const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

/** `[[ms, usd], ...]` to `[{ date, usd }]` for finished UTC days, ascending, unique. */
export function entriesFromPrices(prices) {
  const out = new Map();
  for (const point of prices) {
    const [ms, usd] = Array.isArray(point) ? point : [];
    if (!Number.isInteger(ms) || ms % DAY_MS !== 0) continue;
    if (typeof usd !== "number" || !Number.isFinite(usd) || usd <= 0) continue;
    const date = new Date(ms - DAY_MS).toISOString().slice(0, 10);
    if (!out.has(date)) out.set(date, { date, usd });
  }
  return [...out.values()].sort(byDate);
}

/** Existing entries stay as they are; only dates they lack are added. */
export function mergeEntries(existing, fetched) {
  const out = new Map();
  for (const entry of [...existing, ...fetched]) {
    if (!out.has(entry.date)) out.set(entry.date, entry);
  }
  return [...out.values()].sort(byDate);
}

const sleepFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The `prices` array for `id`. Retries HTTP 429 and 5xx up to 3 times; throws on
 * any other failure, including a body without a prices array.
 */
export async function fetchPrices(id, { fetchImpl = globalThis.fetch, sleep = sleepFor } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    const res = await fetchImpl(marketChartUrl(id), {
      headers: { accept: "application/json", "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) {
      const body = await res.json();
      if (!Array.isArray(body?.prices)) throw new Error(`CoinGecko ${id}: response has no prices array`);
      return body.prices;
    }
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= BACKOFF_MS.length) throw new Error(`CoinGecko ${id}: HTTP ${res.status}`);
    await sleep(BACKOFF_MS[attempt]);
  }
}
