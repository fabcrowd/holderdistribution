import { describe, expect, it } from "vitest";
import { runConformance } from "../adapter/conformance.js";
import { readFullList, readPositionsFull } from "../adapter/read.js";
import { adapterForChain, chainExplorerUrl, loadChainAdapter } from "../chainAdapters.js";
import { CHAIN_VMS, capabilityFlags, resolveChainVm, vmPinsToBlock, vmUsesNativeAsset, VM_CAPS } from "../chainVms.js";
import { moduleAccountAddress } from "./address.js";
import { cosmosAdapter } from "./adapter.js";
import { encodeBech32 } from "./bech32.js";
import { createMockLcd, stakedChainFixture } from "./mockLcd.js";
import { COSMOS_CHAIN_PRESETS } from "./presets.js";
import { BONDED_POOL, NOT_BONDED_POOL } from "./stake.js";

const encode = (i, hrp = "cro") => encodeBech32(hrp, Uint8Array.from({ length: 20 }, (_, k) => (i * 17 + k) & 255));
const chain = (extra = {}) => ({ ...COSMOS_CHAIN_PRESETS["cronos-pos"], ...extra });
const ledgerOf = (mock, extra = {}) => cosmosAdapter.ledger(chain(extra), { fetch: mock.fetch, sleep: async () => {}, random: () => 0 });
const poolBonded = moduleAccountAddress(BONDED_POOL, { hrp: "cro" });
const poolNotBonded = moduleAccountAddress(NOT_BONDED_POOL, { hrp: "cro" });

describe("registration", () => {
  it("is a vm with a loader, native-asset, unpinned, and reads flows from the node's transaction search", async () => {
    expect(CHAIN_VMS).toContain("cosmos");
    expect(VM_CAPS.cosmos).toMatchObject({ nativeAsset: true, pinsToBlock: false, historyBackfill: "none", cexSource: "list", cexHistory: false, liveFlowScan: false, mirrorFlowScan: false, eventFlowScan: true, blockGapFill: false, cexCandidates: false, flowFeeds: true });
    expect(vmUsesNativeAsset("cosmos")).toBe(true);
    expect(vmPinsToBlock("cosmos")).toBe(false);
    expect(capabilityFlags(["cosmos"])).toEqual({ HD_CAP_LIVE_FLOW_SCAN: "false", HD_CAP_MIRROR_FLOW_SCAN: "false", HD_CAP_EVENT_FLOW_SCAN: "true", HD_CAP_BLOCK_GAP_FILL: "false", HD_CAP_CEX_CANDIDATES: "false" });
    expect(resolveChainVm(COSMOS_CHAIN_PRESETS.cronos)).toBe("cosmos");
    expect(await loadChainAdapter("cosmos")).toBe(cosmosAdapter);
    expect(await adapterForChain({ key: "x", vm: "cosmos" })).toBe(cosmosAdapter);
  });

  it("builds explorer links from the chain's own root: Mintscan for cronos-pos, Cronoscan for cronos", () => {
    const pos = COSMOS_CHAIN_PRESETS["cronos-pos"];
    const address = encode(1);
    expect(cosmosAdapter.explorerUrl(pos, "address", address)).toBe(`https://mintscan.io/crypto-org/address/${address}`);
    const hex = `0x${"AB".repeat(20)}`;
    expect(chainExplorerUrl(COSMOS_CHAIN_PRESETS.cronos, "address", hex)).toBe(`https://cronoscan.com/address/0x${"ab".repeat(20)}`);
    expect(cosmosAdapter.explorerUrl(COSMOS_CHAIN_PRESETS.cronos, "tx", "ABC")).toBe("https://cronoscan.com/tx/ABC");
  });

  it("normalizes per the chain's address format", () => {
    const bech = encode(7, "crc");
    expect(cosmosAdapter.normalizeAddress(COSMOS_CHAIN_PRESETS.cronos, bech)).toMatch(/^0x[0-9a-f]{40}$/);
    expect(cosmosAdapter.isAddress(COSMOS_CHAIN_PRESETS["cronos-pos"], bech)).toBe(false);
    expect(cosmosAdapter.isAddress(COSMOS_CHAIN_PRESETS["cronos-pos"], encode(7))).toBe(true);
  });

  it("reads supply as token metadata and health from the supply endpoint", async () => {
    const mock = createMockLcd({ denom: "basecro", owners: [{ address: encode(1), amount: 150_000_000 }] });
    const meta = await cosmosAdapter.tokenMeta(chain(), null, { fetch: mock.fetch });
    expect(meta).toMatchObject({ symbol: "CRO", decimals: 8, supplyRaw: 150_000_000n, supply: 1.5 });
    expect(await cosmosAdapter.health(chain(), { fetch: mock.fetch })).toEqual(chain().lcdUrls);
  });
});

describe("the cosmos ledger conforms to the adapter contract", () => {
  const owners = Array.from({ length: 45 }, (_, i) => ({ address: encode(i + 1), amount: 1000 + i }));
  const options = { firstDay: "2026-01-01", days: 3, ranges: 4 };

  it("passes every conformance check on a static chain, across several pages", async () => {
    const mock = createMockLcd({ denom: "basecro", owners });
    const result = await runConformance(ledgerOf(mock, { pageLimit: 10, staking: undefined }), null, options);
    expect(result.checks.filter((c) => !c.ok)).toEqual([]);
    expect(result.ok).toBe(true);
    const detail = (name) => result.checks.find((c) => c.name === name).detail;
    expect(detail("core-rule")).toMatch(/^skipped/);
    expect(detail("live-mode")).toBe("");
    expect(detail("positions-core-rule")).toMatch(/^skipped/); // no staking declared
  });

  it("passes with staking declared, serving bonded and unbonding positions", async () => {
    const { owners: staked, validators } = stakedChainFixture({ encode, poolBonded, poolNotBonded });
    const mock = createMockLcd({ denom: "basecro", owners: staked, validators });
    const ledger = ledgerOf(mock, { pageLimit: 2 });
    expect(ledger.positionKinds).toEqual(["bonded", "unbonding"]);
    const result = await runConformance(ledger, null, options);
    expect(result.checks.filter((c) => !c.ok)).toEqual([]);
    expect(result.checks.find((c) => c.name === "positions-core-rule").detail).toBe("");
    const bonded = await readPositionsFull(ledger, null, "bonded", { ranges: ledger.ranges(null, 1) });
    expect(bonded).toMatchObject({ rows: 3, sum: 1100n });
    expect(await readPositionsFull(ledger, null, "unbonding", { ranges: ledger.ranges(null, 1) })).toMatchObject({ rows: 1, sum: 75n });
  });

  it("lists exactly the chain's balances with sorted-free paging and the supply as discover().supply", async () => {
    const mock = createMockLcd({ denom: "basecro", owners });
    const ledger = ledgerOf(mock, { pageLimit: 7 });
    const info = await ledger.discover(null);
    expect(info).toMatchObject({ decimals: 8, supply: BigInt(owners.reduce((s, o) => s + o.amount, 0)) });
    expect(info.start).toEqual({ height: 1000, id: "HASH1000" });
    const stats = await readFullList(ledger, null, "live", { ranges: ledger.ranges(null, 4) });
    expect(ledger.ranges(null, 4)).toHaveLength(1);
    expect(stats).toMatchObject({ rows: 45, sum: info.supply, pages: 7 });
  });

  it("refuses a past read and a bad page token by name", async () => {
    const ledger = ledgerOf(createMockLcd({ denom: "basecro", owners }));
    await expect(ledger.fullList(null, { height: 1, id: "x" }, ledger.ranges(null, 1)[0])).rejects.toMatchObject({ code: "past-unreadable" });
    await expect(ledger.fullList(null, "live", ledger.ranges(null, 1)[0], "garbage")).rejects.toMatchObject({ code: "resume-rejected" });
    expect(() => ledger.ranges(null, 0)).toThrow(RangeError);
  });

  it("fails live-mode when the chain moves, because it reports no changes (changeSource none)", async () => {
    let live = owners;
    const mock = createMockLcd({ denom: "basecro", owners });
    const moving = { ...ledgerOf(mock, { pageLimit: 100 }) };
    const real = moving.fullList;
    moving.fullList = async (...args) => {
      const page = await real(...args);
      return live === owners ? page : { ...page, rows: page.rows.map((r) => ({ ...r, balance: r.balance + 1n })), total: page.total, sum: page.sum + BigInt(page.rows.length) };
    };
    const result = await runConformance(moving, null, { ...options, advance: () => (live = []) });
    expect(result.checks.filter((c) => !c.ok).map((c) => c.name)).toContain("live-mode");
  });
});
