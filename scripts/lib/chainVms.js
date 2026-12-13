/**
 * The set of chain VMs and the facts about them that shared code needs
 * synchronously (no adapter load). Import-free on purpose so low-level
 * modules (address.js, asOf.js) can use it without pulling in rpc code.
 * Adapter behaviour (scans, clocks, explorer links) lives in chainAdapters.js.
 */
/**
 * What each vm can do, as data. Every flag below is read through a helper (vmPinsToBlock and friends) or a
 * derived set, so adding a vm is one row here instead of an edit to several name lists.
 *   nativeAsset                chains[] entry declares `asset: { kind: "native", decimals }` instead of `tokens[]`
 *   pinsToBlock                reads can be pinned to a day-boundary block; the rest read "live" (unsettled).
 *                              Hedera: a mirror snapshot at or before the block's end, settled forward by replay (lib/hedera/settle.js)
 *                              Cosmos: false by default. An LCD reads one height only when it honors x-cosmos-block-height; the scan probes that
 *                              itself and pins its own crawl (lib/cosmos/scan.js), but no day cutoff is resolved to a block
 *   scansForwardFromCheckpoint the scan runs forward from the checkpoint's block, so a checkpoint already past the
 *                              settled block cannot be read at it. Hedera reads a whole snapshot at any past time
 *   historyBackfill            "replay" when the holders-history backfill workflow can rebuild the vm, else "none"
 *   cexSource                  where CEX wallets come from: "spellbook" (Dune sync), "list" (answers file only), "none"
 *   cexHistory                 the treasury CEX-history workflow can read the vm
 *   flowFeeds                  the exchange-flow, tier-outflow, wallet-flow and ledger steps of the onboarding runner can read the vm
 *                              (STEP_VMS in onboardRun.js); false stops those steps with a reason instead of dispatching a workflow that cannot read it
 * Nightly-job capabilities (config/nightly-jobs.json `requires`; a project has one when a chain of a vm with it is declared):
 *   liveFlowScan               the exchange-flow scan reads live RPC history (scan-solana-flows.js)
 *   mirrorFlowScan             the exchange-flow scan reads a mirror node (scan-hedera-flows.js)
 *   blockGapFill               the history gap fill reads blocks by number (fill-history-gaps.js)
 *   cexCandidates              CEX candidate detection runs on the vm (detect-cex-candidates.js)
 */
export const VM_CAPS = Object.freeze({
  evm: Object.freeze({ nativeAsset: false, pinsToBlock: true, scansForwardFromCheckpoint: true, historyBackfill: "replay", cexSource: "spellbook", cexHistory: true, liveFlowScan: false, mirrorFlowScan: false, blockGapFill: true, cexCandidates: true, flowFeeds: true }),
  solana: Object.freeze({ nativeAsset: false, pinsToBlock: false, scansForwardFromCheckpoint: false, historyBackfill: "replay", cexSource: "list", cexHistory: false, liveFlowScan: true, mirrorFlowScan: false, blockGapFill: false, cexCandidates: false, flowFeeds: true }),
  hedera: Object.freeze({ nativeAsset: true, pinsToBlock: true, scansForwardFromCheckpoint: false, historyBackfill: "none", cexSource: "list", cexHistory: false, liveFlowScan: false, mirrorFlowScan: true, blockGapFill: false, cexCandidates: false, flowFeeds: true }),
  cosmos: Object.freeze({ nativeAsset: true, pinsToBlock: false, scansForwardFromCheckpoint: false, historyBackfill: "none", cexSource: "list", cexHistory: false, liveFlowScan: false, mirrorFlowScan: false, blockGapFill: false, cexCandidates: false, flowFeeds: false }),
});

export const CHAIN_VMS = Object.freeze(Object.keys(VM_CAPS));

/** The vms whose capability `pick(caps)` is truthy, in CHAIN_VMS order. */
export const vmsWith = (pick) => CHAIN_VMS.filter((vm) => pick(VM_CAPS[vm]));

/** The boolean capability names a nightly job may `require`, in addition to a vm name. */
export const VM_CAPABILITIES = Object.freeze(["liveFlowScan", "mirrorFlowScan", "blockGapFill", "cexCandidates"]);

/** The vms that have capability `name` (empty for a name that is not a capability). */
export const vmsWithCapability = (name) => (VM_CAPABILITIES.includes(name) ? vmsWith((c) => c[name] === true) : []);

/** Env flag of a capability: liveFlowScan -> HD_CAP_LIVE_FLOW_SCAN. */
export const capabilityFlagName = (name) => `HD_CAP_${name.replace(/([A-Z])/g, "_$1").toUpperCase()}`;

/** { HD_CAP_<NAME>: "true"|"false" } for a project that declares chains on `vms`. */
export function capabilityFlags(vms) {
  const have = new Set(vms);
  return Object.fromEntries(VM_CAPABILITIES.map((n) => [capabilityFlagName(n), vmsWithCapability(n).some((vm) => have.has(vm)) ? "true" : "false"]));
}

/** Throws for a vm that has no adapter, so an unknown vm can never pass as EVM or Solana. */
export function assertChainVm(vm) {
  if (!CHAIN_VMS.includes(vm)) throw new Error(`unknown chain vm ${JSON.stringify(vm)} (supported: ${CHAIN_VMS.join(", ")})`);
  return vm;
}

/** The vm of one chains[] entry: explicit `vm`, else "solana" for key "solana", else "evm". Not validated. */
export function resolveChainVm(chain) {
  if (chain?.vm) return chain.vm;
  if (chain?.key === "solana") return "solana";
  return "evm";
}

/** vms whose reads can be pinned to a day-boundary block; the rest read "live" (unsettled). */
export const vmPinsToBlock = (vm) => VM_CAPS[assertChainVm(vm)].pinsToBlock;

/** vms whose scan runs forward from the checkpoint's block, so a checkpoint past the settled block cannot be read at it. */
export const vmScansForwardFromCheckpoint = (vm) => VM_CAPS[assertChainVm(vm)].scansForwardFromCheckpoint;

/** vms whose chains[] entry declares `asset: { kind: "native", decimals }` instead of `tokens[]`. */
export const vmUsesNativeAsset = (vm) => VM_CAPS[assertChainVm(vm)].nativeAsset;

/** Chain-entry fields only one vm understands; a derived chain copies them through, any other vm rejects them. */
export const VM_CHAIN_FIELDS = Object.freeze({
  hedera: Object.freeze(["mirrorUrl", "rangeWidth"]),
  cosmos: Object.freeze(["lcdUrls", "denom", "bech32Prefix", "addressFormat", "staking", "symbol", "pageLimit"]),
});
