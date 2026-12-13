import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CoinResolutionError, PLATFORM_ADAPTERS, describeResolution, getJson, lookupCoin, pickCoin, resolveCoin, searchCoin } from "./resolveCoin.js";
import { main, parseArgs } from "../onboard.js";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "coingecko");
const load = (name) => JSON.parse(fs.readFileSync(path.join(DIR, name), "utf8"));
const noSleep = async () => {};
const fakeFetch = (routes) => async (url) => {
  const hit = Object.entries(routes).find(([k]) => url.includes(k));
  return hit ? { ok: true, status: 200, json: async () => hit[1] } : { ok: false, status: 404, json: async () => ({}) };
};

describe("pickCoin", () => {
  it("takes the ranked exact match over an unranked copycat", () => {
    const search = { coins: [{ id: "tel-copy", name: "Tel Copy", symbol: "TEL", market_cap_rank: null }, { id: "tel-real", name: "Tel Real", symbol: "TEL", market_cap_rank: 400 }] };
    expect(pickCoin(search, "TEL")).toMatchObject({ status: "ok", coinId: "tel-real" });
  });
  it("reports two ranked matches within 2x as ambiguous", () => {
    const r = pickCoin(load("search-abc.json"), "abc");
    expect(r.status).toBe("ambiguous");
    expect(r.candidates.map((c) => c.id)).toEqual(["abc-protocol", "abc-network", "abc-dust"].slice(0, 2));
  });
  it("is ambiguous when nothing is ranked, and a ranked winner needs a clear gap", () => {
    const unranked = { coins: [{ id: "a", symbol: "X", name: "A" }, { id: "b", symbol: "X", name: "B" }] };
    expect(pickCoin(unranked, "x").status).toBe("ambiguous");
    const gap = { coins: [{ id: "a", symbol: "X", name: "A", market_cap_rank: 10 }, { id: "b", symbol: "X", name: "B", market_cap_rank: 21 }] };
    expect(pickCoin(gap, "x")).toMatchObject({ status: "ok", coinId: "a" });
  });
  it("drops a superseded [OLD] listing when another exact match exists (real TEL data)", () => {
    expect(pickCoin(load("search-telcoin.json"), "telcoin")).toMatchObject({ status: "ok", coinId: "telcoin-2" });
    expect(pickCoin({ coins: load("list-tel.json") }, "tel")).toMatchObject({ status: "ok", coinId: "telcoin-2" });
    expect(pickCoin({ coins: [{ id: "a", symbol: "x", name: "X [OLD]" }, { id: "b", symbol: "x", name: "X (old)" }] }, "x").status).toBe("ambiguous");
  });
  it("refuses when no coin matches exactly, and accepts an exact CoinGecko id", () => {
    expect(pickCoin(load("search-tel.json"), "telc").status).toBe("refused");
    expect(pickCoin(load("search-tel.json"), "TEL").status).toBe("refused");
    expect(pickCoin(load("search-abc.json"), "abc-network")).toMatchObject({ status: "ok", coinId: "abc-network" });
  });
});

describe("resolveCoin fixtures", () => {
  it("TEL (telcoin-2, current): ethereum origin, same address on base and polygon", () => {
    const r = resolveCoin(load("coin-telcoin-2.json"));
    expect(r).toMatchObject({ status: "ok", coinId: "telcoin-2", origin: { chain: "ethereum", address: "0x7e13b43065380acdec1c2d138c579cbbbafa0731" }, assumptions: [] });
    expect(r.include.map((i) => i.chain)).toEqual(["base", "polygon"]);
  });
  it("TEL (telcoin, old): ethereum origin, base, polygon and arbitrum to include", () => {
    const r = resolveCoin(load("coin-telcoin.json"));
    expect(r.origin).toEqual({ chain: "ethereum", address: "0x467bccd9d29f223bce8043b84e8c8b282827790f" });
    expect(r.include).toEqual([
      { chain: "base", address: "0x09be1692ca16e06f536f0038ff11d1da8524adb1" },
      { chain: "polygon", address: "0xdf7837de1f2fa4631d716cf2502f8b230f1dcc32" },
      { chain: "arbitrum", address: "0x0419e8bfbbb2623728c3a6129090da4ff4e48113" },
    ]);
  });
  it("ONDO: ethereum only", () => {
    expect(resolveCoin(load("coin-ondo-finance.json"))).toMatchObject({ status: "ok", origin: { chain: "ethereum" }, include: [] });
  });
  it("ZBCN: solana origin keeps the mint's case", () => {
    const r = resolveCoin(load("coin-zebec-network.json"));
    expect(r.origin).toEqual({ chain: "solana", address: "ZBCNpuD7YMXzTHB2fhGkGi78MNsHGLRXUhRewNRm9RU" });
    expect(r.include).toEqual([]);
  });
  it("HBAR: native coin of hedera", () => {
    expect(resolveCoin(load("coin-hedera-hashgraph.json"))).toEqual({ status: "ok", coinId: "hedera-hashgraph", origin: { chain: "hedera", native: true }, include: [], assumptions: [] });
  });
  it("VVS: cronos origin, the ethereum copy is an include", () => {
    expect(resolveCoin(load("coin-vvs-finance.json"))).toMatchObject({ status: "ok", origin: { chain: "cronos", address: "0x2d03bece6747adc00e1a131bba1469c15fd11e03" }, include: [{ chain: "ethereum", address: "0x839e71613f9aa06e5701cf6de63e303616b0dde3" }] });
  });
  it("CRO: refused as the native coin of Cronos even though CoinGecko says ethereum", () => {
    expect(resolveCoin(load("coin-crypto-com-chain.json"))).toMatchObject({ status: "refused", reason: "Cronos is the native coin of Cronos; no adapter yet" });
  });
  it("BNB: refused, native coin of BNB Smart Chain", () => {
    expect(resolveCoin(load("coin-binancecoin.json"))).toMatchObject({ status: "refused", reason: "BNB is the native coin of BNB Smart Chain; no adapter yet" });
  });
  it("a token on an unsupported chain is refused with the platforms and the adapter list", () => {
    const r = resolveCoin(load("coin-unsupported-chain.json"));
    expect(r.status).toBe("refused");
    expect(r.reason).toContain("lives on the-open-network");
    expect(r.reason).toContain("adapters exist for");
  });
  it("an unsupported asset_platform_id falls back to the first supported platform and says so", () => {
    const r = resolveCoin({ id: "x", name: "X", asset_platform_id: "the-open-network", platforms: { "the-open-network": "EQ...", "polygon-pos": "0xabc" } });
    expect(r.origin).toEqual({ chain: "polygon", address: "0xabc" });
    expect(r.assumptions).toHaveLength(1);
  });
  it("a null asset_platform_id for an unlisted native coin is refused", () => {
    expect(resolveCoin({ id: "dogecoin", name: "Dogecoin", asset_platform_id: null, platforms: { "": "" } }).status).toBe("refused");
  });
  it("PLATFORM_ADAPTERS covers the candidate chains and solana", () => {
    expect(PLATFORM_ADAPTERS).toMatchObject({ ethereum: "ethereum", "polygon-pos": "polygon", cronos: "cronos", solana: "solana" });
  });
});

const res = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => (typeof body === "string" ? JSON.parse(body) : body) });

describe("getJson: a rate limit is an error or a retry, never 'no match'", () => {
  it("retries a 429 with backoff, honoring retry-after, then succeeds", async () => {
    const calls = [res(429, {}, { "retry-after": "7" }), res(429, {}), res(200, { ok: 1 })];
    const sleeps = [];
    expect(await getJson("u", { fetchImpl: async () => calls.shift(), sleep: async (ms) => sleeps.push(ms), baseDelayMs: 100 })).toEqual({ ok: 1 });
    expect(sleeps).toEqual([7000, 200]);
  });
  it("throws after the retries are used up", async () => {
    await expect(getJson("u", { fetchImpl: async () => res(429, {}), sleep: noSleep, retries: 2 })).rejects.toThrow(/HTTP 429 after 2 retries/);
  });
  it("throws on a body that is not JSON, and on a non-retryable status at once", async () => {
    await expect(getJson("u", { fetchImpl: async () => res(200, "<html>"), sleep: noSleep })).rejects.toThrow(/not JSON/);
    let n = 0;
    await expect(getJson("u", { fetchImpl: async () => (n++, res(404, {})), sleep: noSleep })).rejects.toThrow(/HTTP 404/);
    expect(n).toBe(1);
  });
  it("searchCoin surfaces a persistent 429 as an error, not as a refusal", async () => {
    await expect(searchCoin("TEL", { fetchImpl: async () => res(429, {}), sleep: noSleep, retries: 1 })).rejects.toThrow(/429/);
  });
});

describe("searchCoin with the real TEL payloads", () => {
  it("/search for TEL lacks the coin, so the full list is checked and finds telcoin-2", async () => {
    const fetchImpl = fakeFetch({ "/search": load("search-tel.json"), "/coins/list": load("list-tel.json") });
    expect(await searchCoin("TEL", { fetchImpl })).toMatchObject({ status: "ok", coinId: "telcoin-2" });
  });
  it("lookupCoin TEL resolves the current Telcoin on ethereum", async () => {
    const fetchImpl = fakeFetch({ "/search": load("search-tel.json"), "/coins/list": load("list-tel.json"), "/coins/telcoin-2": load("coin-telcoin-2.json") });
    expect(await lookupCoin("TEL", { fetchImpl })).toMatchObject({ status: "ok", coinId: "telcoin-2", origin: { chain: "ethereum" } });
  });
});

describe("lookupCoin and the CLI helpers", () => {
  it("searches then reads the coin through the injected fetch", async () => {
    const fetchImpl = fakeFetch({ "/search": load("search-zbcn.json"), "/coins/zebec-network": load("coin-zebec-network.json") });
    expect(await lookupCoin("ZBCN", { fetchImpl })).toMatchObject({ status: "ok", coinId: "zebec-network", origin: { chain: "solana" } });
  });
  it("stops at ambiguous without reading a coin", async () => {
    expect((await searchCoin("abc", { fetchImpl: fakeFetch({ "/search": load("search-abc.json") }) })).status).toBe("ambiguous");
  });
  it("surfaces an HTTP error", async () => {
    await expect(lookupCoin("TEL", { fetchImpl: fakeFetch({}), sleep: noSleep })).rejects.toThrow(/HTTP 404/);
  });
  it("maps refused to exit 4 and ambiguous to exit 5", () => {
    expect(new CoinResolutionError({ status: "refused", reason: "r" }).exitCode).toBe(4);
    expect(new CoinResolutionError({ status: "ambiguous", reason: "r", candidates: [] }).exitCode).toBe(5);
  });
  it("describes each outcome", () => {
    expect(describeResolution(resolveCoin(load("coin-telcoin.json")))[0]).toContain("origin ethereum 0x467b");
    expect(describeResolution(resolveCoin(load("coin-hedera-hashgraph.json")))[0]).toContain("(native coin)");
  });
  it("parseArgs accepts --coin without --address", () => {
    expect(parseArgs(["--coin", "TEL"]).coin).toBe("TEL");
  });
});

describe("onboard main --coin exit codes (injected fetch)", () => {
  const logger = { log: () => {}, warn: () => {}, error: () => {} };
  it("a refused coin throws exitCode 4 with the reason", async () => {
    const fetchImpl = fakeFetch({ "/search": load("search-cro.json"), "/coins/crypto-com-chain": load("coin-crypto-com-chain.json") });
    await expect(main(["--coin", "CRO"], { logger, fetchImpl, sleep: noSleep })).rejects.toMatchObject({ exitCode: 4, message: expect.stringContaining("native coin of Cronos") });
  });
  it("BNB is refused with exitCode 4", async () => {
    const fetchImpl = fakeFetch({ "/search": load("search-bnb.json"), "/coins/binancecoin": load("coin-binancecoin.json") });
    await expect(main(["--coin", "BNB"], { logger, fetchImpl, sleep: noSleep })).rejects.toMatchObject({ exitCode: 4 });
  });
  it("an ambiguous coin throws exitCode 5 and logs the candidates", async () => {
    const lines = [];
    const fetchImpl = fakeFetch({ "/search": load("search-abc.json") });
    await expect(main(["--coin", "abc"], { logger: { ...logger, log: (l) => lines.push(l) }, fetchImpl, sleep: noSleep })).rejects.toMatchObject({ exitCode: 5 });
    expect(lines.join("\n")).toContain("abc-protocol");
  });
  it("a rate-limited lookup is a plain error (exit 1), not a refusal", async () => {
    const err = await main(["--coin", "TEL"], { logger, fetchImpl: async () => res(429, {}), sleep: noSleep }).catch((e) => e);
    expect(err.message).toMatch(/429/);
    expect(err.exitCode).toBeUndefined();
  });
  it("--coin cannot be combined with --address", async () => {
    await expect(main(["--coin", "TEL", "--address", "0x1"], { logger })).rejects.toThrow(/cannot be combined/);
  });
});
