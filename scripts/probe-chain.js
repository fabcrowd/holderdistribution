#!/usr/bin/env node
/**
 * probe-chain.js — onboarding probe for an EVM chain's public RPC.
 *
 *   node scripts/probe-chain.js --chain <key> [--url <public https url>] [--token <0x address>]
 *
 * Calls eth_chainId, eth_blockNumber and eth_getLogs (Transfer topic) over
 * decreasing block spans to find the widest span the endpoint accepts, then asks
 * for a few old blocks to see whether it serves history (archive). Prints one
 * JSON object; a URL is reported by host only, so a keyed URL is never printed.
 * The result feeds chains[].rpc.maxLogRange (use half of `maxSpanAccepted`) and
 * the PUBLIC_RPC_FALLBACKS table in scripts/lib/rpc.js.
 *
 * Without --url the chain's keyless public fallbacks are probed. Never uses
 * <PREFIX>_RPC_n keys, so it costs 0 Alchemy CU.
 */
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { getPublicFallbackUrls } from "./lib/rpc.js";
import { CANDIDATE_CHAINS } from "./lib/tokenChains.js";

export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
/** Descending spans tried for eth_getLogs; the first one accepted is the widest this probe can see. */
export const SPANS = [100_000, 50_000, 10_000, 5_000, 2_000, 1_000, 500, 100, 10];
/** How far back the archive check looks (clamped to half the chain height). */
export const ARCHIVE_DEPTH_BLOCKS = 1_000_000;
const ARCHIVE_SPAN = 10;
// A filter on this address matches nothing, so a span is judged on its block-range cap, not on log density.
const IDLE_ADDRESS = "0x0000000000000000000000000000000000000000";
const RATE_LIMITED = /429|rate limit|too many requests|slow down/i;
const TIMEOUT_MS = 30_000;
const hex = (n) => `0x${n.toString(16)}`;

/** JSON-RPC over fetch. Throws Error(message) on an HTTP or JSON-RPC error. */
export async function fetchRpc(url, method, params = []) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* HTML error page */ }
  if (body?.error) {
    const detail = typeof body.error.data === "string" ? ` - ${body.error.data}` : "";
    throw new Error(`${body.error.message ?? JSON.stringify(body.error)}${detail}`);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status} ${text.slice(0, 120)}`.trim());
  return body?.result;
}

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

/** Retries a rate-limited call (up to `retries` times), then throws the last error. */
async function withRetry(fn, { retries = 2, sleep = sleepMs } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= retries || !RATE_LIMITED.test(String(err?.message ?? err))) throw err;
      await sleep(1500 * (attempt + 1));
    }
  }
}

/**
 * Widest accepted eth_getLogs span among `spans` (descending), ending at `head`.
 * @returns {Promise<{maxSpanAccepted: number|null, rejected: {span: number, error: string}[]}>}
 */
export async function findMaxSpan({ call, url, head, address = IDLE_ADDRESS, spans = SPANS, sleep }) {
  const rejected = [];
  for (const span of spans) {
    if (span > head) continue;
    const filter = { fromBlock: hex(head - span + 1), toBlock: hex(head), address, topics: [TRANSFER_TOPIC] };
    try {
      await withRetry(() => call(url, "eth_getLogs", [filter]), { sleep });
      return { maxSpanAccepted: span, rejected };
    } catch (err) {
      rejected.push({ span, error: String(err?.message ?? err).slice(0, 160) });
    }
  }
  return { maxSpanAccepted: null, rejected };
}

/** Does the endpoint answer a small eth_getLogs `depth` blocks behind head (archive / long history)? */
export async function checkArchive({ call, url, head, depth = ARCHIVE_DEPTH_BLOCKS, address = IDLE_ADDRESS, sleep }) {
  const back = Math.min(depth, Math.floor(head / 2));
  const to = head - back;
  const filter = { fromBlock: hex(Math.max(0, to - ARCHIVE_SPAN + 1)), toBlock: hex(to), address, topics: [TRANSFER_TOPIC] };
  try {
    await withRetry(() => call(url, "eth_getLogs", [filter]), { sleep });
    return { servesOldBlocks: true, testedDepthBlocks: back };
  } catch (err) {
    return { servesOldBlocks: false, testedDepthBlocks: back, error: String(err?.message ?? err).slice(0, 160) };
  }
}

/** Probes one endpoint. `call(url, method, params)` is injectable for tests. */
export async function probeEndpoint({ url, expectedChainId = null, address, call = fetchRpc, sleep }) {
  const out = { endpoint: new URL(url).host };
  try {
    out.chainId = Number(await withRetry(() => call(url, "eth_chainId", []), { sleep }));
    if (expectedChainId != null) out.chainIdMatches = out.chainId === expectedChainId;
    const head = Number(await withRetry(() => call(url, "eth_blockNumber", []), { sleep }));
    if (!Number.isFinite(head) || head <= 0) throw new Error("no block height");
    out.head = head;
  } catch (err) {
    return { ...out, ok: false, error: String(err?.message ?? err).slice(0, 160) };
  }
  const { maxSpanAccepted, rejected } = await findMaxSpan({ call, url, head: out.head, address, sleep });
  out.maxSpanAccepted = maxSpanAccepted;
  out.rejected = rejected;
  out.archive = await checkArchive({ call, url, head: out.head, address, sleep });
  // Half of what was seen, so a cap measured on a quiet range still holds on a busy one.
  out.recommendedMaxLogRange = maxSpanAccepted ? Math.max(1, Math.floor(maxSpanAccepted / 2)) : null;
  out.ok = maxSpanAccepted !== null && out.chainIdMatches !== false;
  return out;
}

function parseArgs(argv) {
  const arg = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : undefined);
  return { chain: arg("--chain"), url: arg("--url"), token: arg("--token") };
}

export async function main(argv = process.argv.slice(2), { call = fetchRpc, log = console.log } = {}) {
  const { chain, url, token } = parseArgs(argv);
  const known = CANDIDATE_CHAINS.find((c) => c.key === chain);
  if (!known) throw new Error(`--chain <${CANDIDATE_CHAINS.map((c) => c.key).join("|")}> is required`);
  if (url !== undefined && !/^https:\/\//.test(url)) throw new Error("--url must be an https URL");
  if (token !== undefined && !/^0x[0-9a-fA-F]{40}$/.test(token)) throw new Error("--token must be a 0x EVM address");
  const urls = url ? [url] : getPublicFallbackUrls(chain);
  if (urls.length === 0) throw new Error(`no public RPC listed for ${chain}: pass --url <public https url>`);
  const endpoints = [];
  for (const u of urls) endpoints.push(await probeEndpoint({ url: u, expectedChainId: known.chainId, address: token, call }));
  const result = { chain, chainId: known.chainId, probedAt: new Date().toISOString(), endpoints };
  log(JSON.stringify(result, null, 2));
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((e) => (console.error(String(e?.message ?? e)), process.exit(1)));
}
