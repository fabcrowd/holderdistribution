/**
 * Cosmos SDK LCD (REST) client: fetch is injected, requests fail over across the configured URLs, 5xx / 429 /
 * timeouts / network errors retry with backoff, and list endpoints page by key.
 *
 * Paging is by `pagination.key` only. `pagination.count_total` is never sent: on the public nodes it breaks
 * the denom_owners query (measured in the Phase 6a spike).
 *
 * Failover: each attempt moves to the next URL, so a node that keeps failing is left behind. A non-retryable
 * reply (403 from a Cloudflare block, 404, 400) marks that URL as refusing this request and moves on at once,
 * with no sleep; when every URL refuses it the call throws that status.
 */
import { backoffMs, parseRetryAfter } from "../rpcLimiter.js";

export const LCD_MAX_ATTEMPTS = 6;
export const LCD_REQUEST_TIMEOUT_MS = 30_000;
export const LCD_PAGE_LIMIT = 1000;
export const HEIGHT_HEADER = "x-cosmos-block-height";
// The node reports the height it served in a reply header (grpc-gateway prefixes metadata with Grpc-Metadata-).
const HEIGHT_REPLY_HEADERS = ["grpc-metadata-x-cosmos-block-height", HEIGHT_HEADER];
const RETRYABLE = (status) => status === 408 || status === 429 || status >= 500;

export class LcdError extends Error {
  constructor(message, { status = null, url = null, retryable = false, body = null } = {}) {
    super(message);
    this.name = "LcdError";
    this.status = status;
    this.url = url;
    this.retryable = retryable;
    this.body = body;
  }
}

const sleepReal = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Rejects when `promise` has not settled within `ms`. */
function within(promise, ms, what) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms);
    promise.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e) => (clearTimeout(timer), reject(e)),
    );
  });
}

const trimRoot = (url) => String(url).replace(/\/+$/, "");

export function createLcdClient({
  urls,
  fetch: fetchImpl = globalThis.fetch,
  sleep = sleepReal,
  random = Math.random,
  maxAttempts = LCD_MAX_ATTEMPTS,
  timeoutMs = LCD_REQUEST_TIMEOUT_MS,
  baseMs = 500,
  capMs = 20_000,
} = {}) {
  const roots = (urls ?? []).map(trimRoot).filter(Boolean);
  if (roots.length === 0) throw new Error("cosmos LCD client needs at least one URL");
  let preferred = 0;
  const stats = { requests: 0, retries: 0, failovers: 0, rateLimited: 0, errorReplies: 0, networkErrors: 0 };

  /**
   * GET `path` (starting with "/"). Resolves { body, header(name), url }. `headers` are sent as given
   * (e.g. x-cosmos-block-height). `attempts` overrides maxAttempts for a probe.
   */
  async function request(path, { headers = {}, attempts = maxAttempts } = {}) {
    const refused = new Set();
    let last = null;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const index = (preferred + attempt) % roots.length;
      if (refused.has(index) && refused.size < roots.length) continue;
      const url = `${roots[index]}${path}`;
      if (attempt > 0 && index !== preferred) stats.failovers += 1;
      stats.requests += 1;
      let retryAfterMs = null;
      try {
        const res = await within(fetchImpl(url, { headers: { accept: "application/json", ...headers } }), timeoutMs, `GET ${roots[index]}`);
        const text = await within(res.text(), timeoutMs, `reading ${roots[index]}`);
        if (res.ok) {
          let body;
          try {
            body = JSON.parse(text);
          } catch {
            throw new LcdError(`${roots[index]} answered 200 with a body that is not JSON`, { status: res.status, url: roots[index], retryable: true });
          }
          const header = (name) => res.headers?.get?.(name) ?? null;
          // A request that pins a height is only accepted from a node that says it served that height. A node that
          // ignores the pin or answers at another height is refused for this request, so failover moves on and a
          // snapshot never mixes heights.
          const pinned = headers[HEIGHT_HEADER];
          const served = HEIGHT_REPLY_HEADERS.map(header).find((v) => v !== null);
          if (pinned !== undefined && served !== String(pinned)) {
            last = new LcdError(`${roots[index]} served height ${served ?? "(none reported)"}, not the pinned height ${pinned}`, { status: res.status, url: roots[index], retryable: false });
          } else {
            preferred = index;
            return { body, header, url: roots[index] };
          }
        } else {
          const retryable = RETRYABLE(res.status);
          if (res.status === 429) stats.rateLimited += 1;
          else stats.errorReplies += 1;
          retryAfterMs = parseRetryAfter(res.headers?.get?.("retry-after"));
          last = new LcdError(`${roots[index]} answered HTTP ${res.status}: ${text.slice(0, 200)}`, { status: res.status, url: roots[index], retryable, body: text.slice(0, 500) });
        }
      } catch (error) {
        if (!(error instanceof LcdError)) stats.networkErrors += 1;
        last = error instanceof LcdError ? error : new LcdError(`${roots[index]}: ${error.message}`, { url: roots[index], retryable: true });
      }
      if (!last.retryable) {
        refused.add(index);
        if (refused.size >= roots.length) throw last;
        continue; // another URL may serve it: no sleep
      }
      if (attempt < attempts - 1) {
        stats.retries += 1;
        await sleep(backoffMs(attempt, { baseMs, capMs, floorMs: baseMs, retryAfterMs, random }));
      }
    }
    throw last ?? new LcdError(`GET ${path}: no attempt made`);
  }

  const getJson = async (path, options) => (await request(path, options)).body;

  /**
   * One page of a key-paged list endpoint: { items, key, nextKey, header }. `key` is the key the page was read
   * from (null for the first); `nextKey` is null on the last page. Throws when the list field is missing.
   */
  async function page(path, { params = {}, key = null, limit = LCD_PAGE_LIMIT, field, headers = {} } = {}) {
    if (!field) throw new Error("lcd.page needs `field`, the name of the list in the reply");
    const query = new URLSearchParams({ ...params, "pagination.limit": String(limit) });
    if (key) query.set("pagination.key", key);
    const { body, header } = await request(`${path}?${query}`, { headers });
    const items = body?.[field];
    if (!Array.isArray(items)) throw new LcdError(`GET ${path}: the reply has no ${field} list`, { retryable: false });
    return { items, key, nextKey: body.pagination?.next_key || null, header };
  }

  /** Every page of a list endpoint, in order. Throws when the node returns a key it already returned (a loop). */
  async function* pages(path, options = {}) {
    const seen = new Set();
    let next = options.key ?? null;
    for (;;) {
      const current = await page(path, { ...options, key: next });
      yield current;
      if (!current.nextKey) return;
      if (seen.has(current.nextKey) || current.nextKey === next) throw new LcdError(`GET ${path}: the node repeated page key ${current.nextKey}`, { retryable: false });
      seen.add(current.nextKey);
      next = current.nextKey;
    }
  }

  return { urls: roots, request, getJson, page, pages, stats: () => ({ ...stats }) };
}
