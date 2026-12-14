import { describe, expect, it } from "vitest";
import { COSMOS_CHAIN_PRESETS } from "./presets.js";
import { moduleGuardMessage, unclassifiedModuleHoldings, fetchModuleAccountBalances } from "./moduleGuard.js";

const kava = COSMOS_CHAIN_PRESETS.kava;

describe("module account guard", () => {
  it("passes classified modules, staking pools and empty accounts", () => {
    const accounts = [
      { name: "bonded_tokens_pool", address: "kava1a", balance: 5n },
      { name: "community", address: "kava1b", balance: "46600000" },
      { name: "mystery", address: "kava1c", balance: 0n },
    ];
    expect(unclassifiedModuleHoldings(kava, accounts)).toEqual([]);
    expect(moduleGuardMessage(kava, [])).toBe("");
  });

  it("flags a funded module nobody classified, and the message names it with the fix", () => {
    const found = unclassifiedModuleHoldings({ ...kava, moduleAccounts: [] }, [{ name: "community", address: "kava1b", balance: "7" }]);
    expect(found).toEqual([{ name: "community", address: "kava1b", balance: 7n }]);
    const text = moduleGuardMessage(kava, found);
    expect(text).toContain("community  kava1b  7 ukava");
    expect(text).toContain("Fix:");
    expect(text).toContain("moduleAccounts");
  });

  it("reads module accounts and balances through the client", async () => {
    const client = {
      getJson: async (path) =>
        path.startsWith("/cosmos/auth")
          ? { accounts: [{ name: "x", base_account: { address: "kava1x" } }] }
          : { balance: { denom: "ukava", amount: "9" } },
    };
    expect(await fetchModuleAccountBalances(kava, client)).toEqual([{ name: "x", address: "kava1x", balance: 9n }]);
  });
});
