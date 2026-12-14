import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { NATIVE_INCLUDE_REASON, assertIncludesScaffoldable } from "./onboard.js";
import { LEGACY_ANSWERS_VERSION, assertCoverageDecided, buildAnswersTemplate, coverageGaps, coverageMissing, validateAnswers } from "./onboardAnswers.js";
import { resolveCoin } from "./resolveCoin.js";
import { chainCoverage, detectTokenChains, formatCoverage } from "./tokenChains.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..", "..");
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, "scripts", "fixtures", "coingecko", `coin-${name}.json`), "utf8"));
const listingOf = (name) => {
  const body = fixture(name);
  return { platforms: body.platforms ?? {}, detailPlatforms: body.detail_platforms ?? {} };
};

const enc = (s) => {
  const hex = Buffer.from(s, "utf8").toString("hex");
  return `0x${(32).toString(16).padStart(64, "0")}${s.length.toString(16).padStart(64, "0")}${hex.padEnd(64, "0")}`;
};
/** Stub JSON-RPC: deployed[rpcUrl][address] = { symbol, decimals }. No network. */
const stubCall = (deployed) => async (url, method, params) => {
  const addr = (method === "eth_getCode" ? params[0] : params[0].to).toLowerCase();
  const token = deployed[url]?.[addr];
  if (method === "eth_getCode") return token ? "0x6080" : "0x";
  if (params[0].data === "0x95d89b41") return enc(token.symbol);
  return `0x${token.decimals.toString(16).padStart(64, "0")}`;
};
const urlsFor = (k) => [`rpc://${k}`];

const TEL_V3 = "0x7e13b43065380acdec1c2d138c579cbbbafa0731";
const KAVA_BSC = "0x9bafc8d4b487cebff201721702507a3e2c67ad79";
const KAVA_OSMOSIS = "ibc/57AA1A70A4BC9769C525EBF6386F7A21536E04A79D62E1981EFCEF9428EBB205";

describe("chain coverage in discovery (CoinGecko fixtures, stubbed RPC)", () => {
  it("KAVA (native): the BSC copy is a candidate with a decimals mismatch, osmosis is unsupported", async () => {
    const config = { ticker: "KAVA", chains: [{ key: "kava", origin: true, tokens: [] }] };
    const call = stubCall({ "rpc://bsc": { [KAVA_BSC]: { symbol: "KAVA", decimals: 18 } } });
    const r = await detectTokenChains({ config, call, urlsFor, listing: listingOf("kava"), originDecimals: 6 });
    expect(r.coverage).toEqual([
      { platform: "binance-smart-chain", chain: "bsc", address: KAVA_BSC, decimals: 18, symbol: "KAVA", status: "candidate", decimalsMismatch: true, reason: "symbol KAVA confirmed on-chain; DECIMALS MISMATCH: 18 here vs 6 on the origin" },
      { platform: "osmosis", chain: null, address: KAVA_OSMOSIS, decimals: 6, status: "unsupported", reason: "osmosis: no Cosmos IBC preset" },
    ]);
    expect(r.candidates.map((c) => c.chain)).toEqual(["bsc"]);
    expect(formatCoverage(r.coverage).join("\n")).toMatch(/binance-smart-chain -> bsc {2}candidate.*DECIMALS MISMATCH[\s\S]*osmosis -> no adapter {2}unsupported {2}decimals 6 .*no Cosmos IBC preset/);
  });

  it("a listed EVM platform whose probe fails is unreachable, one with no code is unreachable too (never dropped)", async () => {
    const config = { ticker: "KAVA", chains: [{ key: "kava", origin: true, tokens: [] }] };
    const failing = await detectTokenChains({ config, call: async () => { throw new Error("timeout"); }, urlsFor, listing: listingOf("kava"), originDecimals: 6 });
    expect(failing.coverage.find((c) => c.platform === "binance-smart-chain")).toMatchObject({ status: "unreachable", reason: "binance-smart-chain: public RPC failed (timeout)" });
    const empty = await detectTokenChains({ config, call: stubCall({}), urlsFor, listing: listingOf("kava"), originDecimals: 6 });
    expect(empty.coverage.find((c) => c.platform === "binance-smart-chain")).toMatchObject({ status: "unreachable" });
  });

  it("a listed contract with another symbol is contract-other-symbol", async () => {
    const config = { ticker: "KAVA", chains: [{ key: "kava", origin: true, tokens: [] }] };
    const call = stubCall({ "rpc://bsc": { [KAVA_BSC]: { symbol: "FAKE", decimals: 18 } } });
    const r = await detectTokenChains({ config, call, urlsFor, listing: listingOf("kava"), originDecimals: 6 });
    expect(r.coverage[0]).toMatchObject({ chain: "bsc", status: "contract-other-symbol" });
  });

  it("AVAX: CoinGecko lists no platform, so there is no coverage row", async () => {
    const config = { ticker: "AVAX", chains: [{ key: "avax", origin: true, tokens: [] }] };
    const r = await detectTokenChains({ config, call: stubCall({}), urlsFor, listing: listingOf("avalanche-2"), originDecimals: 18 });
    expect(r.coverage).toEqual([]);
    expect(r.candidates).toEqual([]);
    expect(formatCoverage(r.coverage)).toEqual(["  chain coverage: CoinGecko lists no other platform for this coin"]);
  });

  it("TEL (telcoin-2): the same address on base and polygon stays two candidates; coverage rows agree", async () => {
    const config = { ticker: "TEL", chains: [{ key: "ethereum", origin: true, tokens: [{ address: TEL_V3, status: "canonical" }] }] };
    const call = stubCall({ "rpc://base": { [TEL_V3]: { symbol: "TEL", decimals: 18 } }, "rpc://polygon": { [TEL_V3]: { symbol: "TEL", decimals: 18 } } });
    const r = await detectTokenChains({ config, call, urlsFor, listing: listingOf("telcoin-2"), originDecimals: 18 });
    expect(r.chains.filter((c) => c.status === "candidate").map((c) => `${c.chain}:${c.address}`)).toEqual([`polygon:${TEL_V3}`, `base:${TEL_V3}`]);
    expect(r.chains.find((c) => c.chain === "ethereum")).toEqual({ chain: "ethereum", name: "Ethereum", status: "configured" });
    expect(r.coverage.map((c) => `${c.platform}=${c.status}`)).toEqual(["base=candidate", "polygon-pos=candidate"]);
    expect(r.coverage.some((c) => c.decimalsMismatch)).toBe(false);
    expect(r.methods).toEqual(["same-address-rpc", "coingecko-platforms"]);
  });

  it("ONDO: ethereum only, nothing else", async () => {
    const body = fixture("ondo-finance");
    const config = { ticker: "ONDO", chains: [{ key: "ethereum", origin: true, tokens: [{ address: body.platforms.ethereum, status: "canonical" }] }] };
    const r = await detectTokenChains({ config, call: stubCall({}), urlsFor, listing: listingOf("ondo-finance"), originDecimals: 18 });
    expect(r.candidates).toEqual([]);
    expect(r.coverage).toEqual([]);
    expect(r.chains.filter((c) => c.status !== "not-found" && c.chain !== "ethereum")).toEqual([]);
  });

  it("ZBCN: the solana origin is configured, nothing else listed", async () => {
    const body = fixture("zebec-network");
    const config = { ticker: "ZBCN", chains: [{ key: "solana", vm: "solana", origin: true, tokens: [{ address: body.platforms.solana, status: "canonical" }] }] };
    const r = await detectTokenChains({ config, call: stubCall({}), urlsFor, listing: listingOf("zebec-network"), originDecimals: 6 });
    expect(r.coverage).toEqual([]);
    expect(r.chains.at(-1)).toEqual({ chain: "solana", name: "Solana", vm: "solana", status: "configured" });
    expect(r.candidates).toEqual([]);
  });

  it("HBAR (native): CoinGecko lists no platform, so discovery is empty as before", async () => {
    const config = { ticker: "HBAR", chains: [{ key: "hedera", vm: "hedera", origin: true, tokens: [] }] };
    const r = await detectTokenChains({ config, call: stubCall({}), urlsFor, listing: listingOf("hedera-hashgraph"), originDecimals: 8 });
    expect(r.coverage).toEqual([]);
    expect(r.candidates).toEqual([]);
  });

  it("a Solana platform on a native coin is listed-unverified, so unreachable until confirmed", async () => {
    const mint = "ZBCNpuD7YMXzTHB2fhGkGi78MNsHGLRXUhRewNRm9RU";
    const config = { ticker: "X", chains: [{ key: "kava", origin: true, tokens: [] }] };
    const r = await detectTokenChains({ config, call: stubCall({}), urlsFor, listing: { platforms: { solana: mint }, detailPlatforms: { solana: { decimal_place: 6 } } }, originDecimals: 6 });
    expect(r.coverage).toEqual([expect.objectContaining({ platform: "solana", chain: "solana", status: "unreachable", decimals: 6, address: mint })]);
  });
});

describe("the empty platform key", () => {
  it('a {"": ""} entry is the native coin\'s own home chain and yields no row', () => {
    expect(chainCoverage({ platforms: { "": "" } })).toEqual([]);
    expect(chainCoverage({ platforms: { "": "", osmosis: KAVA_OSMOSIS } }).map((r) => r.platform)).toEqual(["osmosis"]);
  });
});

describe("native coin include candidates (resolveCoin)", () => {
  it("KAVA lists its BSC copy as an include candidate; osmosis has no adapter and is not an include", () => {
    const r = resolveCoin(fixture("kava"));
    expect(r).toMatchObject({ status: "ok", origin: { chain: "kava", native: true }, include: [{ chain: "bsc", address: KAVA_BSC }] });
  });
  it("HBAR and AVAX list none", () => {
    expect(resolveCoin(fixture("hedera-hashgraph")).include).toEqual([]);
  });
});

describe("a native origin's included copy is refused for now", () => {
  const coverage = [{ platform: "binance-smart-chain", chain: "bsc" }];
  it("names the copy, the reason and the notCovered row to write", () => {
    let message = "";
    try { assertIncludesScaffoldable({ native: true, chain: "kava", include: ["bsc"], coverage }); } catch (e) { message = String(e.message); }
    expect(message).toContain(`include bsc: kava is a native coin, and ${NATIVE_INCLUDE_REASON}`);
    expect(message).toContain('notCovered: [{"platform": "binance-smart-chain", "reason": "a mixed native');
  });
  it("does nothing for a contract token or an empty include", () => {
    expect(() => assertIncludesScaffoldable({ native: false, chain: "ethereum", include: ["base"], coverage })).not.toThrow();
    expect(() => assertIncludesScaffoldable({ native: true, chain: "kava", include: [], coverage })).not.toThrow();
  });
});

describe("answers: chainsEvidence and notCovered", () => {
  const example = () => JSON.parse(fs.readFileSync(path.join(ROOT, "config", "onboarding.answers.example.json"), "utf8"));
  const errorsOf = (mutate) => {
    const a = example();
    mutate(a);
    return validateAnswers(a).errors.join("\n");
  };
  const coverage = [
    { platform: "binance-smart-chain", chain: "bsc", address: KAVA_BSC, decimals: 18, status: "candidate", reason: "x" },
    { platform: "osmosis", chain: null, address: KAVA_OSMOSIS, decimals: 6, status: "unsupported", reason: "osmosis: no Cosmos IBC preset" },
  ];

  it("the example (version 2) validates and keeps both fields", () => {
    const { errors, answers } = validateAnswers(example());
    expect(errors).toEqual([]);
    expect(answers).toMatchObject({ version: "onboarding-answers/2", chainsEvidence: expect.stringMatching(/^https/), notCovered: [] });
  });

  it("chainsEvidence is required and not a placeholder", () => {
    expect(errorsOf((a) => { delete a.chainsEvidence; })).toMatch(/chainsEvidence: required: .*project's OWN site or docs/);
    expect(errorsOf((a) => { a.chainsEvidence = "FILL_ME"; })).toMatch(/chainsEvidence: required/);
    expect(errorsOf((a) => { a.chainsEvidence = "  "; })).toMatch(/chainsEvidence: required/);
  });

  it("notCovered is required, shaped {platform, reason}, without duplicates", () => {
    expect(errorsOf((a) => { delete a.notCovered; })).toMatch(/notCovered: missing\./);
    expect(errorsOf((a) => { a.notCovered = "osmosis"; })).toMatch(/notCovered: must be an array/);
    expect(errorsOf((a) => { a.notCovered = [{ platform: "osmosis" }]; })).toMatch(/notCovered\[0\]\.reason: required/);
    expect(errorsOf((a) => { a.notCovered = [{ platform: "osmosis", reason: "no preset" }, { platform: "osmosis", reason: "again" }]; })).toMatch(/notCovered\[1\]: duplicate platform osmosis/);
  });

  it("every unsupported or unreachable $chainCoverage row must be in notCovered", () => {
    expect(errorsOf((a) => { a.$chainCoverage = coverage; })).toMatch(/notCovered: osmosis \(osmosis: no Cosmos IBC preset\) is in \$chainCoverage but not in notCovered/);
    expect(errorsOf((a) => { a.$chainCoverage = coverage; a.notCovered = [{ platform: "osmosis", reason: "no Cosmos IBC preset" }]; })).toBe("");
    const unreachable = [{ platform: "solana", chain: "solana", status: "unreachable", reason: "solana: listed but not confirmed" }];
    expect(errorsOf((a) => { a.$chainCoverage = unreachable; })).toMatch(/solana \(solana: listed but not confirmed\)/);
  });

  it("a native origin also names each candidate copy in notCovered, unless it is included", () => {
    expect(coverageGaps(coverage, true).map((g) => g.platform)).toEqual(["binance-smart-chain", "osmosis"]);
    expect(coverageGaps(coverage, false).map((g) => g.platform)).toEqual(["osmosis"]);
    expect(coverageGaps(coverage, true)[0].reason).toBe(NATIVE_INCLUDE_REASON);
  });

  it("notCovered platforms match case-insensitively and trimmed, and so does the duplicate check", () => {
    expect(errorsOf((a) => { a.$chainCoverage = coverage; a.notCovered = [{ platform: "  OSMOSIS ", reason: "no preset" }]; })).toBe("");
    expect(errorsOf((a) => { a.$chainCoverage = coverage; a.notCovered = [{ platform: "osmosis", reason: "no preset" }, { platform: " Osmosis", reason: "again" }]; })).toMatch(/notCovered\[1\]: duplicate platform/);
  });

  it("a version 2 file without $chainCoverage is refused, so deleting the key cannot skip the notCovered check", () => {
    expect(errorsOf((a) => { delete a.$chainCoverage; })).toMatch(/\$chainCoverage: missing\./);
  });

  it("the live coverage decides at write time: every row not included must be named, any status", () => {
    const live = [
      { platform: "polygon-pos", chain: "polygon", address: "0x" + "ab".repeat(20), decimals: 18, status: "candidate", reason: "symbol X confirmed on-chain" },
      { platform: "base", chain: "base", address: "0x" + "cd".repeat(20), decimals: 18, status: "contract-other-symbol", reason: "a contract is there but its symbol is \"Y\"" },
    ];
    const answers = (over) => ({ version: "onboarding-answers/2", include: [], notCovered: [], ...over });
    expect(coverageMissing(live, answers()).map((r) => r.platform)).toEqual(["polygon-pos", "base"]);
    expect(() => assertCoverageDecided(live, answers(), "f.json")).toThrow(/f\.json: 2 platform\(s\)[\s\S]*Fix: add these rows to notCovered[\s\S]*\{"platform": "polygon-pos", "reason": "candidate: symbol X confirmed on-chain"\},\n\s+\{"platform": "base", "reason": "contract-other-symbol:/);
    expect(() => assertCoverageDecided(live, answers({ include: ["polygon"], notCovered: [{ platform: " BASE", reason: "other token" }] }))).not.toThrow();
    // a file that dropped its own $chainCoverage is judged against the live rows, not its own
    const stripped = answers({ notCovered: [{ platform: "polygon-pos", reason: "x" }] });
    expect(coverageMissing(live, stripped).map((r) => r.platform)).toEqual(["base"]);
    // a version 1 file predates notCovered
    expect(() => assertCoverageDecided(live, { version: LEGACY_ANSWERS_VERSION, include: [] })).not.toThrow();
  });

  it("the template carries $chainCoverage, a placeholder chainsEvidence and a pre-filled notCovered", () => {
    const t = buildAnswersTemplate({ address: "native", chain: "kava", slug: "kava", name: "Kava", ticker: "KAVA", chainCoverage: coverage, includeCandidates: [`bsc ${KAVA_BSC}`], historyStart: "forward-only" });
    expect(t).toMatchObject({ version: "onboarding-answers/2", $chainCoverage: coverage, chainsEvidence: "FILL_ME" });
    expect(t.notCovered.map((n) => n.platform)).toEqual(["binance-smart-chain", "osmosis"]);
    expect(t.$includeCandidates).toMatch(/^copies discovery found; move a chain key into include\[\] only after you confirmed/);
    expect(validateAnswers(t).errors.join("\n")).toMatch(/chainsEvidence: required/);
  });

  it("a version 1 file (written before chain coverage) validates without the fields, and checks them when present", () => {
    const v1 = example();
    delete v1.chainsEvidence;
    delete v1.notCovered;
    v1.version = LEGACY_ANSWERS_VERSION;
    const { errors, answers } = validateAnswers(v1);
    expect(errors).toEqual([]);
    expect(answers.version).toBe(LEGACY_ANSWERS_VERSION);
    expect(answers).not.toHaveProperty("chainsEvidence");
    v1.chainsEvidence = "FILL_ME";
    expect(validateAnswers(v1).errors.join("\n")).toMatch(/chainsEvidence: required/);
  });

  it("every committed answers file still validates", () => {
    const files = fs.readdirSync(path.join(ROOT, "config", "projects"), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => path.join(ROOT, "config", "projects", e.name, "onboarding.answers.json"))
      .filter((f) => fs.existsSync(f))
      .concat(path.join(ROOT, "config", "onboarding.answers.example.json"));
    for (const f of files) expect({ file: path.basename(path.dirname(f)), errors: validateAnswers(JSON.parse(fs.readFileSync(f, "utf8"))).errors }).toEqual({ file: path.basename(path.dirname(f)), errors: [] });
  });
});
