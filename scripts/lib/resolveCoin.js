/**
 * resolveCoin.js: from a coin name or ticker to the (chain, address) that `onboard.js` takes, or a clean refusal.
 *
 *   searchCoin(query)       CoinGecko /search -> the one coin the query means, or "ambiguous", or "refused"
 *   resolveCoin(detail)     CoinGecko /coins/<id> -> origin chain + address, include candidates, assumptions
 *   lookupCoin(query)       both, with network through an injected fetch
 *
 * The chains it can name come from tokenChains.js (CANDIDATE_CHAINS + SOLANA_CANDIDATE) plus NATIVE_COINS, the
 * native coins an adapter can onboard. A coin whose home is anywhere else is refused, never guessed.
 */
import { NATIVE_CHAINS, NATIVE_COINS } from "./nativeChains.js";
import { CANDIDATE_CHAINS, SOLANA_CANDIDATE } from "./tokenChains.js";

export const COINGECKO_API = "https://api.coingecko.com/api/v3";
export const AMBIGUITY_RANK_RATIO = 2;

/** CoinGecko platform id -> chain key, for every chain with a token adapter. */
export const PLATFORM_ADAPTERS = Object.freeze(Object.fromEntries([...CANDIDATE_CHAINS, SOLANA_CANDIDATE].map((c) => [c.coingecko, c.key])));

// The native-coin table (chains whose own coin can be onboarded, no contract) lives in nativeChains.js.
export { NATIVE_CHAINS, NATIVE_COINS };

/**
 * Coins whose real home is their own chain, whatever asset_platform_id says (CoinGecko lists CRO as an
 * Ethereum token: that is the ERC-20 mirror). Refused until an adapter for that native chain exists.
 */
export const NATIVE_HOMES = Object.freeze({
  "crypto-com-chain": "Cronos",
  binancecoin: "BNB Smart Chain",
  ethereum: "Ethereum",
  bitcoin: "Bitcoin",
  solana: "Solana",
  "matic-network": "Polygon",
  "avalanche-2": "Avalanche",
});

/** CoinGecko marks a superseded listing in its name ("Telcoin [OLD]"); another exact match beats it. */
const DEPRECATED_NAME = /\[old\]|\(old\)|\bdeprecated\b/i;
const norm = (s) => String(s ?? "").trim().toLowerCase();
const rankOf = (c) => (Number.isInteger(c.market_cap_rank) && c.market_cap_rank > 0 ? c.market_cap_rank : null);
const supportedList = () => [...new Set([...Object.values(PLATFORM_ADAPTERS), ...Object.values(NATIVE_COINS)])].join(", ");

/**
 * Pick the coin a /search payload means. Exact symbol or name matches only. One match wins. Several: the best
 * market_cap_rank wins unless a second ranked match is within AMBIGUITY_RANK_RATIO times that rank, or no match
 * is ranked at all; then the result is "ambiguous". A ranked coin beats an unranked one (unranked look-alikes
 * are the usual copycats).
 */
export function pickCoin(searchBody, query) {
  const q = norm(query);
  const seen = new Set();
  const exact = (searchBody?.coins ?? []).filter((c) => {
    if (!c?.id || seen.has(c.id) || (norm(c.symbol) !== q && norm(c.name) !== q && c.id !== q)) return false;
    seen.add(c.id);
    return true;
  });
  const current = exact.filter((c) => !DEPRECATED_NAME.test(c.name ?? ""));
  const candidates = (current.length ? current : exact).map((c) => ({ id: c.id, name: c.name, symbol: c.symbol, rank: rankOf(c) }));
  if (!candidates.length) return { status: "refused", reason: `no CoinGecko coin has the exact name or symbol "${query}"` };
  if (candidates.length === 1) return { status: "ok", coinId: candidates[0].id, picked: `only exact match for "${query}"` };
  const ranked = candidates.filter((c) => c.rank !== null).sort((a, b) => a.rank - b.rank);
  if (!ranked.length) return { status: "ambiguous", candidates, reason: `${candidates.length} exact matches for "${query}", none ranked` };
  const [best, second] = ranked;
  if (second && second.rank <= best.rank * AMBIGUITY_RANK_RATIO) {
    return { status: "ambiguous", candidates: ranked, reason: `"${query}" matches ${best.id} (rank ${best.rank}) and ${second.id} (rank ${second.rank}): within ${AMBIGUITY_RANK_RATIO}x` };
  }
  return { status: "ok", coinId: best.id, picked: `best market_cap_rank (${best.rank}) of ${candidates.length} exact matches for "${query}"` };
}

/** Supported { chain, address } pairs from a /coins/<id> `platforms` map (empty addresses dropped). */
function supportedPlatforms(platforms) {
  return Object.entries(platforms ?? {})
    .filter(([id, address]) => Object.hasOwn(PLATFORM_ADAPTERS, id) && typeof address === "string" && address.trim() !== "")
    .map(([id, address]) => ({ platform: id, chain: PLATFORM_ADAPTERS[id], address: address.trim() }));
}

/**
 * Origin rule: a native coin -> its chain; else asset_platform_id when supported; else the first supported
 * platform (an assumption, flagged). Nothing supported -> refused with the platforms the coin does live on.
 */
export function resolveCoin(detail) {
  const coinId = detail?.id;
  const label = detail?.name ?? coinId;
  if (Object.hasOwn(NATIVE_HOMES, coinId) && !Object.hasOwn(NATIVE_COINS, coinId)) {
    return { status: "refused", coinId, reason: `${label} is the native coin of ${NATIVE_HOMES[coinId]}; no adapter yet` };
  }
  if (Object.hasOwn(NATIVE_COINS, coinId)) {
    // Copies on other chains with an adapter are include candidates, as for a contract token. Onboard.js discovery
    // confirms them on-chain; scaffolding one for a native origin is refused there until a mixed snapshot can shard.
    const include = supportedPlatforms(detail.platforms).map(({ chain, address }) => ({ chain, address }));
    return { status: "ok", coinId, origin: { chain: NATIVE_COINS[coinId], native: true }, include, assumptions: [] };
  }
  if (detail?.asset_platform_id == null) {
    return { status: "refused", coinId, reason: `${label} is a native coin with no adapter yet (adapters exist for ${supportedList()})` };
  }
  const supported = supportedPlatforms(detail.platforms);
  if (!supported.length) {
    const lives = Object.keys(detail.platforms ?? {}).filter(Boolean);
    return { status: "refused", coinId, reason: `${label} lives on ${lives.length ? lives.join(", ") : detail.asset_platform_id}; adapters exist for ${supportedList()}` };
  }
  const assumptions = [];
  let origin = supported.find((p) => p.platform === detail.asset_platform_id);
  if (!origin) {
    origin = supported[0];
    assumptions.push(`CoinGecko's asset_platform_id ${detail.asset_platform_id} has no adapter; took ${origin.chain} (first supported platform) as the origin. Confirm on the project's site.`);
  }
  const include = supported.filter((p) => p !== origin).map(({ chain, address }) => ({ chain, address }));
  return { status: "ok", coinId, origin: { chain: origin.chain, address: origin.address }, include, assumptions };
}

const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * GET a JSON body. 429 and 5xx are retried with backoff (retry-after honored); a final failure or a body that
 * is not JSON throws. It never returns an empty body, so a rate limit can never read as "no such coin".
 */
export async function getJson(url, { fetchImpl = fetch, sleep = sleepMs, retries = 4, baseDelayMs = 5000 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchImpl(url, { headers: { accept: "application/json" } });
    if (res.ok) {
      try {
        return await res.json();
      } catch {
        throw new Error(`CoinGecko ${url} answered with a body that is not JSON`);
      }
    }
    if (!RETRY_STATUSES.has(res.status) || attempt >= retries) throw new Error(`CoinGecko ${url} answered HTTP ${res.status}${attempt ? ` after ${attempt} retries` : ""}`);
    const retryAfter = Number(res.headers?.get?.("retry-after"));
    await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : baseDelayMs * 2 ** attempt);
  }
}

/**
 * Search CoinGecko and pick the coin; the `picked` line says why. /search is fuzzy and returns 25 coins, so a
 * ticker's own coin can be missing from it (TEL is). With no exact match there, /coins/list (every id, symbol
 * and name) is checked for an exact one.
 */
export async function searchCoin(query, opts = {}) {
  const found = pickCoin(await getJson(`${COINGECKO_API}/search?query=${encodeURIComponent(query)}`, opts), query);
  if (found.status !== "refused") return found;
  const listed = pickCoin({ coins: await getJson(`${COINGECKO_API}/coins/list`, opts) }, query);
  return listed.status === "ok" ? { ...listed, picked: `${listed.picked} (from the full coin list; /search did not return it)` } : listed;
}

/** Search, read the coin, resolve its origin. */
export async function lookupCoin(query, opts = {}) {
  const found = await searchCoin(query, opts);
  if (found.status !== "ok") return found;
  const detail = await getJson(`${COINGECKO_API}/coins/${encodeURIComponent(found.coinId)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`, opts);
  return { ...resolveCoin(detail), picked: found.picked };
}

/** Thrown by the CLI for a refused or ambiguous coin; `exitCode` is 4 (refused) or 5 (ambiguous). */
export class CoinResolutionError extends Error {
  constructor(result) {
    super(result.status === "ambiguous" ? `ambiguous coin: ${result.reason}` : `refused: ${result.reason}`);
    this.result = result;
    this.exitCode = result.status === "ambiguous" ? 5 : 4;
  }
}

/** Human-readable lines for the CLI. */
export function describeResolution(result) {
  if (result.status === "ambiguous") return [`Ambiguous: ${result.reason}`, ...result.candidates.map((c) => `  ${c.id} (${c.symbol}, ${c.name}, rank ${c.rank ?? "none"})`), "Re-run with the exact CoinGecko id, or use --address and --chain."];
  if (result.status === "refused") return [`Refused: ${result.reason}`];
  const o = result.origin;
  return [
    `Resolved ${result.coinId}${result.picked ? ` (${result.picked})` : ""}: origin ${o.chain} ${o.native ? "(native coin)" : o.address}`,
    ...result.include.map((i) => `  include candidate: ${i.chain} ${i.address}`),
    ...result.assumptions.map((a) => `  assumption: ${a}`),
  ];
}
