/**
 * The chains whose own coin can be onboarded (no token contract): one row per chain key, the single table the
 * coin resolver, the onboarding CLI, the answers validator and add-project read.
 *   vm          the adapter that scans the chain (chainAdapters.js)
 *   coingecko   the CoinGecko coin id of the native coin (resolveCoin.js maps it back to the chain)
 *   chain       the chains[] entry fields that do not depend on the owner (everything but key, bridge, origin, asset, contracts)
 *   decimals    the coin's decimals when the chain fixes them (a Cosmos preset), else null (the CLI spec gives them)
 * A Cosmos chain is a row built from its preset (scripts/lib/cosmos/presets.js): onboarding a new native Cosmos
 * coin is one preset plus one entry in COSMOS_NATIVE_COINS, never new code.
 */
import { COSMOS_CHAIN_PRESETS } from "./cosmos/presets.js";

/** Cosmos presets whose coin can be onboarded, with the CoinGecko id of that coin. cronos-pos and cronos stay out until their flow source exists. */
export const COSMOS_NATIVE_COINS = Object.freeze({ kava: "kava" });

const fromPreset = (key, coingecko) => {
  const { key: _key, asset, ...chain } = COSMOS_CHAIN_PRESETS[key];
  return Object.freeze({ vm: chain.vm, coingecko, chain: Object.freeze(chain), decimals: asset.decimals });
};

export const NATIVE_CHAINS = Object.freeze({
  hedera: Object.freeze({ vm: "hedera", coingecko: "hedera-hashgraph", chain: Object.freeze({ name: "Hedera", vm: "hedera" }), decimals: null }),
  ...Object.fromEntries(Object.entries(COSMOS_NATIVE_COINS).map(([key, coingecko]) => [key, fromPreset(key, coingecko)])),
});

/** CoinGecko coin id -> chain key, for the native coins an adapter can onboard. */
export const NATIVE_COINS = Object.freeze(Object.fromEntries(Object.entries(NATIVE_CHAINS).map(([chain, n]) => [n.coingecko, chain])));

export const isNativeChain = (key) => Object.hasOwn(NATIVE_CHAINS, key ?? "");

/** The vm of a native chain key, or null. */
export const nativeChainVm = (key) => (isNativeChain(key) ? NATIVE_CHAINS[key].vm : null);

/** chains[] entry of a native chain from its table row: `decimals` from the CLI spec (checked against the row when the chain fixes them). */
export function nativeChainEntry(key, decimals, index = 0) {
  if (!isNativeChain(key)) throw new Error(`${key} is not a native-coin chain (${Object.keys(NATIVE_CHAINS).join(", ")})`);
  const row = NATIVE_CHAINS[key];
  if (row.decimals !== null && row.decimals !== decimals) throw new Error(`--chain ${key}:native:${decimals}: ${key} has ${row.decimals} decimals`);
  return { key, ...row.chain, bridge: "native", ...(index === 0 ? { origin: true } : {}), asset: { kind: "native", decimals }, contracts: {} };
}
