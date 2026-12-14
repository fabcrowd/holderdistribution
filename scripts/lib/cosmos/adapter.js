/**
 * Cosmos SDK chain adapter (vm: "cosmos"). Loaded ONLY through chainAdapters.loadChainAdapter("cosmos").
 * Native coin of a Cosmos SDK chain (a bank denom) from public LCD nodes, no key. scanChain() returns the same
 * pieces as the Solana and Hedera adapters (balances Map, tokenTotals, checkpointData, tokenAccountOwners) plus
 * the staking `positions`.
 *
 * Chain entry (chains[] in the project config):
 *   asset: { kind: "native", decimals }   denom                    the bank denom
 *   lcdUrls: [https://...]                 failover order
 *   bech32Prefix                           the account prefix ("cro", "crc"); needed for bech32 module accounts
 *   addressFormat: "bech32" | "hex"        how holder rows are stored (scripts/lib/cosmos/address.js)
 *   staking: "cosmos"                      optional: move delegations and unbonding entries off the pool accounts
 *   symbol, pageLimit                      optional
 *
 * Holder rule (the repo-wide explorer-parity rule): every account with a positive balance is listed, with no
 * floor and module accounts included; classification happens later.
 */
import { chainExplorerUrl } from "../chainAdapters.js";
import { normalizeCosmosAddress } from "./address.js";
import { createCosmosClock } from "./clock.js";
import { createLcdClient } from "./lcd.js";
import { createCosmosLedger } from "./ledger.js";
import { cosmosConfig, rawToNumber, resumeProblem, scanSnapshot } from "./scan.js";

const CLIENT_KEYS = { fetch: "fetch", sleep: "sleep", random: "random", maxAttempts: "maxAttempts", timeoutMs: "timeoutMs", baseMs: "baseMs" };

function clientFor(chain, opts = {}) {
  if (opts.client) return opts.client;
  const overrides = Object.fromEntries(Object.entries(CLIENT_KEYS).filter(([k]) => opts[k] !== undefined).map(([k, to]) => [to, opts[k]]));
  return createLcdClient({ urls: chain?.lcdUrls ?? [], ...overrides });
}

const addressOptions = (chain) => ({ format: chain?.addressFormat ?? "bech32", hrp: chain?.bech32Prefix ?? null });
const supplyPath = (denom) => `/cosmos/bank/v1beta1/supply/by_denom?denom=${encodeURIComponent(denom)}`;

export const cosmosAdapter = {
  vm: "cosmos",

  async health(chain, opts = {}) {
    const client = clientFor(chain, opts);
    await client.getJson(supplyPath(cosmosConfig(chain).denom));
    return client.urls;
  },

  normalizeAddress: (chain, address) => normalizeCosmosAddress(address, addressOptions(chain)),

  isAddress: (chain, address) => normalizeCosmosAddress(address, addressOptions(chain)) !== null,

  // Reads are live (VM_CAPS pinsToBlock false); the clock maps a UTC instant to a height for the flow scan's day windows.
  clock: (chain, opts = {}) => createCosmosClock(() => clientFor(chain, opts)),

  /** The LCD client the other methods use (failover and retries live in it; share one across a run). */
  lcdClient: (chain, opts = {}) => clientFor(chain, opts),

  /** Exchange-flow scan, classification and config helpers (lib/cosmos/flows.js), loaded on demand. */
  flows: () => import("./flows.js"),

  /** Wallet-flow scan, report helpers and developer-wallet ledger source (lib/cosmos/walletFlows.js), loaded on demand. */
  walletFlows: () => import("./walletFlows.js"),

  /** The LedgerAdapter (lib/adapter/contract.js) for a chain, over one LCD client. */
  ledger: (chain, opts = {}) => createCosmosLedger(cosmosConfig(chain), { client: clientFor(chain, opts) }),

  explorerUrl: (chain, kind, id) => chainExplorerUrl({ ...chain, vm: "cosmos" }, kind, id),

  /** Native coin: the token argument is ignored. Supply is exact base units plus a human number. */
  async tokenMeta(chain, _token, opts = {}) {
    const cfg = cosmosConfig(chain);
    const supplyRaw = BigInt((await clientFor(chain, opts).getJson(supplyPath(cfg.denom))).amount.amount);
    return { symbol: cfg.symbol, name: chain.name ?? cfg.symbol, decimals: cfg.decimals, supplyRaw, supply: rawToNumber(supplyRaw, cfg.decimals) };
  },

  /**
   * Classification a project on this chain's native coin starts with (onboard.js writes it): the module accounts
   * (modules.js) as exclusions, the buckets they fill, and the job limits of a full denom_owners crawl. Merged with
   * the owner's answers file, never instead of it: wallets, DEX pools, the CEX list and large holders stay the owner's.
   * The limits are an estimate (a crawl reads 1000 owners a page; the live Kava probe of 2026-12-13 gives the rate in
   * the PR), to be replaced by the first full nightly's measured time.
   */
  async nativeClassification(chain) {
    const { cosmosModuleExclusions } = await import("./modules.js");
    return {
      exclusions: cosmosModuleExclusions(chain),
      contracts: {},
      treasuryCategories: ["treasury"],
      circulatingSubtract: ["treasury", "holdings", "team"],
      // nightly.waivers (config/nightly-jobs.json ids): the data sets whose job needs a capability this vm lacks (VM_CAPS).
      nightlyWaivers: {
        "history-gaps": "fill-history-gaps.js only repairs EVM block-timestamp gaps; a Cosmos coin's history is forward-only from its first snapshot (the LCD cannot replay past balances).",
        "cex-candidates": "detect-cex-candidates.js scans an EVM transfer graph only; Cosmos exchange accounts come from reviewed lists (answers file cex section).",
      },
      workflowTimeoutMinutes: 270,
      holdersScanTimeoutMinutes: 120,
    };
  },

  /** Pre-scaffold check (onboard.js): text naming every module account that holds the coin and has no class (moduleGuard.js), "" when none. */
  async nativeGuard(chain, opts = {}) {
    const guard = await import("./moduleGuard.js");
    const holdings = guard.unclassifiedModuleHoldings(chain, await guard.fetchModuleAccountBalances(chain, clientFor(chain, opts)));
    return guard.moduleGuardMessage(chain, holdings);
  },

  /**
   * Answers a native coin of this vm decides itself, in the answers-file shape (onboarding-answers/1), so the template
   * starts with them filled: no history replay exists (forward-only), and staking is the chain's own module, which
   * scan.js already moves from the pool accounts to the delegators (stake.js), so there is no contract to list.
   */
  nativeAnswerDefaults(chain) {
    return {
      historyStart: "forward-only",
      staking: {
        decision: "none",
        evidence: `Cosmos SDK staking module (chain entry staking: "${chain?.staking ?? "cosmos"}"): delegations and unbonding entries are read from the LCD and moved off the bonded and not-bonded pool accounts to the delegators by scripts/lib/cosmos/stake.js; there is no staking contract to list.`,
        contracts: [],
      },
    };
  },

  /** Why a saved scan state cannot be resumed, or null when it can. */
  resumeProblem: (chain, resume) => resumeProblem(resume, { denom: chain?.denom, chain: chain?.key }),

  async scanHolders(chain, _token, opts = {}) {
    const scan = await this.scanChain(chain, opts);
    return { holders: [...scan.balances].map(([address, balance]) => ({ address, balance })), meta: scan.meta, scan };
  },

  /**
   * Snapshot of every holder of the native coin. Rejects (never partial) when a page fails after retries, when the
   * listed rows differ from supply by more than the snapshot allows, or when staking claims exceed their pool account.
   * opts: { logger, resume, onProgress, now (Date factory), client | fetch/sleep/maxAttempts/... }. `pinBlock` is ignored:
   * the scan pins itself to the block before the head when the node allows it.
   */
  async scanChain(chain, opts = {}) {
    const cfg = cosmosConfig(chain);
    const client = clientFor(chain, opts);
    const normalize = (address) => normalizeCosmosAddress(address, addressOptions(chain));
    return scanSnapshot(cfg, { client, normalize, resume: opts.resume ?? null, onProgress: opts.onProgress ?? null, now: opts.now, logger: opts.logger });
  },
};
