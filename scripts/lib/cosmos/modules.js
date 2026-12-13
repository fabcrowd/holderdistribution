/**
 * Module accounts of a Cosmos SDK chain and how each is classified. A module account has no key: its address is
 * the first 20 bytes of sha256(module name) (address.js moduleAccountAddress), so the chain's own rules, not an
 * owner list, say which accounts they are.
 *   treasury  protocol-controlled supply (the community pool, the fee collector, mint, a chain's inflation
 *             distribution account): counted as Treasury, like the repo's other protocol-held coin.
 *   escrow    users' funds held by a module (governance deposits, DeFi module pools): not holders and not retail.
 * The staking pools (bonded_tokens_pool, not_bonded_tokens_pool) are not listed: scan.js moves their coin to the
 * delegators (stake.js), so only dust stays on them.
 * A chain adds its own modules in its preset (`moduleAccounts` in presets.js, a chain-entry field).
 */
import { moduleAccountAddress } from "./address.js";
import { cosmosConfig } from "./scan.js";

export const STANDARD_MODULES = Object.freeze([
  Object.freeze({ name: "distribution", class: "treasury", label: "Community pool and unclaimed rewards (distribution module)" }),
  Object.freeze({ name: "fee_collector", class: "treasury", label: "Transaction fees in flight (fee_collector module)" }),
  Object.freeze({ name: "mint", class: "treasury", label: "Minting module account (mint module)" }),
  Object.freeze({ name: "gov", class: "escrow", label: "Governance proposal deposits (gov module)" }),
]);

/** The standard modules plus the chain's own, in that order. */
export const cosmosModules = (chain) => [...STANDARD_MODULES, ...(chain?.moduleAccounts ?? [])];

/** exclusions.json content for a chain's module accounts: every address listed, so an account empty today is classified if it is funded. */
export function cosmosModuleExclusions(chain) {
  const cfg = cosmosConfig(chain);
  const rows = cosmosModules(chain).map((m) => ({ ...m, address: moduleAccountAddress(m.name, { format: cfg.format, hrp: cfg.hrp }) }));
  return {
    $comment: `${cfg.name ?? cfg.key} module accounts, derived from the module names by scripts/lib/cosmos/modules.js. Regenerate rather than hand-edit.`,
    addresses: rows.map((r) => r.address),
    labels: Object.fromEntries(
      rows.map((r) => [
        r.address,
        { category: r.class, name: r.label, evidenceTier: "contract-analysis", confidence: "confirmed", note: `Module account "${r.name}": address = first 20 bytes of sha256("${r.name}"), classified by the chain's rules (${r.class}).` },
      ]),
    ),
  };
}
