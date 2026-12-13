import { describe, expect, it } from "vitest";
import { CHAIN_VMS, VM_CAPS, VM_CAPABILITIES, vmsWithCapability, capabilityFlags, vmPinsToBlock, vmScansForwardFromCheckpoint, vmUsesNativeAsset } from "./chainVms.js";
import { loadChainAdapter } from "./chainAdapters.js";
import { STEP_VMS } from "./onboardRun.js";

const setOf = (pick) => CHAIN_VMS.filter(pick).sort();

describe("VM_CAPS", () => {
  it("keeps the vm list", () => {
    expect([...CHAIN_VMS]).toEqual(["evm", "solana", "hedera", "cosmos"]);
  });

  it("derives the same flag sets as the old literals", () => {
    expect(setOf(vmPinsToBlock)).toEqual(["evm", "hedera"]);
    expect(setOf(vmScansForwardFromCheckpoint)).toEqual(["evm"]);
    expect(setOf(vmUsesNativeAsset)).toEqual(["cosmos", "hedera"]);
  });

  it("derives STEP_VMS equal to the old literal, and cosmos in every flow, tier and ledger step now that its feeds are built", () => {
    expect(STEP_VMS).toEqual({
      "cex-wallets": ["evm"],
      history: ["evm", "solana"],
      "exchange-flows": ["evm", "solana", "hedera", "cosmos"],
      "treasury-cex-history": ["evm"],
      "tier-outflows": ["evm", "solana", "hedera", "cosmos"],
      "wallet-flows": ["evm", "solana", "hedera", "cosmos"],
      ledger: ["evm", "solana", "hedera", "cosmos"],
    });
  });

  it("is frozen and gives every vm every field", () => {
    expect(Object.isFrozen(VM_CAPS)).toBe(true);
    for (const vm of CHAIN_VMS) expect(Object.keys(VM_CAPS[vm]).sort()).toEqual(["blockGapFill", "cexCandidates", "cexHistory", "cexSource", "eventFlowScan", "flowFeeds", "historyBackfill", "liveFlowScan", "mirrorFlowScan", "nativeAsset", "pinsToBlock", "scansForwardFromCheckpoint"]);
  });

  it("maps each nightly capability to the vm the old `requires` named", () => {
    expect(vmsWithCapability("liveFlowScan")).toEqual(["solana"]);
    expect(vmsWithCapability("mirrorFlowScan")).toEqual(["hedera"]);
    expect(vmsWithCapability("eventFlowScan")).toEqual(["cosmos"]);
    expect(vmsWithCapability("blockGapFill")).toEqual(["evm"]);
    expect(vmsWithCapability("cexCandidates")).toEqual(["evm"]);
    expect(vmsWithCapability("evm")).toEqual([]);
    for (const n of VM_CAPABILITIES) expect(typeof VM_CAPS.evm[n]).toBe("boolean");
  });

  it("derives HD_CAP_* flags equal to the old HD_SOLANA_FLOWS / HD_HEDERA_FLOWS / HD_HAS_EVM truth table", () => {
    const flags = (vms) => capabilityFlags(vms);
    expect(flags([])).toEqual({ HD_CAP_LIVE_FLOW_SCAN: "false", HD_CAP_MIRROR_FLOW_SCAN: "false", HD_CAP_EVENT_FLOW_SCAN: "false", HD_CAP_BLOCK_GAP_FILL: "false", HD_CAP_CEX_CANDIDATES: "false" });
    expect(flags(["evm"])).toMatchObject({ HD_CAP_LIVE_FLOW_SCAN: "false", HD_CAP_MIRROR_FLOW_SCAN: "false", HD_CAP_BLOCK_GAP_FILL: "true", HD_CAP_CEX_CANDIDATES: "true" });
    expect(flags(["solana"])).toMatchObject({ HD_CAP_LIVE_FLOW_SCAN: "true", HD_CAP_MIRROR_FLOW_SCAN: "false", HD_CAP_BLOCK_GAP_FILL: "false" });
    expect(flags(["hedera"])).toMatchObject({ HD_CAP_LIVE_FLOW_SCAN: "false", HD_CAP_MIRROR_FLOW_SCAN: "true", HD_CAP_BLOCK_GAP_FILL: "false" });
    expect(flags(["cosmos"])).toMatchObject({ HD_CAP_EVENT_FLOW_SCAN: "true", HD_CAP_LIVE_FLOW_SCAN: "false", HD_CAP_MIRROR_FLOW_SCAN: "false", HD_CAP_BLOCK_GAP_FILL: "false" });
    expect(flags(["evm", "solana", "hedera"])).toMatchObject({ HD_CAP_LIVE_FLOW_SCAN: "true", HD_CAP_MIRROR_FLOW_SCAN: "true", HD_CAP_BLOCK_GAP_FILL: "true" });
  });

  it("keeps the loader's error for an unknown vm", async () => {
    await expect(loadChainAdapter("bogus")).rejects.toThrow(/unknown chain vm "bogus"/);
    for (const name of ["toString", "constructor", "__proto__"]) await expect(loadChainAdapter(name)).rejects.toThrow(/unknown chain vm/);
    expect((await loadChainAdapter("evm")).vm).toBe("evm");
  });
});
