/**
 * Splits one wall-clock scan budget fairly across chains scanned one after another.
 *
 * generate-tier-outflows.js scans its EVM chains in a fixed order under a single
 * TIER_OUTFLOWS_MAX_MS budget. With one shared deadline the first chain could spend
 * all of it: on 2026-12-05 Ethereum's slow public endpoint and Polygon's 500-block cap
 * used the whole 20 minutes and Base got none, so Base sat at 2026-11-29 and the feed's
 * asOf (the earliest chain's last complete day) could never advance after the outage.
 *
 * Each chain gets an equal share of what is left when it starts: remaining / chainsLeft.
 * A chain that finishes early leaves its unused time to the chains after it, and the
 * last chain gets everything that remains, so the total never exceeds the budget.
 */
export function chainScanDeadline({ startedMs, totalMs, nowMs, chainsLeft }) {
  if (!Number.isFinite(totalMs)) return Infinity;
  const remaining = Math.max(0, startedMs + totalMs - nowMs);
  return nowMs + remaining / Math.max(1, chainsLeft);
}
