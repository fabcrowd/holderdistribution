/**
 * Sender scan shared by the Cosmos wallet-flows report (scripts/generate-wallet-flows-cosmos.js) and the
 * developer-wallet ledger (scripts/build-ledger.js): every bank transfer of the native denom in or out of a set
 * of project-controlled accounts (the registry wallets), read from the LCD tx search like the exchange-flow scan
 * (flowScan.js readAccountWindow), in fixed height chunks.
 *
 * An event is { sig, dir: "out"|"in", w: sender-set account, d: the other side, raw: base units (string),
 * t: unix seconds of the transaction, h: its height }. A transfer between two accounts of the set is stored from
 * both sides (dir "out" for the sender, "in" for the receiver); the ledger drops the inbound copy, the report
 * keeps outbound events only. Fee legs (to the fee collector) and chain-paid reward legs (from distribution or
 * mint) are protocol moves, not disbursements, and are not events. Transfers to the staking pools are events:
 * the report labels them staking.
 *
 * Cursors move only after a whole chunk was read and delivered, so a failed page never skips a transfer.
 * A chunk's events are keyed by signature + direction + wallet, so a chunk re-delivered after a crash between
 * the state write and the cursor write is dropped by mergeEvents.
 */
import { createHash } from "node:crypto";
import { readAccountWindow, transfersOf } from "./flowScan.js";

export const SENDER_SCAN_VERSION = 1;
export const CHUNK_HEIGHTS = 20_000;
export const WINDOW_DAYS = 90;
const SECONDS_PER_DAY = 86_400;
/** Margin on the measured block rate when a window start is turned into a height; the exact cut is made by event time. */
export const HEIGHT_MARGIN = 1.1;

/** Hash of what decides a stored sender scan: the sender set, the protocol-account skip set and the scan version. */
export const scanHash = (senders, skip) =>
  createHash("sha256").update(JSON.stringify({ scan: SENDER_SCAN_VERSION, senders: [...senders].sort(), skip: [...skip].sort() })).digest("hex");

export const eventKey = (e) => `${e.sig}|${e.dir}|${e.w}|${e.d}|${e.raw}`;

/**
 * Events of one tx response for sender `account`. `skip` is the protocol-account set (fee collector, distribution,
 * mint) whose legs are not flows.
 */
export function senderEvents(tx, { denom, account, skip }) {
  if (tx.code !== 0 && tx.code !== undefined) return [];
  const t = Date.parse(tx.timestamp ?? "") / 1000;
  const h = Number(tx.height);
  if (!Number.isFinite(t)) throw new Error(`cosmos tx ${tx.txhash} has no timestamp`);
  const out = [];
  for (const x of transfersOf(tx, denom)) {
    if (x.sender === x.recipient) continue;
    if (x.sender === account && !skip.has(x.recipient)) out.push({ sig: `${tx.txhash}:${x.index}`, dir: "out", w: account, d: x.recipient, raw: x.raw.toString(), t, h });
    else if (x.recipient === account && !skip.has(x.sender)) out.push({ sig: `${tx.txhash}:${x.index}`, dir: "in", w: account, d: x.sender, raw: x.raw.toString(), t, h });
  }
  return out;
}

/**
 * Scans every sender from its cursor to `through`.
 * @param {{ getJson: Function }} p.client
 * @param {string[]} p.senders accounts in a fixed order
 * @param {Record<string, { until: number }>} p.cursors previous cursors (missing = start at p.start)
 * @param {number} p.start height a new sender starts after
 * @param {number} p.through last height to read
 */
export async function scanSenderFlows({ client, denom, txSearch, senders, cursors, start, through, skip, deadlineMs = Infinity, onProgress = null, chunk = CHUNK_HEIGHTS, logger = console, now = Date.now }) {
  const next = Object.fromEntries(senders.map((s) => [s, { until: cursors?.[s]?.until ?? start }]));
  const stats = { chunks: 0, transactions: 0, events: 0 };
  const events = [];
  const failed = [];
  let timedOut = false;
  for (const account of senders) {
    while (next[account].until < through) {
      if (now() >= deadlineMs) {
        timedOut = true;
        break;
      }
      const from = next[account].until + 1;
      const to = Math.min(from + chunk - 1, through);
      let fresh = [];
      try {
        const txs = await readAccountWindow(client, account, from, to, { txSearch });
        stats.transactions += txs.length;
        fresh = txs.flatMap((tx) => senderEvents(tx, { denom, account, skip }));
      } catch (e) {
        failed.push({ account, message: String(e?.message ?? e).slice(0, 200) });
        logger.warn?.(`  ${account}: ${failed.at(-1).message}; cursor kept at ${next[account].until}`);
        break;
      }
      stats.chunks += 1;
      stats.events += fresh.length;
      next[account] = { until: to };
      events.push(...fresh);
      if (onProgress) await onProgress({ newEvents: fresh, cursors: { ...next } });
    }
    if (timedOut) break;
  }
  return { cursors: next, events, stats, timedOut, failed, streams: senders };
}

// ---------------------------------------------------------------------------
// Report state (pure)
// ---------------------------------------------------------------------------

export const WALLET_STATE_VERSION = 1;
export const emptyState = ({ hash, key }) => ({ version: WALLET_STATE_VERSION, hash, key, through: null, throughDate: null, cursors: {}, events: [], complete: false });

/** Keep the stored state, or rebuild because it was made for another sender set, scan version or chain key. */
export function planResume({ state, hash, key, floor }) {
  const fresh = (reason) => ({ state: emptyState({ hash, key }), rebuilt: true, reason });
  if (!state || typeof state !== "object") return fresh("no state");
  if (state.version !== WALLET_STATE_VERSION) return fresh("state version changed");
  if (state.hash !== hash) return fresh("sender set or scan version changed");
  if (state.key !== key) return fresh("chain key changed");
  if (!Array.isArray(state.events) || typeof state.cursors !== "object" || state.cursors === null) return fresh("state unreadable");
  const cursors = Object.fromEntries(Object.entries(state.cursors).map(([id, c]) => [id, c.until < floor ? { until: floor } : c]));
  return { state: { ...state, cursors }, rebuilt: false, reason: null };
}

/** Merges events into the state once each. */
export function mergeEvents(state, events) {
  const seen = new Set(state.events.map(eventKey));
  const added = [];
  for (const e of events) {
    const k = eventKey(e);
    if (seen.has(k)) continue;
    seen.add(k);
    added.push(e);
  }
  return { ...state, events: [...state.events, ...added] };
}

/** Drops events at or before the 90-day window floor (exact, by transaction time). */
export const pruneEvents = (events, anchorSec) => events.filter((e) => e.t > anchorSec - WINDOW_DAYS * SECONDS_PER_DAY);

/**
 * A height at or below the true start of the window: `through` minus `days` of blocks at the measured rate, with a
 * margin. The scan may read some extra days; pruneEvents and the ledger floor cut exactly by event time.
 * `rate` is { height, timestamp } of two sampled blocks: [older, newer].
 */
export function floorHeight({ through, days, older, newer }) {
  const secondsPerBlock = (newer.timestamp - older.timestamp) / (newer.height - older.height);
  if (!(secondsPerBlock > 0)) throw new Error("cosmos: the sampled blocks give no block rate");
  return Math.max(1, through - Math.ceil(((days * SECONDS_PER_DAY) / secondsPerBlock) * HEIGHT_MARGIN));
}
