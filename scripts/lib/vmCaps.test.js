import { describe, expect, it } from "vitest";
import { CHAIN_VMS, VM_CAPS, vmPinsToBlock, vmScansForwardFromCheckpoint, vmUsesNativeAsset } from "./chainVms.js";
import { loadChainAdapter } from "./chainAdapters.js";
import { STEP_VMS } from "./onboardRun.js";

const setOf = (pick) => CHAIN_VMS.filter(pick).sort();

describe("VM_CAPS", () => {
  it("keeps the vm list", () => {
    expect([...CHAIN_VMS]).toEqual(["evm", "solana", "hedera"]);
  });

  it("derives the same flag sets as the old literals", () => {
    expect(setOf(vmPinsToBlock)).toEqual(["evm", "hedera"]);
    expect(setOf(vmScansForwardFromCheckpoint)).toEqual(["evm"]);
    expect(setOf(vmUsesNativeAsset)).toEqual(["hedera"]);
  });

  it("derives STEP_VMS equal to the old literal", () => {
    expect(STEP_VMS).toEqual({
      "cex-wallets": ["evm"],
      history: ["evm", "solana"],
      "exchange-flows": ["evm", "solana", "hedera"],
      "treasury-cex-history": ["evm"],
      "tier-outflows": ["evm", "solana", "hedera"],
      "wallet-flows": ["evm", "solana", "hedera"],
      ledger: ["evm", "solana", "hedera"],
    });
  });

  it("is frozen and gives every vm every field", () => {
    expect(Object.isFrozen(VM_CAPS)).toBe(true);
    for (const vm of CHAIN_VMS) expect(Object.keys(VM_CAPS[vm]).sort()).toEqual(["cexHistory", "cexSource", "historyBackfill", "nativeAsset", "pinsToBlock", "scansForwardFromCheckpoint"]);
  });

  it("keeps the loader's error for an unknown vm", async () => {
    await expect(loadChainAdapter("bogus")).rejects.toThrow(/unknown chain vm "bogus"/);
    for (const name of ["toString", "constructor", "__proto__"]) await expect(loadChainAdapter(name)).rejects.toThrow(/unknown chain vm/);
    expect((await loadChainAdapter("evm")).vm).toBe("evm");
  });
});
