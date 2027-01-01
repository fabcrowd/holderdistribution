#!/usr/bin/env node
/**
 * liveServer: a small always-on companion to the site, for a host the owner already runs (docs/LIVE-HOST.md).
 *
 *   GET /data/<slug>/<file>   the project's browser feeds, copied from the repository every few minutes, so a nightly
 *                             commit reaches visitors in minutes and the download does not go through Netlify
 *   GET /live/<slug>.json     numbers read now: the price, and what the exchange wallets of the last nightly run hold
 *                             on chain (the same wallets the site's exchange balance counts, so the two compare)
 *   GET /healthz              when each of the two was last refreshed
 *
 * One file, no dependencies, no secrets and nothing written to disk: everything it reads is public (this repository on
 * GitHub, keyless RPC nodes, CoinGecko). It refreshes on a timer, never per visitor, so its cost does not grow with
 * traffic. The site keeps working without it: src/lib/dataUrl.ts falls back to the site's own copy.
 *
 * Env (all optional): PORT (8080), HD_REPO (fabcrowd/holderdistribution), HD_BRANCH (main),
 * HD_SITE_ORIGINS (comma-separated origins allowed to read, default https://holderdistribution.com),
 * HD_MIRROR_SECONDS (180), HD_LIVE_SECONDS (60), HD_RPC_<CHAIN> (comma-separated extra RPC URLs, tried first).
 */
import http from "node:http";
import zlib from "node:zlib";
import crypto from "node:crypto";
import process from "node:process";
import { pathToFileURL } from "node:url";

/** The feeds browsers read (scripts/lib/browserDataFiles.js; a test keeps the two lists equal). */
export const FEED_FILES = [
  "holders-lite.json",
  "holders-summary.json",
  "holders-history.json",
  "chain-status.json",
  "holder-transitions.json",
  "supply-reconciliation.json",
  "treasury-history.json",
  "tier-outflows.json",
  "exchange-flow-history.json",
  "cex-balance-history.json",
  "classification-changelog.json",
  "price-history.json",
];
/** The nightly run's own list of classified wallets; the ones it counts as exchange wallets are read again here. */
const CLASSIFIED_FILE = "supply-reconciliation.json";
const EXCHANGE_CATEGORY = "cex";
const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11";
/** Keyless nodes per chain key; a project's own `chains[].rpc.publicUrls` and HD_RPC_<CHAIN> come before these. */
const PUBLIC_RPC = {
  ethereum: ["https://ethereum-rpc.publicnode.com", "https://gateway.tenderly.co/public/mainnet", "https://rpc.mevblocker.io"],
  polygon: ["https://polygon-bor-rpc.publicnode.com", "https://gateway.tenderly.co/public/polygon"],
  base: ["https://base-rpc.publicnode.com", "https://base.gateway.tenderly.co", "https://mainnet.base.org"],
  arbitrum: ["https://arbitrum-one-rpc.publicnode.com"],
  optimism: ["https://optimism-rpc.publicnode.com"],
  bsc: ["https://bsc-rpc.publicnode.com"],
  avalanche: ["https://avalanche-c-chain-rpc.publicnode.com"],
  cronos: ["https://evm.cronos.org"],
};
/** balanceOf calls per eth_call; public nodes cap the gas of one call. */
const CALLS_PER_BATCH = 150;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

const word = (hex) => hex.replace(/^0x/, "").padStart(64, "0");
const num = (n) => word(BigInt(n).toString(16));

/** Calldata of Multicall3.aggregate3 for `balanceOf(holder)` on each [token, holder] pair; a failed call does not fail the rest. */
export function encodeBalanceCalls(pairs) {
  const tuple = ([token, holder]) => word(token) + num(1) + num(0x60) + num(0x24) + "70a08231" + word(holder) + "0".repeat(56);
  const size = 32 * 6; // bytes of one encoded tuple
  return "0x82ad56cb" + num(0x20) + num(pairs.length) + pairs.map((_, i) => num(pairs.length * 32 + i * size)).join("") + pairs.map(tuple).join("");
}

/** aggregate3's return value -> one bigint per call; a failed or empty call counts as 0. */
export function decodeBalances(hex) {
  const data = hex.replace(/^0x/, "");
  const at = (byte) => BigInt(`0x${data.slice(byte * 2, byte * 2 + 64) || "0"}`);
  const start = Number(at(0)) + 32; // first byte after the array length
  const count = Number(at(start - 32));
  return Array.from({ length: count }, (_, i) => {
    const item = start + Number(at(start + i * 32));
    const bytes = item + Number(at(item + 32));
    return at(item) === 1n && at(bytes) >= 32n ? at(bytes + 32) : 0n;
  });
}

/** Token amount as a number: integer part exact, six decimals kept. */
export const toAmount = (raw, decimals) => {
  const unit = 10n ** BigInt(decimals);
  return Number(raw / unit) + Number(((raw % unit) * 1_000_000n) / unit) / 1e6;
};

/** The chains of a project config that can be read here: [{ key, urls, tokens: [{ address, decimals }] }], or null when one cannot. */
export function readableChains(config, env = process.env) {
  const chains = [];
  for (const c of config?.chains ?? []) {
    const tokens = c.tokens ?? (c.tokenAddress ? [{ address: c.tokenAddress, decimals: c.decimals }] : []);
    const urls = [...String(env[`HD_RPC_${c.key.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`] ?? "").split(",").filter(Boolean), ...(c.rpc?.publicUrls ?? []), ...(PUBLIC_RPC[c.key] ?? [])];
    // Readable means: every token is a 20-byte address with whole decimals, and there is a node to ask.
    if (!tokens.length || !urls.length || tokens.some((t) => !/^0x[0-9a-f]{40}$/i.test(t.address ?? "") || !Number.isInteger(t.decimals))) return null;
    chains.push({ key: c.key, urls, tokens });
  }
  return chains.length ? chains : null;
}

const fetchJson = async (url, init, fetchImpl) => {
  const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${new URL(url).host}: HTTP ${res.status}`);
  return res.json();
};

async function rpc(urls, method, params, fetchImpl) {
  let last;
  for (const url of urls) {
    try {
      const body = await fetchJson(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }, fetchImpl);
      if (body.error || body.result === undefined) throw new Error(`${new URL(url).host}: ${body.error?.message ?? "no result"}`);
      return body.result;
    } catch (err) {
      last = err;
    }
  }
  throw last;
}

/**
 * What the listed exchange wallets hold now, every chain and token generation added up.
 * Throws when any chain cannot be read, so a partial sum is never published.
 */
export async function readExchangeBalance({ chains, wallets, fetchImpl = globalThis.fetch }) {
  const byExchange = {};
  const blocks = {};
  for (const chain of chains) {
    blocks[chain.key] = Number(await rpc(chain.urls, "eth_blockNumber", [], fetchImpl));
    const pairs = chain.tokens.flatMap((t) => wallets.map((w) => ({ token: t, wallet: w })));
    for (let i = 0; i < pairs.length; i += CALLS_PER_BATCH) {
      const part = pairs.slice(i, i + CALLS_PER_BATCH);
      const data = encodeBalanceCalls(part.map((p) => [p.token.address, p.wallet.address]));
      const balances = decodeBalances(await rpc(chain.urls, "eth_call", [{ to: MULTICALL3, data }, "latest"], fetchImpl));
      if (balances.length !== part.length) throw new Error(`${chain.key}: ${balances.length} balances for ${part.length} calls`);
      part.forEach((p, k) => {
        byExchange[p.wallet.label] = (byExchange[p.wallet.label] ?? 0) + toAmount(balances[k], p.token.decimals);
      });
    }
  }
  const rounded = Object.fromEntries(Object.entries(byExchange).map(([k, v]) => [k, Math.round(v * 100) / 100]).sort((a, b) => b[1] - a[1]));
  return { total: Math.round(Object.values(byExchange).reduce((s, v) => s + v, 0) * 100) / 100, byExchange: rounded, wallets: wallets.length, blocks };
}

/** "KuCoin 51" and "KuCoin (vault)" are both KuCoin: a wallet's name without its number or note. */
export const exchangeName = (name) => String(name ?? "Exchange").replace(/\s*(\(.*\)|\d+)\s*$/, "").trim() || "Exchange";

/** The server's state and its two refresh jobs. `fetchImpl` and `now` are injected by the tests. */
export function createLive({ env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now(), logger = console } = {}) {
  const repo = env.HD_REPO ?? "fabcrowd/holderdistribution";
  const raw = (path) => `https://raw.githubusercontent.com/${repo}/${env.HD_BRANCH ?? "main"}/${path}`;
  const origins = new Set((env.HD_SITE_ORIGINS ?? "https://holderdistribution.com").split(",").map((s) => s.trim()).filter(Boolean));
  const files = new Map(); // "<slug>/<file>" -> { etag, upstream, plain, gzip, br }
  const live = new Map(); // slug -> { body, etag }
  const snapshots = new Map(); // slug -> the object behind `live`
  const state = { projects: [], configs: new Map(), mirroredAt: null, liveAt: null };

  const getText = async (path, key) => {
    const known = files.get(key);
    const res = await fetchImpl(raw(path), { headers: known ? { "if-none-match": known.upstream } : {}, signal: AbortSignal.timeout(20_000) });
    if (res.status === 304) return null;
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    return { text: await res.text(), upstream: res.headers.get("etag") ?? "" };
  };
  const store = (key, text, upstream) => {
    const plain = Buffer.from(text);
    files.set(key, { upstream, plain, etag: `"${crypto.createHash("sha1").update(plain).digest("hex").slice(0, 16)}"`, gzip: zlib.gzipSync(plain), br: zlib.brotliCompressSync(plain, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }) });
  };

  /** Copies the registry, each project's config and its feeds. A file that cannot be read keeps its last copy. */
  async function mirror() {
    const registry = await fetchJson(raw("config/projects.json"), {}, fetchImpl);
    state.projects = (registry.projects ?? []).filter((p) => SLUG_RE.test(p.slug));
    for (const p of state.projects) {
      const dir = p.legacyRoot ? "public/data" : `public/data/${p.slug}`;
      try {
        state.configs.set(p.slug, await fetchJson(raw(`config/projects/${p.slug}.json`), {}, fetchImpl));
      } catch (err) {
        logger.warn(`[live] ${p.slug} config: ${err.message}`);
      }
      for (const file of FEED_FILES) {
        const key = `${p.slug}/${file}`;
        try {
          const got = await getText(`${dir}/${file}`, key);
          if (got) {
            JSON.parse(got.text); // never serve a half-written or non-JSON body
            store(key, got.text, got.upstream);
          }
        } catch (err) {
          if (!/HTTP 404/.test(err.message)) logger.warn(`[live] ${key}: ${err.message}`);
        }
      }
    }
    state.mirroredAt = new Date(now()).toISOString();
  }

  /** Reads the live numbers of every project that can be read; a project that fails keeps its last snapshot, which carries its own time. */
  async function refreshLive() {
    let prices = {};
    const ids = [...new Set(state.projects.map((p) => state.configs.get(p.slug)?.supply?.coingeckoId).filter(Boolean))];
    try {
      if (ids.length) prices = await fetchJson(`https://api.coingecko.com/api/v3/simple/price?ids=${ids.map(encodeURIComponent).join(",")}&vs_currencies=usd&include_last_updated_at=true`, { headers: { accept: "application/json" } }, fetchImpl);
    } catch (err) {
      logger.warn(`[live] prices: ${err.message}`);
    }
    for (const p of state.projects) {
      const config = state.configs.get(p.slug);
      const asOf = new Date(now()).toISOString();
      const previous = snapshots.get(p.slug) ?? { schema: "live/1", slug: p.slug, price: null, exchangeBalance: null };
      const next = { ...previous };
      const quote = prices[config?.supply?.coingeckoId];
      if (quote?.usd > 0) next.price = { usd: quote.usd, asOf: quote.last_updated_at ? new Date(quote.last_updated_at * 1000).toISOString() : asOf, source: "coingecko" };
      const chains = readableChains(config, env);
      const classified = files.get(`${p.slug}/${CLASSIFIED_FILE}`);
      if (chains && classified) {
        try {
          const wallets = (JSON.parse(classified.plain.toString()).items ?? [])
            .filter((w) => w.category === EXCHANGE_CATEGORY && /^0x[0-9a-f]{40}$/i.test(w.address ?? ""))
            .map((w) => ({ address: w.address, label: exchangeName(w.name) }));
          if (wallets.length) next.exchangeBalance = { ...(await readExchangeBalance({ chains, wallets, fetchImpl })), asOf };
        } catch (err) {
          logger.warn(`[live] ${p.slug} exchange balance: ${err.message}`);
        }
      }
      if (!next.price && !next.exchangeBalance) continue;
      snapshots.set(p.slug, next);
      const body = Buffer.from(JSON.stringify(next));
      live.set(p.slug, { body, etag: `"${crypto.createHash("sha1").update(body).digest("hex").slice(0, 16)}"` });
    }
    state.liveAt = new Date(now()).toISOString();
  }

  function handle(req, res) {
    const origin = req.headers.origin;
    const headers = { "x-content-type-options": "nosniff", vary: "Origin, Accept-Encoding", ...(origin && origins.has(origin) ? { "access-control-allow-origin": origin } : {}) };
    const end = (status, extra = {}, body = "") => {
      res.writeHead(status, { ...headers, ...extra });
      res.end(req.method === "HEAD" ? undefined : body);
    };
    if (req.method !== "GET" && req.method !== "HEAD") return end(405, { allow: "GET, HEAD" });
    const path = new URL(req.url, "http://x").pathname;
    const json = { "content-type": "application/json; charset=utf-8" };
    if (path === "/healthz") return end(state.mirroredAt ? 200 : 503, { ...json, "cache-control": "no-store" }, JSON.stringify({ ok: Boolean(state.mirroredAt), mirroredAt: state.mirroredAt, liveAt: state.liveAt, files: files.size, live: live.size }));
    const feed = /^\/data\/([a-z0-9-]+)\/([a-z0-9.-]+\.json)$/.exec(path);
    if (feed && FEED_FILES.includes(feed[2]) && files.has(`${feed[1]}/${feed[2]}`)) {
      const f = files.get(`${feed[1]}/${feed[2]}`);
      const cache = { ...json, etag: f.etag, "cache-control": "public, max-age=60, stale-while-revalidate=600" };
      if (req.headers["if-none-match"] === f.etag) return end(304, cache);
      const accepts = String(req.headers["accept-encoding"] ?? "");
      if (/\bbr\b/.test(accepts)) return end(200, { ...cache, "content-encoding": "br" }, f.br);
      if (/\bgzip\b/.test(accepts)) return end(200, { ...cache, "content-encoding": "gzip" }, f.gzip);
      return end(200, cache, f.plain);
    }
    const snap = /^\/live\/([a-z0-9-]+)\.json$/.exec(path);
    if (snap && live.has(snap[1])) {
      const l = live.get(snap[1]);
      const cache = { ...json, etag: l.etag, "cache-control": "public, max-age=20" };
      return req.headers["if-none-match"] === l.etag ? end(304, cache) : end(200, cache, l.body);
    }
    return end(404, { ...json, "cache-control": "public, max-age=30" }, '{"error":"not found"}');
  }

  return { mirror, refreshLive, handle, state, files, live, snapshots };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const app = createLive();
  const every = (name, seconds, job) => {
    const run = () => job().catch((err) => console.warn(`[live] ${name}: ${err.message}`)).finally(() => setTimeout(run, seconds * 1000));
    return run();
  };
  await app.mirror().catch((err) => console.warn(`[live] first mirror: ${err.message}`));
  setTimeout(() => every("mirror", Number(process.env.HD_MIRROR_SECONDS) || 180, app.mirror), (Number(process.env.HD_MIRROR_SECONDS) || 180) * 1000);
  every("live", Number(process.env.HD_LIVE_SECONDS) || 60, app.refreshLive);
  const server = http.createServer(app.handle);
  server.listen(Number(process.env.PORT) || 8080, "0.0.0.0", () => console.log(`[live] listening on ${server.address().port}`));
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => server.close(() => process.exit(0)));
}
