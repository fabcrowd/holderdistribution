import { describe, expect, it } from "vitest";
import { loadChainAdapter, loadedAdapterVms, projectFlowKit } from "./chainAdapters.js";
import { vmHasFlowScan, vmHasSettledFlowScan, vmsWithCapability } from "./chainVms.js";
import { projectCapabilities, jobStatusFor, loadNightlyJobs } from "./nightlyPlan.js";
import { validateProjectConfig } from "./projects.js";
import { COSMOS_CHAIN_PRESETS } from "./cosmos/presets.js";

const cosmosChain = (extra = {}) => ({ key: "cronos-pos", vm: "cosmos", asset: { kind: "native", decimals: 8 }, denom: "basecro", bech32Prefix: "cro", addressFormat: "bech32", lcdUrls: ["https://lcd.example"], ...extra });
const errorsOf = (chains) => validateProjectConfig({ chains }).errors;

describe("validateProjectConfig for a cosmos chain", () => {
  it("accepts both presets", () => {
    expect(errorsOf([COSMOS_CHAIN_PRESETS["cronos-pos"]])).toEqual([]);
    expect(errorsOf([COSMOS_CHAIN_PRESETS.cronos])).toEqual([]);
  });

  it("rejects a missing denom or lcdUrls, bad values, EVM-only fields, tokens, and another vm's fields on a cosmos chain", () => {
    expect(errorsOf([cosmosChain({ denom: undefined })]).join("\n")).toMatch(/needs denom/);
    expect(errorsOf([cosmosChain({ lcdUrls: undefined })]).join("\n")).toMatch(/needs lcdUrls/);
    expect(errorsOf([cosmosChain({ lcdUrls: ["http://insecure"] })]).join("\n")).toMatch(/lcdUrls must be a non-empty list of https URLs/);
    expect(errorsOf([cosmosChain({ addressFormat: "base58" })]).join("\n")).toMatch(/addressFormat must be/);
    expect(errorsOf([cosmosChain({ pageLimit: 5000 })]).join("\n")).toMatch(/pageLimit/);
    expect(errorsOf([cosmosChain({ chainId: 25 })]).join("\n")).toMatch(/chainId must be a non-empty string on a cosmos chain/);
    expect(errorsOf([cosmosChain({ fromBlock: 5 })]).join("\n")).toMatch(/fromBlock is EVM-only; remove it from a cosmos chain/);
    expect(errorsOf([{ key: "hedera", vm: "hedera", asset: { kind: "native", decimals: 8 }, chainId: "x" }]).join("\n")).toMatch(/chainId is EVM-only; remove it from a hedera chain/);
    expect(errorsOf([cosmosChain({ tokens: [{ address: "0x" + "1".repeat(40) }] })]).join("\n")).toMatch(/takes no tokens/);
    expect(errorsOf([cosmosChain({ mirrorUrl: "https://mirror.example" })]).join("\n")).toMatch(/mirrorUrl belongs to vm hedera only/);
    expect(errorsOf([cosmosChain({ asset: undefined })]).join("\n")).toMatch(/a cosmos chain needs asset/);
  });

  it("keeps the other vms' ownership rules: cosmos fields on an evm or hedera chain, asset on an evm chain", () => {
    expect(errorsOf([{ key: "ethereum", lcdUrls: ["https://x.example"] }]).join("\n")).toMatch(/lcdUrls belongs to vm cosmos only/);
    expect(errorsOf([{ key: "hedera", vm: "hedera", asset: { kind: "native", decimals: 8 }, denom: "x" }]).join("\n")).toMatch(/denom belongs to vm cosmos only/);
    expect(errorsOf([{ key: "ethereum", asset: { kind: "native", decimals: 8 } }]).join("\n")).toMatch(/asset \(native coin\) is only for vm/);
    expect(errorsOf([{ key: "hedera", vm: "hedera", asset: { kind: "native", decimals: 8 }, mirrorUrl: "https://mirror.example", rangeWidth: 100 }])).toEqual([]);
  });

  it("checks contracts{} addresses against the chain's own vm", () => {
    expect(errorsOf([cosmosChain({ contracts: { treasury: { address: "0.0.1234", role: "treasury" } } })]).join("\n")).toMatch(/contracts.treasury is not a cosmos address/);
  });
});

describe("flow capability routing", () => {
  it("eventFlowScan belongs to cosmos alone and is a settled-end flow scan next to mirrorFlowScan", () => {
    expect(vmsWithCapability("eventFlowScan")).toEqual(["cosmos"]);
    expect(["evm", "solana", "hedera", "cosmos"].filter(vmHasSettledFlowScan)).toEqual(["hedera", "cosmos"]);
    expect(["evm", "solana", "hedera", "cosmos"].filter(vmHasFlowScan)).toEqual(["solana", "hedera", "cosmos"]);
  });

  it("projectFlowKit loads nothing for evm and solana projects and the vm's own kit for hedera and cosmos", async () => {
    expect(await projectFlowKit({ chains: [{ key: "ethereum" }, { key: "solana", vm: "solana" }] })).toBeNull();
    const cosmos = await projectFlowKit({ chains: [cosmosChain()] });
    expect(cosmos.vm).toBe("cosmos");
    expect(cosmos.kit.FLOW_STORE_FILE).toBe("cosmos-flow-days.json");
    expect(cosmos.kit.flowChains({ chains: [cosmosChain()] })[0]).toMatchObject({ key: "cronos-pos", decimals: 8, denom: "basecro" });
    const hedera = await projectFlowKit({ chains: [{ key: "hedera", vm: "hedera", asset: { kind: "native", decimals: 8 } }] });
    expect(hedera.kit.FLOW_STORE_FILE).toBe("hedera-flow-days.json");
    expect(hedera.kit.flowChains({ chains: [{ key: "hedera", vm: "hedera", asset: { kind: "native", decimals: 8 } }] })[0]).toMatchObject({ key: "hedera", decimals: 8 });
    expect(loadedAdapterVms()).toEqual(expect.arrayContaining(["cosmos", "hedera"]));
    expect((await loadChainAdapter("cosmos")).vm).toBe("cosmos");
  });

  it("a cosmos project runs the cosmos flow job and no other vm's flow job", () => {
    const jobs = loadNightlyJobs();
    const project = { slug: "cro", config: { chains: [cosmosChain()] } };
    const caps = projectCapabilities(project);
    const status = (id) => jobStatusFor(jobs.find((j) => j.id === id), project, caps).status;
    expect(status("cosmos-flows")).toBe("run");
    expect(status("hedera-flows")).toBe("n/a");
    expect(status("solana-flows")).toBe("n/a");
  });
});
