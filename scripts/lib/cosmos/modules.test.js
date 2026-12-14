import { describe, expect, it } from "vitest";
import { COSMOS_CHAIN_PRESETS } from "./presets.js";
import { moduleAccountAddress } from "./address.js";
import { cosmosModules, cosmosModuleExclusions, STANDARD_MODULES } from "./modules.js";

describe("cosmos module accounts", () => {
  it("a chain without extras gets only the standard modules, each derived from its name", () => {
    const pos = COSMOS_CHAIN_PRESETS["cronos-pos"];
    expect(cosmosModules(pos)).toEqual(STANDARD_MODULES);
    const ex = cosmosModuleExclusions(pos);
    expect(ex.addresses).toContain(moduleAccountAddress("distribution", { hrp: "cro" }));
    expect(ex.labels[moduleAccountAddress("gov", { hrp: "cro" })].category).toBe("escrow");
    expect(ex.labels[moduleAccountAddress("fee_collector", { hrp: "cro" })].category).toBe("treasury");
  });

  it("a preset adds its own modules after the standard ones", () => {
    const names = cosmosModules(COSMOS_CHAIN_PRESETS.kava).map((m) => m.name);
    expect(names).toEqual(["distribution", "fee_collector", "mint", "gov", "kavadist", "swap", "liquid", "cdp", "hard", "evmutil", "community", "savings"]);
  });

  it("kava's community and savings modules derive to the live addresses", () => {
    const ex = cosmosModuleExclusions(COSMOS_CHAIN_PRESETS.kava);
    expect(ex.addresses).toContain("kava17d2wax0zhjrrecvaszuyxdf5wcu5a0p4qlx3t5");
    expect(ex.addresses).toContain("kava19pk5wfhpqkrttyv62a7kh5jgpy0e9vefshe40w");
    expect(ex.labels["kava17d2wax0zhjrrecvaszuyxdf5wcu5a0p4qlx3t5"].category).toBe("treasury");
    expect(ex.labels["kava19pk5wfhpqkrttyv62a7kh5jgpy0e9vefshe40w"].category).toBe("escrow");
  });
});
