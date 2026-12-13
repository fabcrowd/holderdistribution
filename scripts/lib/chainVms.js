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
 *   eventFlowScan              the exchange-flow scan reads the node's transaction search by height range (scan-cosmos-flows.js)
 *   blockGapFill               the history gap fill reads blocks by number (fill-history-gaps.js)
 *   cexCandidates              CEX candidate detection runs on the vm (detect-cex-candidates.js)
 */
export const VM_CAPS = Object.freeze({
  evm: Object.freeze({ nativeAsset: false, pinsToBlock: true, scansForwardFromCheckpoint: true, historyBackfill: "replay", cexSource: "spellbook", cexHistory: true, liveFlowScan: false, mirrorFlowScan: false, eventFlowScan: false, blockGapFill: true, cexCandidates: true, flowFeeds: true }),
  solana: Object.freeze({ nativeAsset: false, pinsToBlock: false, scansForwardFromCheckpoint: false, historyBackfill: "replay", cexSource: "list", cexHistory: false, liveFlowScan: true, mirrorFlowScan: false, eventFlowScan: false, blockGapFill: false, cexCandidates: false, flowFeeds: true }),
  hedera: Object.freeze({ nativeAsset: true, pinsToBlock: true, scansForwardFromCheckpoint: false, historyBackfill: "none", cexSource: "list", cexHistory: false, liveFlowScan: false, mirrorFlowScan: true, eventFlowScan: false, blockGapFill: false, cexCandidates: false, flowFeeds: true }),
  cosmos: Object.freeze({ nativeAsset: true, pinsToBlock: false, scansForwardFromCheckpoint: false, historyBackfill: "none", cexSource: "list", cexHistory: false, liveFlowScan: false, mirrorFlowScan: false, eventFlowScan: true, blockGapFill: false, cexCandidates: false, flowFeeds: true }),
});

export const CHAIN_VMS = Object.freeze(Object.keys(VM_CAPS));

/** The vms whose capability `pick(caps)` is truthy, in CHAIN_VMS order. */
export const vmsWith = (pick) => CHAIN_VMS.filter((vm) => pick(VM_CAPS[vm]));

/** The boolean capability names a nightly job may `require`, in addition to a vm name. */
export const VM_CAPABILITIES = Object.freeze(["liveFlowScan", "mirrorFlowScan", "eventFlowScan", "blockGapFill", "cexCandidates"]);

/** The vms that have capability `name` (empty for a name that is not a capability). */
export const vmsWithCapability = (name) => (VM_CAPABILITIES.includes(name) ? vmsWith((c) => c[name] === true) : []);

/**
 * vms whose flow scan walks day windows to the settled end and keeps a day store the feeds are built from
 * (mirrorFlowScan, eventFlowScan): their feeds claim a day only once every account reached that end.
 */
export const vmHasSettledFlowScan = (vm) => VM_CAPS[assertChainVm(vm)].mirrorFlowScan || VM_CAPS[assertChainVm(vm)].eventFlowScan;

/** vms with a flow scan of any kind (a day store under data/<slug>/): the three flow-scan capabilities. */
export const vmHasFlowScan = (vm) => VM_CAPS[assertChainVm(vm)].liveFlowScan || vmHasSettledFlowScan(vm);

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
const httpsUrl = (v) => typeof v === "string" && /^https:\/\/\S+$/.test(v);
const positiveInt = (v) => Number.isInteger(v) && v > 0;
const nonEmptyString = (v) => typeof v === "string" && v.trim() !== "";

/** Value rule of each vm-owned chain field: null when valid, else the end of the error sentence ("<field> <message>"). */
export const CHAIN_FIELD_CHECKS = Object.freeze({
  mirrorUrl: (v) => (httpsUrl(v) ? null : "must be an https URL"),
  rangeWidth: (v) => (positiveInt(v) ? null : "must be a positive integer"),
  lcdUrls: (v) => (Array.isArray(v) && v.length > 0 && v.every(httpsUrl) ? null : "must be a non-empty list of https URLs"),
  denom: (v) => (nonEmptyString(v) ? null : "must be the native coin's bank denom"),
  bech32Prefix: (v) => (typeof v === "string" && /^[a-z][a-z0-9]*$/.test(v) ? null : "must be a lowercase bech32 prefix"),
  addressFormat: (v) => (v === "bech32" || v === "hex" ? null : 'must be "bech32" or "hex"'),
  staking: (v) => (v === "cosmos" ? null : 'must be "cosmos" (or omitted)'),
  symbol: (v) => (nonEmptyString(v) ? null : "must be a non-empty string"),
  moduleAccounts: (v) => (Array.isArray(v) && v.every((m) => /^[a-z][a-z0-9_]*$/.test(m?.name) && ["treasury", "escrow"].includes(m?.class)) ? null : 'must be a list of { name, class: "treasury" | "escrow", label? } module accounts'),
  txSearch: (v) => (v === "query" || v === "events" ? null : 'must be "query" or "events"'),
  pageLimit: (v) => (positiveInt(v) && v <= 1000 ? null : "must be an integer 1-1000"),
});

/** EVM-only chain fields a vm also uses with its own meaning (a Cosmos chain's chainId is its string chain id, not the EVM number). */
export const VM_REUSED_CHAIN_FIELDS = Object.freeze({
  cosmos: Object.freeze(["chainId"]),
});

/** Fields a vm's chain entry cannot do without (beyond asset). */
export const VM_REQUIRED_CHAIN_FIELDS = Object.freeze({
  hedera: Object.freeze([]),
  cosmos: Object.freeze(["denom", "lcdUrls"]),
});

export const VM_CHAIN_FIELDS = Object.freeze({
  hedera: Object.freeze(["mirrorUrl", "rangeWidth"]),
  cosmos: Object.freeze(["lcdUrls", "denom", "bech32Prefix", "addressFormat", "staking", "symbol", "pageLimit", "txSearch", "moduleAccounts"]),
});
