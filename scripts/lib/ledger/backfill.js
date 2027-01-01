/**
 * History of wallets added after a chain was first scanned. A chain cursor only says "read up to this block" for the
 * wallets it was read with (`scanned`), so an added wallet has a gap before it. New activity is always read first; the
 * gap is then read for the added wallets alone, over as many nights as it needs (`cursor.backfill`).
 */
const lower = (list) => list.map((a) => a.toLowerCase());

/**
 * What is still missing, or null.
 * @param {object|undefined} cursor   the chain's stored cursor, before this run
 * @param {object} p
 * @param {string[]} p.wallets        developer wallets on the chain
 * @param {string[]} p.bots           bot wallets on the chain
 * @param {string[]} [p.lastWallets]  wallets the last report covers on the chain: stands in for a cursor older than `scanned`
 * @returns {{ wallets: string[], toBlock: number, lastBlock: number|null } | null}
 */
export function missingHistory(cursor, { wallets, bots, lastWallets }) {
  if (!Number.isInteger(cursor?.lastBlock)) return null; // never scanned: this run reads the whole window for everyone
  const all = lower([...wallets, ...bots]);
  const pending = (cursor.backfill?.wallets ?? []).filter((a) => all.includes(a));
  const known = cursor.scanned ?? (lastWallets ? lower([...lastWallets, ...bots]) : all);
  const added = all.filter((a) => !known.includes(a) && !pending.includes(a));
  if (added.length) return { wallets: [...pending, ...added], toBlock: cursor.lastBlock, lastBlock: null };
  return pending.length ? { ...cursor.backfill, wallets: pending } : null;
}

/** The cursor to store: `missing` stays on it until its scan reached `toBlock`. */
export function cursorWithHistory(cursor, { wallets, bots, missing, reached = null }) {
  const open = missing && (reached === null || reached < missing.toBlock) ? { ...missing, lastBlock: reached ?? missing.lastBlock } : null;
  const scanned = lower([...wallets, ...bots]).filter((a) => !open?.wallets.includes(a));
  return { ...cursor, scanned, ...(open ? { backfill: open } : {}) };
}
