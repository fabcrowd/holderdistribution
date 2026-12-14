import { describe, expect, it } from "vitest";
import { chainExplorerUrl, loadChainAdapter } from "./chainAdapters.js";
import { COSMOS_CHAIN_PRESETS } from "./cosmos/presets.js";
import { cosmosModuleAddresses } from "./cosmos/flowConfig.js";
import { cosmosModuleExclusions } from "./cosmos/modules.js";
import { NATIVE_CHAINS, NATIVE_COINS, nativeChainEntry, nativeChainVm } from "./nativeChains.js";
import { buildAnswersTemplate, validateAnswers, vmOfChain } from "./onboardAnswers.js";
import { planOnboarding } from "./onboard.js";
import { resolveCoin } from "./resolveCoin.js";
import { validateProjectConfig } from "./projects.js";

const kava = COSMOS_CHAIN_PRESETS.kava;

describe("native chain table", () => {
  it("has hedera and kava, with each CoinGecko id mapped back to its chain", () => {
    expect(Object.keys(NATIVE_CHAINS).sort()).toEqual(["hedera", "kava"]);
    expect(NATIVE_COINS).toEqual({ "hedera-hashgraph": "hedera", kava: "kava" });
    expect(nativeChainVm("kava")).toBe("cosmos");
    expect(nativeChainVm("ethereum")).toBeNull();
  });

  it("builds a chains[] entry from the preset that the project validator accepts, and refuses other decimals", () => {
    const entry = nativeChainEntry("kava", 6, 0);
    expect(entry).toMatchObject({ key: "kava", vm: "cosmos", bridge: "native", origin: true, asset: { kind: "native", decimals: 6 }, denom: "ukava", bech32Prefix: "kava", txSearch: "events", contracts: {} });
    expect(() => nativeChainEntry("kava", 18)).toThrow(/6 decimals/);
    expect(nativeChainEntry("hedera", 8, 1)).toEqual({ key: "hedera", name: "Hedera", vm: "hedera", bridge: "native", asset: { kind: "native", decimals: 8 }, contracts: {} });
    const config = { slug: "kava", name: "Kava", ticker: "KAVA", data: { legacyRoot: false, dir: "public/data/kava" }, supply: { target: 1_000_000_000 }, chains: [entry], staking: [] };
    expect(validateProjectConfig(config).errors).toEqual([]);
  });

  it("does not make cronos-pos or cronos native coins (no flow source for CRO yet)", () => {
    expect(Object.keys(NATIVE_CHAINS)).not.toContain("cronos-pos");
    expect(NATIVE_COINS["crypto-com-chain"]).toBeUndefined();
  });
});

describe("resolving a native Cosmos coin", () => {
  it("kava resolves to the kava chain as a native coin, whatever asset_platform_id says", () => {
    expect(resolveCoin({ id: "kava", name: "Kava", asset_platform_id: null, platforms: { "": "" } })).toEqual({ status: "ok", coinId: "kava", origin: { chain: "kava", native: true }, include: [], assumptions: [] });
  });

  it("keeps crypto-com-chain refused until its EVM flow source exists, even though a preset for Cronos POS exists", () => {
    expect(resolveCoin({ id: "crypto-com-chain", name: "Cronos", asset_platform_id: "ethereum", platforms: { ethereum: "0xa0b73e1ff0b80914ab6fe0444e65848c4c34450b" } })).toMatchObject({
      status: "refused",
      reason: "Cronos is the native coin of Cronos; no adapter yet",
    });
  });
});

describe("answers and plan for a native Cosmos coin", () => {
  it("vmOfChain reads the native table", () => {
    expect(vmOfChain("kava")).toBe("cosmos");
    expect(vmOfChain("hedera")).toBe("hedera");
    expect(vmOfChain("polygon")).toBe("evm");
  });

  it("the adapter fills staking and history in the template; the owner's wallets, dex and cex stay open", async () => {
    const adapter = await loadChainAdapter("cosmos");
    const defaults = adapter.nativeAnswerDefaults(kava);
    const template = buildAnswersTemplate({ address: "native", chain: "kava", slug: "kava", name: "Kava", ticker: "KAVA", historyStart: defaults.historyStart, staking: defaults.staking });
    expect(template.staking.decision).toBe("none");
    expect(template.historyStart).toBe("forward-only");
    const { errors } = validateAnswers(template);
    expect(errors.some((e) => e.startsWith("staking"))).toBe(false);
    expect(errors.some((e) => e.startsWith("wallets"))).toBe(true);
    expect(errors.some((e) => e.startsWith("dex"))).toBe(true);
    expect(errors.some((e) => e.startsWith("cex"))).toBe(true);
  });

  it("a filled kava answers file validates, with a bech32 wallet and a 'list' CEX decision", () => {
    const wallet = "kava1cj7njkw2g9fqx4e768zc75dp9sks8u9znxrf0w";
    const { errors, answers } = validateAnswers({
      version: "onboarding-answers/1",
      address: "native",
      chain: "kava",
      historyStart: "forward-only",
      staking: { decision: "none", evidence: "staking module, reallocated by stake.js", contracts: [] },
      wallets: [{ chain: "kava", address: wallet, label: "Test wallet", class: "treasury", source: "test fixture", confidence: "high" }],
      dex: { decision: "none", evidence: "none known in this fixture" },
      cex: { decision: "none-known", evidence: "none known in this fixture", wallets: [] },
      largeHolders: [],
    });
    expect(errors).toEqual([]);
    expect(answers.wallets[0].address).toBe(wallet);
  });

  it("planOnboarding writes a cosmos chain for a native coin", () => {
    const plan = planOnboarding({ address: "native", chain: "kava", facts: { symbol: "KAVA", name: "Kava", decimals: 6, totalSupplyRaw: "1082846736000000" }, coingecko: { id: "kava", name: "Kava", symbol: "kava" }, discovery: { chains: [] } });
    expect(plan.vm).toBe("cosmos");
    expect(plan.argv).toEqual(expect.arrayContaining(["--chain", "kava:native:6", "--supply-target", "1082846736"]));
  });
});

describe("kava preset", () => {
  it("links addresses on Mintscan", () => {
    expect(chainExplorerUrl(kava, "address", "kava1cj7njkw2g9fqx4e768zc75dp9sks8u9znxrf0w")).toBe("https://mintscan.io/kava/address/kava1cj7njkw2g9fqx4e768zc75dp9sks8u9znxrf0w");
    expect(chainExplorerUrl(kava, "tx", "ABC")).toBe("https://mintscan.io/kava/tx/ABC");
  });

  it("derives the measured module addresses and classifies protocol-held coin as treasury, module-held user funds as escrow", () => {
    const modules = cosmosModuleAddresses(kava);
    for (const a of ["kava1cj7njkw2g9fqx4e768zc75dp9sks8u9znxrf0w", "kava1mfru9azs5nua2wxcd4sq64g5nt7nn4n8s2w8cu", "kava1gggszchqvw2l65my03mak6q5qfhz9cn2g0px29"]) expect(modules.has(a)).toBe(true);
    const ex = cosmosModuleExclusions(kava);
    expect(ex.labels["kava1cj7njkw2g9fqx4e768zc75dp9sks8u9znxrf0w"].category).toBe("treasury"); // kavadist
    expect(ex.labels["kava1mfru9azs5nua2wxcd4sq64g5nt7nn4n8s2w8cu"].category).toBe("escrow"); // swap
    expect(ex.addresses).toHaveLength(Object.keys(ex.labels).length);
    expect(Object.values(ex.labels).map((l) => l.name).join(" ")).not.toMatch(/bonded/); // the staking pools are stake.js's, not classified
  });

  it("is a valid cosmos chain entry (fields, urls, address format)", () => {
    expect(kava.lcdUrls).toHaveLength(3);
    expect(kava.lcdUrls.every((u) => u.startsWith("https://"))).toBe(true);
    expect(kava.txSearch).toBe("events");
  });
});

describe("native Cosmos classification", () => {
  it("waives the nightly data sets the vm cannot run, with a reason each, and fills the buckets the module accounts need", async () => {
    const cls = await (await loadChainAdapter("cosmos")).nativeClassification(kava);
    expect(Object.keys(cls.nightlyWaivers).sort()).toEqual(["cex-candidates", "history-gaps"]);
    expect(Object.values(cls.nightlyWaivers).every((r) => r.length > 20)).toBe(true);
    expect(cls.treasuryCategories).toEqual(["treasury"]);
    expect(cls.exclusions.addresses).toHaveLength(12);
  });
});
