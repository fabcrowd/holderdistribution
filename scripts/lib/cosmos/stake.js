/**
 * Staking positions of a Cosmos SDK chain, so the holder list adds up to supply.
 *
 * The bank module holds every delegated coin on one of two module accounts: bonded_tokens_pool (delegations
 * to bonded validators) and not_bonded_tokens_pool (delegations to unbonded or unbonding validators, plus every
 * unbonding-delegation entry). So the bank owner list already sums to supply and the stake sits on those two
 * accounts; adding delegations on top would count it twice. attributeStake() moves each delegator's share off
 * the pool account onto the delegator, the same way the EVM scan re-attributes a staking contract's balance. What
 * cannot be attributed (rounding dust of shares to tokens) stays on the pool account.
 *
 * Position kinds served: "bonded" (a delegation, whether its validator is bonded or not) and "unbonding".
 */
import { LCD_PAGE_LIMIT } from "./lcd.js";

export const BONDED_POOL = "bonded_tokens_pool";
export const NOT_BONDED_POOL = "not_bonded_tokens_pool";
export const POSITION_KINDS = Object.freeze(["bonded", "unbonding"]);
const BOND_STATUS_BONDED = "BOND_STATUS_BONDED";

/**
 * How far delegations may exceed their pool account before the snapshot is refused (parts per million of the
 * pool's balance). On a live (unpinned) crawl the bank list and the delegation pages are read minutes apart, so
 * a few unbondings completing in between are normal; 1000 ppm is 0.1% of the pool. A pinned crawl reads one
 * height and gets 0: any excess is a defect.
 */
export const LIVE_STAKE_TOLERANCE_PPM = 1000;

const addTo = (map, key, amount) => map.set(key, (map.get(key) ?? 0n) + amount);

/**
 * Reads every validator, its delegations and its unbonding entries.
 * Returns { validators, delegations, unbondingEntries, claims } where each claim is
 * { pool, kind, amounts: Map<address, bigint> } (bigint base units).
 */
export async function collectStake(client, { denom, normalize, headers = {}, pageLimit = LCD_PAGE_LIMIT, log = () => {} }) {
  const claims = {
    bondedToBonded: { pool: BONDED_POOL, kind: "bonded", amounts: new Map() },
    bondedToNotBonded: { pool: NOT_BONDED_POOL, kind: "bonded", amounts: new Map() },
    unbonding: { pool: NOT_BONDED_POOL, kind: "unbonding", amounts: new Map() },
  };
  const stats = { validators: 0, delegations: 0, unbondingEntries: 0 };
  const own = (address, where) => {
    const normalized = normalize(address);
    if (normalized === null) throw new Error(`${where}: ${JSON.stringify(address)} is not a valid address`);
    return normalized;
  };
  for await (const page of client.pages("/cosmos/staking/v1beta1/validators", { field: "validators", limit: pageLimit, headers })) {
    for (const validator of page.items) {
      const operator = validator.operator_address;
      const target = validator.status === BOND_STATUS_BONDED ? claims.bondedToBonded : claims.bondedToNotBonded;
      stats.validators += 1;
      for await (const delegations of client.pages(`/cosmos/staking/v1beta1/validators/${operator}/delegations`, { field: "delegation_responses", limit: pageLimit, headers })) {
        for (const item of delegations.items) {
          if (item.balance?.denom !== denom) continue;
          const amount = BigInt(item.balance.amount);
          if (amount <= 0n) continue;
          addTo(target.amounts, own(item.delegation?.delegator_address, `delegation to ${operator}`), amount);
          stats.delegations += 1;
        }
      }
      for await (const unbonding of client.pages(`/cosmos/staking/v1beta1/validators/${operator}/unbonding_delegations`, { field: "unbonding_responses", limit: pageLimit, headers })) {
        for (const item of unbonding.items) {
          const holder = own(item.delegator_address, `unbonding from ${operator}`);
          for (const entry of item.entries ?? []) {
            const amount = BigInt(entry.balance);
            if (amount <= 0n) continue;
            addTo(claims.unbonding.amounts, holder, amount);
            stats.unbondingEntries += 1;
          }
        }
      }
    }
    log(`staking: ${stats.validators} validators, ${stats.delegations} delegations, ${stats.unbondingEntries} unbonding entries`);
  }
  return { ...stats, claims: Object.values(claims) };
}

/**
 * Moves each claim from its pool account to its holder. `rows` (Map address -> bigint) is edited in place.
 * A pool whose claims exceed its balance is scaled down to the balance when the excess is within
 * `tolerancePpm` of the balance, and refused otherwise. Returns
 * { positions: { bonded: Map, unbonding: Map }, pools: { <pool>: { claimedRaw, attributedRaw, residualRaw, scaled } } }.
 */
export function attributeStake(rows, claims, { poolAddresses, tolerancePpm = LIVE_STAKE_TOLERANCE_PPM }) {
  const positions = { bonded: new Map(), unbonding: new Map() };
  const pools = {};
  for (const pool of new Set(claims.map((c) => c.pool))) {
    const address = poolAddresses[pool];
    const poolClaims = claims.filter((c) => c.pool === pool);
    const claimed = poolClaims.reduce((sum, c) => [...c.amounts.values()].reduce((s, v) => s + v, sum), 0n);
    const available = rows.get(address) ?? 0n;
    const scaled = claimed > available;
    if (scaled && (available === 0n || (claimed - available) * 1_000_000n > available * BigInt(tolerancePpm))) {
      throw new Error(`staking claims on ${pool} (${address}) total ${claimed} but the account holds ${available} (allowed excess ${tolerancePpm} ppm of the balance)`);
    }
    let attributed = 0n;
    for (const claim of poolClaims) {
      for (const [holder, amount] of claim.amounts) {
        const share = scaled ? (amount * available) / claimed : amount;
        if (share <= 0n) continue;
        rows.set(holder, (rows.get(holder) ?? 0n) + share);
        addTo(positions[claim.kind], holder, share);
        attributed += share;
      }
    }
    const left = available - attributed;
    if (left > 0n) rows.set(address, left);
    else rows.delete(address);
    pools[pool] = { address, claimedRaw: claimed, attributedRaw: attributed, residualRaw: left, scaled };
  }
  return { positions, pools };
}
