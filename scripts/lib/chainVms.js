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
 *   scansForwardFromCheckpoint the scan runs forward from the checkpoint's block, so a checkpoint already past the
 *                              settled block cannot be read at it. Hedera reads a whole snapshot at any past time
 *   historyBackfill            "replay" when the holders-history backfill workflow can rebuild the vm, else "none"
 *   cexSource                  where CEX wallets come from: "spellbook" (Dune sync), "list" (answers file only), "none"
 *   cexHistory                 the treasury CEX-history workflow can read the vm
 */
export const VM_CAPS = Object.freeze({
  evm: Object.freeze({ nativeAsset: false, pinsToBlock: true, scansForwardFromCheckpoint: true, historyBackfill: "replay", cexSource: "spellbook", cexHistory: true }),
  solana: Object.freeze({ nativeAsset: false, pinsToBlock: false, scansForwardFromCheckpoint: false, historyBackfill: "replay", cexSource: "list", cexHistory: false }),
  hedera: Object.freeze({ nativeAsset: true, pinsToBlock: true, scansForwardFromCheckpoint: false, historyBackfill: "none", cexSource: "list", cexHistory: false }),
});

export const CHAIN_VMS = Object.freeze(Object.keys(VM_CAPS));

/** The vms whose capability `pick(caps)` is truthy, in CHAIN_VMS order. */
export const vmsWith = (pick) => CHAIN_VMS.filter((vm) => pick(VM_CAPS[vm]));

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
export const VM_CHAIN_FIELDS = Object.freeze({ hedera: Object.freeze(["mirrorUrl", "rangeWidth"]) });
