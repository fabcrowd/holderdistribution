/**
 * Config-driven inputs of the Cosmos flow scan (scripts/scan-cosmos-flows.js, scan-exchange-flows.js,
 * generate-tier-outflows.js): the chain (chains[].vm "cosmos", native bank denom), the labelled exchange accounts
 * (classification.cexWallets), the day-end heights and the feed stamp. Nothing is per token.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import { emptyFlowStore, buildSolanaTierDays } from "../solana/flowFeeds.js";
import { FLOW_CLASSIFIER_VERSION } from "./flowScan.js";
import { datesFromTo, ensureCutoffs, nextDate } from "../dayBlocks.js";
import { projectChainEntries, projectClassificationPath } from "../projects.js";
import { settledBlockFor } from "../asOf.js";
import { moduleAccountAddress, normalizeCosmosAddress } from "./address.js";
import { MODULE_ACCOUNT_NAMES, cosmosConfig } from "./scan.js";
import { effectiveExchangeWallets, projectExchangeLabels } from "../exchangeSet.js";

/** Name of the day store (work dir, not served) the scan writes and the feeds read. */
export const FLOW_STORE_FILE = "cosmos-flow-days.json";
/** Stamp of the tier-outflow counterparty cache this vm's snapshot rows are read under. */
export const FLOW_BASIS_KIND = "cosmos";

/**
 * Cosmos chains of a project with their settings: [{ chain, key, decimals, denom }]. A chain stored as hex
 * (an EVM-style chain whose coin moves through EVM transactions, not bank transfers) is refused: its flows are
 * not in the transfer events this scan reads, and a feed built from part of them would be wrong.
 */
export function cosmosFlowChains(config) {
  return projectChainEntries(config)
    .filter((c) => c.vm === "cosmos")
    .map((chain) => {
      const cfg = cosmosConfig(chain);
      if (cfg.format !== "bech32") {
        throw new Error(`cosmos chain ${chain.key}: the flow scan reads bank transfer events and this chain is stored as ${cfg.format} (EVM value transfers are not bank events); it has no flow source yet`);
      }
      return { chain, key: chain.key, decimals: cfg.decimals, denom: cfg.denom };
    });
}

/** The module account addresses of a chain: transfers with them are fees, rewards and staking, never exchange flows. */
export const cosmosModuleAddresses = (chain) => {
  const cfg = cosmosConfig(chain);
  return new Set([...MODULE_ACCOUNT_NAMES, ...cfg.modules].map((name) => moduleAccountAddress(name, { format: cfg.format, hrp: cfg.hrp })));
};

const addressesOf = (chain, names) => {
  const cfg = cosmosConfig(chain);
  return new Set(names.map((name) => moduleAccountAddress(name, { format: cfg.format, hrp: cfg.hrp })));
};

/** Accounts whose legs are protocol moves in the sender scans: the fee collector, the reward distribution account and the mint. */
export const cosmosProtocolAddresses = (chain) => addressesOf(chain, ["fee_collector", "distribution", "mint"]);

/** The staking pool accounts (bonded and not bonded): a transfer to one is a delegation, labelled "staking" in the wallet-flows report. */
export const cosmosStakingPools = (chain) => addressesOf(chain, ["bonded_tokens_pool", "not_bonded_tokens_pool"]);

/**
 * The project's exchange accounts in config order, addresses normalized. An invalid address or one listed under
 * two exchanges stops the scan: a flow attributed to the wrong exchange is worse than no flow.
 */
export function cosmosFlowAccounts(project, chain) {
  const cfg = cosmosConfig(chain);
  const file = projectClassificationPath(project, "cexWallets");
  let wallets = [];
  if (file) {
    try {
      wallets = JSON.parse(fs.readFileSync(file, "utf8"))?.wallets ?? [];
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  const byId = new Map();
  for (const w of effectiveExchangeWallets(wallets, projectExchangeLabels(project)).wallets) {
    if (typeof w.address !== "string" || !w.address.trim()) continue;
    const id = normalizeCosmosAddress(w.address, { format: cfg.format, hrp: cfg.hrp });
    if (!id) throw new Error(`${project.slug}: cexWallets address ${JSON.stringify(w.address)} is not a ${cfg.hrp ?? "cosmos"} account address`);
    const exchange = String(w.label ?? w.exchange ?? w.walletName ?? "CEX").trim() || "CEX";
    if (byId.has(id) && byId.get(id) !== exchange) throw new Error(`${project.slug}: ${id} is listed under ${byId.get(id)} and ${exchange}`);
    byId.set(id, exchange);
  }
  return [...byId].map(([id, exchange]) => ({ id, exchange }));
}

/**
 * Last height of each day from `firstDate` to `lastDate`: cutoff[D+1]-1. Missing cutoffs are resolved with the
 * chain's clock and saved to date-blocks.json; known ends are kept (`known`: { date: { block } }). Returns
 * { ends: { date: { block } } } for the day before firstDate through lastDate, and `startBlock`, the end of the
 * day before firstDate.
 */
export async function resolveDayEnds(project, { key, clock, firstDate, lastDate, known = {}, root, io }) {
  const before = (d) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const days = datesFromTo(before(firstDate), lastDate);
  const cutoffs = await ensureCutoffs(project, datesFromTo(firstDate, nextDate(lastDate)), {
    resolvers: { [key]: (target) => clock.firstAtOrAfter(target) },
    root,
    io,
  });
  const ends = {};
  for (const date of days) {
    if (known[date]) {
      ends[date] = known[date];
      continue;
    }
    const block = settledBlockFor(cutoffs, key, date);
    if (block == null) throw new Error(`${key}: no cutoff for ${nextDate(date)}; cannot place the end of ${date}`);
    ends[date] = { block };
  }
  return { ends, startBlock: ends[before(firstDate)].block };
}

/**
 * Feed stamp of a Cosmos flow feed from exchange-flow-checkpoint.json chains.<key>. Only a scan that reached
 * the settled end of its target day on every account claims that day; anything else claims none.
 */
export function cosmosFlowAsOf(state, key, setHash = undefined) {
  const stale = setHash !== undefined && state?.setHash !== setHash; // scanned for another account set or classifier
  if (stale || state?.complete !== true || !state.throughDate || !Number.isInteger(state.throughBlock)) {
    return { date: null, blocks: {}, settled: false, incomplete: [key] };
  }
  return { date: state.throughDate, blocks: { [key]: state.throughBlock }, settled: true };
}

/** Stamp of what a stored scan means: the classifier version and the sorted (account, exchange) set. Config order does not matter. */
export function flowSetHash(accounts) {
  const pairs = accounts.map((a) => [a.id, a.exchange]).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
  return createHash("sha256").update(JSON.stringify([FLOW_CLASSIFIER_VERSION, pairs])).digest("hex").slice(0, 16);
}

/**
 * Decides whether the stored scan of one chain can be resumed. Any change that makes the stored flows differ from
 * a fresh scan of the current inputs (missing day store, other floor, other account set or classifier, or a
 * checkpoint without a stamp) discards that chain's cursors and day rows so the scan rebuilds from `since`.
 * Other chains' keys in `store` and `checkpoint` are never touched.
 * @returns {{ prev: object|null, store: object, setHash: string, reason: string|null }}
 */
export function planFlowResume({ prev, store, since, accounts, key }) {
  const setHash = flowSetHash(accounts);
  let reason = null;
  if (prev && !store) reason = "its day store is missing";
  else if (prev && prev.since !== since) reason = `the floor changed (${prev.since} -> ${since})`;
  else if (prev && !prev.setHash) reason = "the checkpoint has no account-set stamp";
  else if (prev && prev.setHash !== setHash) reason = "the exchange account set or the classifier changed";
  const keep = prev && reason === null;
  const base = store ?? emptyFlowStore();
  const chains = { ...base.chains };
  if (!keep) delete chains[key];
  return { prev: keep ? prev : null, store: { ...base, chains }, setHash, reason };
}

/** Day-store counterparty bucket for flow whose counterparty is not a tiered holder. */
export const UNATTRIBUTED_TIER = "unattributed";

/**
 * Tier-outflow day buckets of a Cosmos store. Nothing is dropped: a counterparty with no tier (new account,
 * excluded, another exchange) and every day before the first holder snapshot land in `unattributed`, so per day
 * the tier volumes plus `unattributed` equal that day's exchange in/out. `tierAt(date)` is a Map owner -> tier.
 */
export function buildTierDays(store, { decimals, tierAt }) {
  return buildSolanaTierDays(store, {
    decimals,
    firstSnapshotDate: "0000-01-01",
    tierAt: (date) => {
      const tiers = tierAt(date);
      return { get: (owner) => tiers.get(owner) ?? UNATTRIBUTED_TIER };
    },
  });
}
