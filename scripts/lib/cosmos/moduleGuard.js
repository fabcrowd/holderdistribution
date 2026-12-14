/**
 * Onboarding guard: every module account of a Cosmos chain that holds the coin must be classified (modules.js) or be
 * a staking pool (scan.js moves the pools' coin to the delegators). A funded module account nobody classified would
 * be listed as a retail holder, so the scaffold refuses instead of shipping it.
 */
import { cosmosConfig } from "./scan.js";
import { cosmosModules } from "./modules.js";

export const STAKING_POOL_MODULES = Object.freeze(["bonded_tokens_pool", "not_bonded_tokens_pool"]);

/** The module accounts with a positive balance that no one classified. `accounts`: [{ name, address, balance }], balance a bigint or integer string. */
export function unclassifiedModuleHoldings(chain, accounts) {
  const known = new Set([...STAKING_POOL_MODULES, ...cosmosModules(chain).map((m) => m.name)]);
  return accounts.filter((a) => !known.has(a.name) && BigInt(a.balance) > 0n).map((a) => ({ name: a.name, address: a.address, balance: BigInt(a.balance) }));
}

/** The text of the refusal (--write) or warning (dry run), with the fix; empty string when nothing is unclassified. */
export function moduleGuardMessage(chain, holdings) {
  if (holdings.length === 0) return "";
  const { denom, symbol } = cosmosConfig(chain);
  const lines = holdings.map((h) => `  ${h.name}  ${h.address}  ${h.balance} ${denom}`);
  return (
    `${chain.name ?? chain.key} has module accounts holding ${symbol} that no classification covers:\n${lines.join("\n")}\n` +
    `Fix: add each to the chain preset's moduleAccounts in scripts/lib/cosmos/presets.js with a class ("treasury" for protocol-controlled funds, "escrow" for users' funds held by a module), e.g. { name: "${holdings[0].name}", class: "escrow", label: "..." }. Otherwise it is listed as a retail holder.`
  );
}

const trimDenomBalance = (reply) => BigInt(reply?.balance?.amount ?? "0");

/** Every module account of the chain with its balance of the coin's denom, read through the LCD client (failover and retries live in it). */
export async function fetchModuleAccountBalances(chain, client) {
  const { denom } = cosmosConfig(chain);
  const reply = await client.getJson("/cosmos/auth/v1beta1/module_accounts");
  const out = [];
  for (const a of reply?.accounts ?? []) {
    const address = a.base_account?.address ?? a.address;
    if (!a.name || !address) continue;
    const bal = await client.getJson(`/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=${encodeURIComponent(denom)}`);
    out.push({ name: a.name, address, balance: trimDenomBalance(bal) });
  }
  return out;
}
