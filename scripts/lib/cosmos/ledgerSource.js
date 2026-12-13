/**
 * Cosmos side of the developer-wallet ledger (scripts/build-ledger.js). The developer wallets are the registry's
 * project-controlled accounts; a "sent to exchange" event is a transfer from one of them to a CEX-list account
 * (ledger classify: cex_deposit). Like Hedera's source there is no swap decoding and no bot cluster.
 *
 * Incremental: one height cursor per wallet, a per-run time budget, a chain that does not finish reports
 * "partial" in coverage and resumes next run. The stored events are the classified ledger rows (merged by
 * uniqueId); the cursors say how far each wallet was read.
 */
import { rawToNumber } from "./scan.js";
import { scanHash, scanSenderFlows } from "./senderScan.js";

const SECONDS_PER_DAY = 86_400;

/** Ledger transfers (classifyTransfer input) of raw scan events; an inbound transfer from another sender is that sender's own outbound event. */
export function cosmosLedgerTransfers(events, { chain, symbol, senders, decimals, denom }) {
  const isSender = new Set(senders);
  const out = [];
  for (const e of events) {
    const inbound = e.dir === "in";
    if (inbound && isSender.has(e.d)) continue;
    out.push({
      chain,
      hash: e.sig.split(":")[0],
      uniqueId: `${e.sig}:${inbound ? "in" : "out"}:${e.w}:${e.d}:${e.raw}`,
      time: e.t,
      from: inbound ? e.d : e.w,
      to: inbound ? e.w : e.d,
      contract: denom,
      asset: "token",
      symbol,
      amount: rawToNumber(BigInt(e.raw), decimals),
      swap: false,
    });
  }
  return out;
}

/** Cursors to resume from, or none when the checkpoint was made for another sender set or scan. */
export function planLedgerResume({ checkpoint, hash, floor }) {
  if (!checkpoint?.accounts || checkpoint.hash !== hash) return { cursors: {}, rebuilt: Boolean(checkpoint?.accounts) };
  return {
    cursors: Object.fromEntries(Object.entries(checkpoint.accounts).map(([id, c]) => [id, c.until < floor ? { until: floor } : c])),
    rebuilt: false,
  };
}

/**
 * @param {number} p.floor height at or below the start of the history window (senderScan.floorHeight)
 * @returns {Promise<{ transfers: object[], cursor: object, stats: object, rebuilt: boolean, complete: boolean, failed: object[] }>}
 */
export async function scanCosmosLedger({ client, chain, symbol, denom, decimals, txSearch, senders, skip, checkpoint, through, floor, nowSec, historyDays, deadlineMs, logger = console, now = Date.now }) {
  const hash = scanHash(senders, skip);
  const { cursors, rebuilt } = planLedgerResume({ checkpoint, hash, floor });
  const res = await scanSenderFlows({ client, denom, txSearch, senders, cursors, start: floor, through, skip, deadlineMs, logger, now });
  const behind = senders.filter((s) => res.cursors[s].until < through);
  const cut = nowSec - historyDays * SECONDS_PER_DAY;
  return {
    transfers: cosmosLedgerTransfers(res.events.filter((e) => e.t > cut), { chain, symbol, senders, decimals, denom }),
    cursor: { hash, accounts: res.cursors, through, headTime: new Date(nowSec * 1000).toISOString(), backlog: behind.length },
    stats: { ...res.stats, transfers: res.events.length, streams: senders.length, streamsBehind: behind.length },
    rebuilt,
    complete: behind.length === 0 && res.failed.length === 0,
    failed: res.failed,
  };
}
