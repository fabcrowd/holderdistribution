import { describe, expect, it } from "vitest";
import { cosmosAdapter } from "./adapter.js";
import { moduleAccountAddress } from "./address.js";
import { encodeBech32 } from "./bech32.js";
import { createMockLcd, stakedChainFixture } from "./mockLcd.js";
import { checkSupply, cosmosConfig, rawToNumber, resumeProblem, RESUME_MAX_AGE_MS } from "./scan.js";
import { BONDED_POOL, NOT_BONDED_POOL } from "./stake.js";

const encode = (i, hrp = "cro") => encodeBech32(hrp, Uint8Array.from({ length: 20 }, (_, k) => (i * 17 + k) & 255));
const chain = (extra = {}) => ({ key: "testchain", vm: "cosmos", asset: { kind: "native", decimals: 8 }, denom: "basecro", bech32Prefix: "cro", lcdUrls: ["https://a.example", "https://b.example"], ...extra });
const quiet = { log() {}, warn() {} };
const run = (mock, extra = {}, chainExtra = {}) => cosmosAdapter.scanChain(chain(chainExtra), { fetch: mock.fetch, sleep: async () => {}, random: () => 0, logger: quiet, ...extra });
const manyOwners = (n) => Array.from({ length: n }, (_, i) => ({ address: encode(i + 1), amount: 100 + i }));

describe("the owner crawl", () => {
  it("lists every positive balance across pages, skips zero rows and sums to supply", async () => {
    const owners = [...manyOwners(25), { address: encode(99), amount: 0 }];
    const mock = createMockLcd({ denom: "basecro", owners });
    const scan = await run(mock, {}, { pageLimit: 10 });
    expect(scan.balances.size).toBe(25);
    expect(scan.checkpointData).toMatchObject({ vm: "cosmos", holders: 25, pages: 3, pinned: true, lastBlock: 999, unlistedRawTotal: "0", denom: "basecro", decimals: 8 });
    const total = owners.reduce((s, o) => s + BigInt(o.amount), 0n);
    expect(scan.checkpointData.heldRawTotal).toBe(String(total));
    expect(scan.tokenTotals.legacy).toBeCloseTo(Number(total) / 1e8, 12);
    expect(scan.balances.get(encode(1))).toBeCloseTo(100 / 1e8, 12);
    expect(mock.calls.every((c) => !c.query.includes("count_total"))).toBe(true);
  });

  it("pins to the block before the head when the node echoes the height, and sends the header on every data request", async () => {
    const mock = createMockLcd({ denom: "basecro", owners: manyOwners(5) });
    await run(mock);
    const data = mock.calls.filter((c) => c.path !== "/cosmos/base/tendermint/v1beta1/blocks/latest");
    expect(data.length).toBeGreaterThan(2);
    expect(data.every((c) => c.height === "999")).toBe(true);
  });

  it("falls back to a live snapshot when the node ignores the height header, and allows the documented drift", async () => {
    const owners = manyOwners(5).map((o) => ({ ...o, amount: o.amount * 1_000_000_000 }));
    const total = owners.reduce((s, o) => s + o.amount, 0);
    const mock = createMockLcd({ denom: "basecro", owners, honorsHeight: false, supply: String(total + 100) });
    const scan = await run(mock);
    expect(scan.checkpointData).toMatchObject({ pinned: false, lastBlock: 1000, unlistedRawTotal: "100" });
  });

  it("falls back to live when the node refuses the pinned height", async () => {
    const mock = createMockLcd({ denom: "basecro", owners: manyOwners(5), minHeight: 5000 });
    const scan = await run(mock);
    expect(scan.checkpointData.pinned).toBe(false);
  });

  it("refuses a snapshot whose owners differ from supply: any difference when pinned, beyond 0.1% when live", async () => {
    const owners = manyOwners(5);
    const total = owners.reduce((s, o) => s + o.amount, 0);
    await expect(run(createMockLcd({ denom: "basecro", owners, supply: String(total + 1) }))).rejects.toThrow(/difference 1, allowed 0, pinned snapshot/);
    await expect(run(createMockLcd({ denom: "basecro", owners, honorsHeight: false, supply: String(total * 2) }))).rejects.toThrow(/live snapshot/);
  });

  it("refuses an address listed twice and an address that is not valid", async () => {
    const owners = manyOwners(4);
    await expect(run(createMockLcd({ denom: "basecro", owners, ownersTamper: (items) => [...items, items[0]] }))).rejects.toThrow(/twice/);
    await expect(run(createMockLcd({ denom: "basecro", owners: [...owners, { address: "not-an-address", amount: 5 }] }))).rejects.toThrow(/not a valid address/);
  });

  it("stores a hex chain's accounts as 0x lowercase hex", async () => {
    const owners = [1, 2, 3].map((i) => ({ address: encode(i, "crc"), amount: 10 * i }));
    const scan = await run(createMockLcd({ denom: "basecro", owners }), {}, { bech32Prefix: "crc", addressFormat: "hex", asset: { kind: "native", decimals: 18 } });
    expect([...scan.balances.keys()].every((a) => /^0x[0-9a-f]{40}$/.test(a))).toBe(true);
    expect(scan.balances.size).toBe(3);
  });

  it("converts 18-decimal balances from exact base units", () => {
    expect(rawToNumber(1_500_000_000_000_000_000n, 18)).toBe(1.5);
    expect(rawToNumber(123_456_789n, 8)).toBeCloseTo(1.23456789, 12);
  });
});

describe("pin integrity", () => {
  const A = "https://a.example";
  const B = "https://b.example";
  const owners = manyOwners(25);

  it("fails over from a node that stops honoring the pin to one that serves it, and never accepts a page from the wrong height", async () => {
    const mock = createMockLcd({ denom: "basecro", owners, honorsHeight: (root, index) => root === B || index < 2 }); // A passes the probe, then ignores the pin
    const scan = await run(mock, {}, { pageLimit: 10 });
    expect(scan.checkpointData).toMatchObject({ pinned: true, holders: 25, unlistedRawTotal: "0" });
    const ownerCalls = mock.calls.filter((c) => c.path.includes("denom_owners"));
    expect(ownerCalls.some((c) => c.root === A)).toBe(true); // tried the ignoring node first
    expect(ownerCalls.filter((c) => c.root === B).length).toBeGreaterThanOrEqual(3);
  });

  it("fails the crawl with a clear error when no node serves the pinned height mid-crawl, instead of mixing heights", async () => {
    // Both nodes honor the pin for the probe and the first calls, then stop.
    const mock = createMockLcd({ denom: "basecro", owners, honorsHeight: (_root, index) => index < 4 });
    await expect(run(mock, {}, { pageLimit: 10 })).rejects.toThrow(/not the pinned height 999/);
  });

  it("is live, with a warning on stderr and in the checkpoint, when no node serves the pin", async () => {
    const warnings = [];
    const mock = createMockLcd({ denom: "basecro", owners, honorsHeight: false });
    const scan = await run(mock, { logger: { log() {}, warn: (m) => warnings.push(m) } });
    expect(scan.checkpointData.pinned).toBe(false);
    expect(scan.checkpointData.warnings[0]).toMatch(/live snapshot/);
    expect(warnings.join("\n")).toMatch(/WARNING.*LIVE snapshot/);
  });
});

describe("resume", () => {
  it("discards a malformed or foreign saved state with a warning and scans fresh, never crashing", async () => {
    const owners = manyOwners(12);
    const states = [];
    await run(createMockLcd({ denom: "basecro", owners }), { onProgress: (s) => states.push(JSON.parse(JSON.stringify(s))) }, { pageLimit: 5 });
    const good = states[0];
    const bad = {
      "another chain": { ...good, chain: "other" },
      "another denom": { ...good, denom: "uother" },
      "height is a string": { ...good, height: "999" },
      "rows missing": { ...good, open: { owners: { key: good.open.owners.key } } },
      "row is not a pair": { ...good, open: { owners: { key: good.open.owners.key, rows: [["a"]] } } },
      "amount is not a number": { ...good, open: { owners: { key: good.open.owners.key, rows: [["a", "x"]] } } },
      "not an object": "garbage",
    };
    for (const [label, resume] of Object.entries(bad)) {
      const warnings = [];
      const scan = await run(createMockLcd({ denom: "basecro", owners }), { resume, logger: { log() {}, warn: (m) => warnings.push(m) } }, { pageLimit: 5 });
      expect(scan.balances.size, label).toBe(12);
      expect(warnings.join(), label).toMatch(/ignoring saved scan state/);
    }
  });

  it("saves progress at each page key, and a rerun continues from the saved key without re-reading earlier pages", async () => {
    const owners = manyOwners(30);
    const first = createMockLcd({ denom: "basecro", owners, fail: (path, _i) => null });
    const states = [];
    await run(first, { onProgress: (s) => states.push(JSON.parse(JSON.stringify(s))) }, { pageLimit: 10 });
    expect(states).toHaveLength(2);
    const saved = states[0];
    expect(cosmosAdapter.resumeProblem(chain(), saved)).toBeNull();
    expect(saved.open.owners.rows).toHaveLength(10);

    const second = createMockLcd({ denom: "basecro", owners });
    const scan = await run(second, { resume: saved }, { pageLimit: 10 });
    expect(scan.balances.size).toBe(30);
    expect(scan.checkpointData).toMatchObject({ pinned: true, lastBlock: 999 });
    const ownerCalls = second.calls.filter((c) => c.path.includes("denom_owners"));
    expect(ownerCalls).toHaveLength(2);
    expect(second.calls.some((c) => c.path.endsWith("/blocks/latest"))).toBe(false);
  });

  it("drops a state older than the age limit and starts fresh", async () => {
    const owners = manyOwners(12);
    const states = [];
    await run(createMockLcd({ denom: "basecro", owners }), { onProgress: (s) => states.push(JSON.parse(JSON.stringify(s))) }, { pageLimit: 5 });
    const old = states[0];
    const later = () => new Date(Date.parse(old.timestamp) + RESUME_MAX_AGE_MS + 1000);
    const warnings = [];
    const mock = createMockLcd({ denom: "basecro", owners });
    const scan = await run(mock, { resume: old, now: later, logger: { log() {}, warn: (m) => warnings.push(m) } }, { pageLimit: 5 });
    expect(warnings.join()).toMatch(/older than/);
    expect(scan.balances.size).toBe(12);
    expect(mock.calls.filter((c) => c.path.includes("denom_owners")).length).toBeGreaterThan(2);
  });

  it("rejects a malformed state, another denom, a finished state and an unknown version", () => {
    const good = { version: 1, denom: "basecro", timestamp: "2026-12-13T00:00:00Z", height: 5, pinned: true, ranges: {}, open: { owners: { key: null, rows: [] } } };
    expect(resumeProblem(good, { denom: "basecro" })).toBeNull();
    expect(resumeProblem({ ...good, denom: "other" }, { denom: "basecro" })).toMatch(/denom/);
    expect(resumeProblem({ ...good, complete: true }, { denom: "basecro" })).toMatch(/finished/);
    expect(resumeProblem({ ...good, version: 9 }, { denom: "basecro" })).toMatch(/version/);
    expect(resumeProblem({ ...good, open: {} }, { denom: "basecro" })).toMatch(/malformed/);
    expect(resumeProblem(null, { denom: "basecro" })).toMatch(/malformed/);
  });
});

describe("staking positions", () => {
  const poolBonded = moduleAccountAddress(BONDED_POOL, { hrp: "cro" });
  const poolNotBonded = moduleAccountAddress(NOT_BONDED_POOL, { hrp: "cro" });
  const fixture = () => stakedChainFixture({ encode, poolBonded, poolNotBonded });

  it("reconciles the holder total to supply, with delegators carrying their stake and the pools only their dust", async () => {
    const { owners, validators, expected } = fixture();
    const mock = createMockLcd({ denom: "basecro", owners, validators });
    const scan = await run(mock, {}, { staking: "cosmos" });
    const raw = new Map([...scan.balances].map(([a, v]) => [a, Math.round(v * 1e8)]));
    expect(Object.fromEntries(raw)).toEqual(Object.fromEntries([...expected].map(([a, v]) => [a, Number(v)])));
    expect(scan.checkpointData.heldRawTotal).toBe(scan.checkpointData.supplyRaw);
    expect(scan.checkpointData.staking).toMatchObject({ validators: 2, delegations: 4, unbondingEntries: 2, bondedRawTotal: "1100", unbondingRawTotal: "75" });
    expect(scan.positions.bonded.get(encode(4))).toBe(690n);
    const pool = scan.checkpointData.moduleAccounts.find((m) => m.name === BONDED_POOL);
    expect(pool).toMatchObject({ address: poolBonded, bankBalanceRaw: "1003", afterAttributionRaw: "3" });
    expect(scan.checkpointData.moduleAccounts.map((m) => m.name)).toEqual(expect.arrayContaining(["distribution", "fee_collector", "mint", "gov"]));
  });

  it("leaves the pool accounts untouched when the chain does not declare staking", async () => {
    const { owners, validators } = fixture();
    const scan = await run(createMockLcd({ denom: "basecro", owners, validators }));
    expect(scan.balances.get(poolBonded)).toBeCloseTo(1003 / 1e8, 12);
    expect(scan.checkpointData.staking).toBeUndefined();
  });

  it("refuses a snapshot whose delegations exceed the bonded pool", async () => {
    const { owners, validators } = fixture();
    const short = owners.map((o) => (o.address === poolBonded ? { ...o, amount: 500 } : o));
    await expect(run(createMockLcd({ denom: "basecro", owners: short, validators }), {}, { staking: "cosmos" })).rejects.toThrow(/staking claims on bonded_tokens_pool/);
  });
});

describe("checkSupply and config", () => {
  it("is exact when pinned and proportional when live", () => {
    expect(() => checkSupply({ listedRaw: 100n, supplyRaw: 101n, pinned: true })).toThrow();
    expect(checkSupply({ listedRaw: 1_000_000n, supplyRaw: 1_000_999n, pinned: false })).toMatchObject({ diffRaw: 999n, allowedRaw: 1000n });
    expect(() => checkSupply({ listedRaw: 1_000_000n, supplyRaw: 1_001_002n, pinned: false })).toThrow(/allowed 1001/);
  });

  it("names the missing setting", () => {
    expect(() => cosmosConfig({ key: "x", asset: { decimals: 8 }, lcdUrls: ["https://a"] })).toThrow(/denom/);
    expect(() => cosmosConfig({ key: "x", denom: "u", lcdUrls: ["https://a"] })).toThrow(/decimals/);
    expect(() => cosmosConfig({ key: "x", denom: "u", asset: { decimals: 8 }, lcdUrls: [] })).toThrow(/lcdUrls/);
    expect(() => cosmosConfig({ key: "x", denom: "u", asset: { decimals: 8 }, lcdUrls: ["https://a"], addressFormat: "base58" })).toThrow(/addressFormat/);
  });
});
