/**
 * Cosmos block clock. Heights are consecutive integers and block times are non-decreasing, so the first height
 * at or after a UTC instant is found by searching block headers (`/cosmos/base/tendermint/v1beta1/blocks/{h}`).
 * The search gallops back from the head (a UTC midnight is hours or days old, and the public nodes keep only
 * recent history, with different floors: polkachu 1.4M blocks, ecostake 5M), then bisects the bracket, so it
 * touches only heights a node near the head still holds: about 30 reads. Timestamps are unix seconds (fractional).
 *
 * A node that no longer holds a probed height answers an error; the clock throws (never a guess), which tells the
 * operator to use an LCD with a longer history.
 */
import { findFirstBlockAtOrAfter } from "../dayBlocks.js";

const BLOCK_PATH = (height) => `/cosmos/base/tendermint/v1beta1/blocks/${height}`;
// About one day of Cronos POS blocks (5.6 s); the step doubles from here.
const GALLOP_START = 15_000;

const secondsOf = (block, where) => {
  const ms = Date.parse(block?.block?.header?.time ?? "");
  if (!Number.isFinite(ms)) throw new Error(`cosmos ${where} has no block time`);
  return ms / 1000;
};

/** `clientOrFactory`: an LCD client, or a function returning one (built on first use, so a clock can be made before its chain is complete). */
export function createCosmosClock(clientOrFactory) {
  let made = null;
  const lcd = () => (typeof clientOrFactory === "function" ? (made ??= clientOrFactory()) : clientOrFactory);
  async function latest() {
    const client = lcd();
    const reply = await client.getJson(BLOCK_PATH("latest"));
    const height = Number(reply?.block?.header?.height);
    if (!Number.isSafeInteger(height) || height < 1) throw new Error("cosmos blocks/latest has no height");
    return { height, timestamp: secondsOf(reply, "blocks/latest") };
  }

  async function timeOf(height) {
    return secondsOf(await lcd().getJson(BLOCK_PATH(height)), `block ${height}`);
  }

  /**
   * First height whose block time is >= targetSeconds, or null when the head is still older. Throws when the
   * node no longer holds the heights the search needs (the answer would be a guess).
   */
  async function firstAtOrAfter(targetSeconds) {
    const head = await latest();
    if (head.timestamp < targetSeconds) return null;
    let hi = head.height;
    let lo = 1;
    for (let step = GALLOP_START; ; step *= 2) {
      const probe = hi - step;
      if (probe < 1) break;
      let t;
      try {
        t = await timeOf(probe);
      } catch (error) {
        throw new Error(`cosmos: height ${probe} is not available on the node (${error.message}); its history does not reach ${new Date(targetSeconds * 1000).toISOString()}, use an LCD with a longer history`);
      }
      if (t < targetSeconds) {
        lo = probe;
        break;
      }
      hi = probe;
    }
    return findFirstBlockAtOrAfter(targetSeconds, timeOf, lo, hi);
  }

  return { latest, timeOf, firstAtOrAfter };
}
