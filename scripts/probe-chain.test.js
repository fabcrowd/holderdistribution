import { describe, expect, it, vi } from "vitest";
import { SPANS, checkArchive, findMaxSpan, main, probeEndpoint } from "./probe-chain.js";

const hex = (n) => "0x" + n.toString(16);
const noSleep = async () => {};
const HEAD = 5_000_000;

/** Mock node: rejects eth_getLogs spans over `cap`, and blocks older than `keep` behind head. */
function mockNode({ chainId = 25, cap = 2000, keep = Infinity, rangeError = "maximum [from, to] blocks distance: 2000" } = {}) {
  const calls = [];
  const call = vi.fn(async (url, method, params) => {
    calls.push(method);
    if (method === "eth_chainId") return hex(chainId);
    if (method === "eth_blockNumber") return hex(HEAD);
    const [{ fromBlock, toBlock }] = params;
    const from = Number.parseInt(fromBlock, 16);
    const to = Number.parseInt(toBlock, 16);
    if (to - from + 1 > cap) throw new Error(rangeError);
    if (HEAD - from > keep) throw new Error("Archive requests require a personal token");
    return [];
  });
  return { call, calls };
}

describe("findMaxSpan", () => {
  it("returns the first (widest) span the node accepts and lists the rejected ones", async () => {
    const { call } = mockNode({ cap: 2000 });
    const r = await findMaxSpan({ call, url: "https://x.example", head: HEAD, sleep: noSleep });
    expect(r.maxSpanAccepted).toBe(2000);
    expect(r.rejected.map((x) => x.span)).toEqual([100_000, 50_000, 10_000, 5_000]);
    expect(r.rejected[0].error).toMatch(/blocks distance/);
  });

  it("returns the widest span when nothing is rejected", async () => {
    const { call } = mockNode({ cap: Infinity });
    expect((await findMaxSpan({ call, url: "u", head: HEAD, sleep: noSleep })).maxSpanAccepted).toBe(SPANS[0]);
  });

  it("returns null when even the smallest span is rejected", async () => {
    const { call } = mockNode({ cap: 5 });
    const r = await findMaxSpan({ call, url: "u", head: HEAD, sleep: noSleep });
    expect(r.maxSpanAccepted).toBeNull();
    expect(r.rejected).toHaveLength(SPANS.length);
  });

  it("skips spans longer than the chain", async () => {
    const { call } = mockNode({ cap: Infinity });
    expect((await findMaxSpan({ call, url: "u", head: 600, sleep: noSleep })).maxSpanAccepted).toBe(500);
  });

  it("retries a rate-limited call instead of recording a range rejection", async () => {
    let n = 0;
    const call = async () => {
      if (++n === 1) throw new Error("HTTP 429 slow down");
      return [];
    };
    const r = await findMaxSpan({ call, url: "u", head: HEAD, sleep: noSleep });
    expect(r).toEqual({ maxSpanAccepted: SPANS[0], rejected: [] });
  });
});

describe("checkArchive", () => {
  it("reports whether blocks far behind head are served", async () => {
    expect(await checkArchive({ call: mockNode().call, url: "u", head: HEAD, sleep: noSleep })).toEqual({ servesOldBlocks: true, testedDepthBlocks: 1_000_000 });
    const pruned = await checkArchive({ call: mockNode({ keep: 100_000 }).call, url: "u", head: HEAD, sleep: noSleep });
    expect(pruned).toMatchObject({ servesOldBlocks: false, testedDepthBlocks: 1_000_000 });
    expect(pruned.error).toMatch(/Archive/);
  });
});

describe("probeEndpoint", () => {
  it("reports host only, the cap, archive status and half the cap as the recommendation", async () => {
    const r = await probeEndpoint({ url: "https://evm.example.test/v2/secretkey", expectedChainId: 25, call: mockNode({ cap: 2000 }).call, sleep: noSleep });
    expect(r).toMatchObject({ endpoint: "evm.example.test", chainId: 25, chainIdMatches: true, head: HEAD, maxSpanAccepted: 2000, recommendedMaxLogRange: 1000, ok: true });
    expect(JSON.stringify(r)).not.toContain("secretkey");
    expect(r.archive.servesOldBlocks).toBe(true);
  });

  it("flags a chain id mismatch as not ok", async () => {
    const r = await probeEndpoint({ url: "https://evm.example.test", expectedChainId: 56, call: mockNode({ chainId: 25 }).call, sleep: noSleep });
    expect(r).toMatchObject({ chainIdMatches: false, ok: false });
  });

  it("reports an unreachable endpoint without throwing", async () => {
    const call = async () => { throw new Error("fetch failed"); };
    expect(await probeEndpoint({ url: "https://down.example.test", call, sleep: noSleep })).toMatchObject({ endpoint: "down.example.test", ok: false, error: "fetch failed" });
  });
});

describe("main", () => {
  it("prints one JSON object for --chain with --url", async () => {
    const log = vi.fn();
    const result = await main(["--chain", "cronos", "--url", "https://evm.example.test"], { call: mockNode({ cap: 2000 }).call, log });
    expect(result.chain).toBe("cronos");
    expect(result.chainId).toBe(25);
    expect(JSON.parse(log.mock.calls[0][0]).endpoints[0].maxSpanAccepted).toBe(2000);
  });

  it("rejects an unknown chain and a non-https url", async () => {
    await expect(main(["--chain", "nope"], { call: vi.fn(), log: vi.fn() })).rejects.toThrow(/--chain/);
    await expect(main(["--chain", "bsc", "--url", "http://x"], { call: vi.fn(), log: vi.fn() })).rejects.toThrow(/https/);
  });
});
