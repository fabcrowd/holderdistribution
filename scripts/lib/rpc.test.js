import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import yaml from "yaml";
import { getLogs, getUsableRpcUrls, getPublicFallbackUrls, __resetRpcCachesForTests } from "./rpc.js";

const hex = (n) => "0x" + n.toString(16);
const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let realFetch;
beforeEach(() => {
  realFetch = globalThis.fetch;
  __resetRpcCachesForTests();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
  delete process.env.ETH_RPC_0;
  delete process.env.PUBLIC_RPC_FALLBACK;
});

describe("getLogs range-limit handling", () => {
  it("bisects when a provider rejects a range with vague 'too large' wording, then remembers the span", async () => {
    const MAX = 1000; // this fake provider accepts at most 1000 blocks
    const calls = [];
    globalThis.fetch = vi.fn(async (_url, init) => {
      const { params } = JSON.parse(init.body);
      const from = Number.parseInt(params[0].fromBlock, 16);
      const to = Number.parseInt(params[0].toBlock, 16);
      calls.push(to - from + 1);
      if (to - from + 1 > MAX) {
        // Tenderly-style: generic message, actionable text in error.data.
        return jsonResponse({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "invalid params", data: "Block range too large for public access" } });
      }
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: [{ blockNumber: hex(from), topics: [], data: "0x" }] });
    });

    const filter = { fromBlock: hex(0), toBlock: hex(3999), address: "0xabc", topics: [] };
    const logs = await getLogs("https://rpc.example/a", filter);
    // 4000 blocks -> bisected to 2000 -> 1000: four 1000-block windows succeed.
    expect(logs).toHaveLength(4);

    // Second call over the same URL goes straight to <=1000-block windows: no new rejection.
    calls.length = 0;
    await getLogs("https://rpc.example/a", filter);
    expect(calls.every((c) => c <= MAX)).toBe(true);
  });

  it("bisects a dense range on a result-count rejection without remembering the span", async () => {
    const DENSE_END = 1999; // blocks 0..1999 are dense: any range touching them over 500 blocks returns too many results
    const calls = [];
    globalThis.fetch = vi.fn(async (_url, init) => {
      const { params } = JSON.parse(init.body);
      const from = Number.parseInt(params[0].fromBlock, 16);
      const to = Number.parseInt(params[0].toBlock, 16);
      calls.push({ from, to });
      if (from <= DENSE_END && to - from + 1 > 500) {
        return jsonResponse({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "query returned more than 10000 results" } });
      }
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: [{ blockNumber: hex(from), topics: [], data: "0x" }] });
    });

    const dense = await getLogs("https://rpc.example/dense", { fromBlock: hex(0), toBlock: hex(1999), address: "0xabc", topics: [] });
    // 2000 -> 1000 -> 500: four 500-block windows, returned in order.
    expect(dense.map((l) => Number.parseInt(l.blockNumber, 16))).toEqual([0, 500, 1000, 1500]);

    // A later sparse range on the same URL goes out at the full width, not the bisected one.
    calls.length = 0;
    const sparse = await getLogs("https://rpc.example/dense", { fromBlock: hex(5000), toBlock: hex(6999), address: "0xabc", topics: [] });
    expect(calls).toEqual([{ from: 5000, to: 6999 }]);
    expect(sparse).toHaveLength(1);
  });

  it("still remembers the span for a span-limit rejection", async () => {
    const calls = [];
    globalThis.fetch = vi.fn(async (_url, init) => {
      const { params } = JSON.parse(init.body);
      const from = Number.parseInt(params[0].fromBlock, 16);
      const to = Number.parseInt(params[0].toBlock, 16);
      calls.push(to - from + 1);
      if (to - from + 1 > 500) return jsonResponse({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "block range too large" } });
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: [{}] });
    });
    await getLogs("https://rpc.example/span", { fromBlock: hex(0), toBlock: hex(1999), address: "0xabc", topics: [] });
    calls.length = 0;
    await getLogs("https://rpc.example/span", { fromBlock: hex(5000), toBlock: hex(6999), address: "0xabc", topics: [] });
    expect(calls.every((c) => c <= 500)).toBe(true);
  });

  it("still remembers the span when a result-size message also names a block range (Alchemy wording)", async () => {
    const calls = [];
    globalThis.fetch = vi.fn(async (_url, init) => {
      const { params } = JSON.parse(init.body);
      const from = Number.parseInt(params[0].fromBlock, 16);
      const to = Number.parseInt(params[0].toBlock, 16);
      calls.push(to - from + 1);
      if (to - from + 1 > 500) {
        return jsonResponse({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Log response size exceeded. You can make eth_getLogs requests with up to a 2K block range and no limit on the response size" } });
      }
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: [{}] });
    });
    await getLogs("https://rpc.example/alchemy-like", { fromBlock: hex(0), toBlock: hex(1999), address: "0xabc", topics: [] });
    calls.length = 0;
    await getLogs("https://rpc.example/alchemy-like", { fromBlock: hex(5000), toBlock: hex(6999), address: "0xabc", topics: [] });
    expect(calls.every((c) => c <= 500)).toBe(true);
  });

  it("still honours an explicit 'up to N block range' limit", async () => {
    globalThis.fetch = vi.fn(async (_url, init) => {
      const { params } = JSON.parse(init.body);
      const span = Number.parseInt(params[0].toBlock, 16) - Number.parseInt(params[0].fromBlock, 16) + 1;
      if (span > 10) return jsonResponse({ jsonrpc: "2.0", id: 1, error: { code: -32600, message: "you can make eth_getLogs requests with up to a 10 block range" } });
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: [{}] });
    });
    const logs = await getLogs("https://rpc.example/b", { fromBlock: hex(0), toBlock: hex(29), address: "0xabc", topics: [] });
    expect(logs).toHaveLength(3);
  });

  it("splits a range rejected with a bare empty -32603 and does not remember the smaller span", async () => {
    const DENSE_FROM = 100;
    const DENSE_TO = 199;
    const calls = [];
    globalThis.fetch = vi.fn(async (_url, init) => {
      const { params } = JSON.parse(init.body);
      const from = Number.parseInt(params[0].fromBlock, 16);
      const to = Number.parseInt(params[0].toBlock, 16);
      calls.push([from, to]);
      const touchesDense = from <= DENSE_TO && to >= DENSE_FROM;
      if (touchesDense && to - from + 1 > 50) {
        return jsonResponse({ jsonrpc: "2.0", id: 1, error: { code: -32603, message: "", data: null } });
      }
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: [{ blockNumber: hex(from), topics: [], data: "0x" }] });
    });
    const logs = await getLogs("https://rpc.example/empty", { fromBlock: hex(0), toBlock: hex(399), address: "0xabc", topics: [] });
    expect(logs.length).toBeGreaterThan(0);
    // every block is covered exactly once by the successful windows
    // (a later sparse range must still go out wide: the dense span is not remembered)
    calls.length = 0;
    await getLogs("https://rpc.example/empty", { fromBlock: hex(1000), toBlock: hex(1399), address: "0xabc", topics: [] });
    expect(calls).toEqual([[1000, 1399]]);
  });

  it("does not swallow unrelated errors", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "execution reverted" } }));
    await expect(getLogs("https://rpc.example/c", { fromBlock: hex(0), toBlock: hex(99), address: "0xabc", topics: [] })).rejects.toThrow(/execution reverted/);
  });
});

describe("getLogs on nodes without archive history", () => {
  it("fails fast on a 403 'Archive requests' response instead of retrying with backoff", async () => {
    // publicnode answers old-block queries with a 403 that no retry can fix.
    // Retrying it five times with 2s..32s backoff cost ~60s per call, which made
    // the v3 scan (starts weeks back, at the v3 deployment block) unusable.
    globalThis.fetch = vi.fn(async () =>
      jsonResponse(
        { jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Archive requests require a personal token." } },
        403,
      ),
    );
    const started = Date.now();
    await expect(
      getLogs("https://rpc.example/archive", { fromBlock: hex(1), toBlock: hex(10), address: "0xabc", topics: [] }),
    ).rejects.toThrow(/Archive requests/);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it("still retries an ordinary 403/429 (quota) response", async () => {
    let n = 0;
    globalThis.fetch = vi.fn(async () => {
      n += 1;
      if (n === 1) return new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: [] });
    });
    await expect(
      getLogs("https://rpc.example/quota", { fromBlock: hex(1), toBlock: hex(10), address: "0xabc", topics: [] }),
    ).resolves.toEqual([]);
    expect(n).toBe(2);
  });
});

describe("getUsableRpcUrls public fallback", () => {
  const quotaError = { jsonrpc: "2.0", id: 1, error: { code: 429, message: "Monthly capacity limit exceeded." } };

  it("falls back to keyless public endpoints when every configured key is over quota", async () => {
    process.env.ETH_RPC_0 = "https://eth-mainnet.g.alchemy.com/v2/deadkey";
    globalThis.fetch = vi.fn(async (url) =>
      String(url).includes("alchemy") ? jsonResponse(quotaError, 429) : jsonResponse({ jsonrpc: "2.0", id: 1, result: "0x1" }),
    );
    const urls = await getUsableRpcUrls("ethereum", { logger: { log() {}, warn() {} } });
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((u) => !u.includes("alchemy"))).toBe(true);
    expect(urls).toEqual(getPublicFallbackUrls("ethereum"));
  });

  it("keeps using configured keys (no public fallback) while at least one works", async () => {
    process.env.ETH_RPC_0 = "https://eth-mainnet.g.alchemy.com/v2/goodkey";
    globalThis.fetch = vi.fn(async () => jsonResponse({ jsonrpc: "2.0", id: 1, result: "0x1" }));
    const urls = await getUsableRpcUrls("ethereum", { logger: { log() {}, warn() {} } });
    expect(urls).toEqual(["https://eth-mainnet.g.alchemy.com/v2/goodkey"]);
  });

  describe("logRange probe", () => {
    afterEach(() => {
      delete process.env.ETH_RPC_3;
    });
    const freeTierError = {
      jsonrpc: "2.0",
      id: 1,
      error: { code: -32600, message: "Under the Free tier plan, you can make eth_getLogs requests with up to a 10 block range." },
    };
    // A free key answers eth_blockNumber but rejects a wide eth_getLogs; a paid key answers both.
    const mockKeys = () => {
      globalThis.fetch = vi.fn(async (url, init) => {
        const { method } = JSON.parse(init.body);
        if (method === "eth_blockNumber") return jsonResponse({ jsonrpc: "2.0", id: 1, result: "0x10000" });
        return String(url).includes("freekey") ? jsonResponse(freeTierError, 400) : jsonResponse({ jsonrpc: "2.0", id: 1, result: [] });
      });
    };

    it("drops free-tier keys from the pool for log scans, keeps the paid ones", async () => {
      process.env.ETH_RPC_0 = "https://eth-mainnet.g.alchemy.com/v2/freekey";
      process.env.ETH_RPC_3 = "https://eth-mainnet.g.alchemy.com/v2/paidkey";
      mockKeys();
      const urls = await getUsableRpcUrls("ethereum", { logger: { log() {}, warn() {} }, logRange: true });
      expect(urls).toEqual(["https://eth-mainnet.g.alchemy.com/v2/paidkey"]);
    });

    it("does not probe logs (and keeps every key) when logRange is off", async () => {
      process.env.ETH_RPC_0 = "https://eth-mainnet.g.alchemy.com/v2/freekey";
      process.env.ETH_RPC_3 = "https://eth-mainnet.g.alchemy.com/v2/paidkey";
      mockKeys();
      const urls = await getUsableRpcUrls("ethereum", { logger: { log() {}, warn() {} } });
      expect(urls).toHaveLength(2);
      expect(globalThis.fetch.mock.calls.every(([, init]) => JSON.parse(init.body).method === "eth_blockNumber")).toBe(true);
    });

    it("falls back to public endpoints when every key is free-tier", async () => {
      process.env.ETH_RPC_0 = "https://eth-mainnet.g.alchemy.com/v2/freekey";
      globalThis.fetch = vi.fn(async (url, init) => {
        const { method } = JSON.parse(init.body);
        if (method === "eth_blockNumber") return jsonResponse({ jsonrpc: "2.0", id: 1, result: "0x10000" });
        return jsonResponse(freeTierError, 400);
      });
      const urls = await getUsableRpcUrls("ethereum", { logger: { log() {}, warn() {} }, logRange: true });
      expect(urls).toEqual(getPublicFallbackUrls("ethereum"));
    });

    // Keys answer eth_blockNumber but cap eth_getLogs; the rest of the public fleet is unreachable.
    const mockFreeKeyWithPublicDown = () => {
      globalThis.fetch = vi.fn(async (url, init) => {
        if (!String(url).includes("alchemy")) return jsonResponse({}, 503);
        const { method } = JSON.parse(init.body);
        if (method === "eth_blockNumber") return jsonResponse({ jsonrpc: "2.0", id: 1, result: "0x10000" });
        return jsonResponse(freeTierError, 400);
      });
    };

    it("returns free-tier keys (not a throw) when every key is free-tier and public endpoints are down, and caches them", async () => {
      process.env.ETH_RPC_0 = "https://eth-mainnet.g.alchemy.com/v2/freekey";
      mockFreeKeyWithPublicDown();
      const logger = { log() {}, warn: vi.fn() };
      const urls = await getUsableRpcUrls("ethereum", { logger, logRange: true });
      expect(urls).toEqual(["https://eth-mainnet.g.alchemy.com/v2/freekey"]);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("only free-tier keys available"));

      const callsAfterFirst = globalThis.fetch.mock.calls.length;
      await expect(getUsableRpcUrls("ethereum", { logger, logRange: true })).resolves.toEqual(urls);
      expect(globalThis.fetch.mock.calls.length).toBe(callsAfterFirst);
    });

    it("prefers public endpoints over free-tier keys when a public endpoint answers", async () => {
      process.env.ETH_RPC_0 = "https://eth-mainnet.g.alchemy.com/v2/freekey";
      const logger = { log() {}, warn: vi.fn() };
      globalThis.fetch = vi.fn(async (url, init) => {
        if (!String(url).includes("alchemy")) return jsonResponse({ jsonrpc: "2.0", id: 1, result: "0x1" });
        const { method } = JSON.parse(init.body);
        if (method === "eth_blockNumber") return jsonResponse({ jsonrpc: "2.0", id: 1, result: "0x10000" });
        return jsonResponse(freeTierError, 400);
      });
      const urls = await getUsableRpcUrls("ethereum", { logger, logRange: true });
      expect(urls).toEqual(getPublicFallbackUrls("ethereum"));
      expect(logger.warn).not.toHaveBeenCalledWith(expect.stringContaining("only free-tier keys available"));
    });

    it("keeps only the healthy key when the pool mixes one free-tier and one paid key, even with public endpoints down", async () => {
      process.env.ETH_RPC_0 = "https://eth-mainnet.g.alchemy.com/v2/freekey";
      process.env.ETH_RPC_3 = "https://eth-mainnet.g.alchemy.com/v2/paidkey";
      mockKeys();
      const logger = { log() {}, warn: vi.fn() };
      const urls = await getUsableRpcUrls("ethereum", { logger, logRange: true });
      expect(urls).toEqual(["https://eth-mainnet.g.alchemy.com/v2/paidkey"]);
      expect(logger.warn).not.toHaveBeenCalledWith(expect.stringContaining("only free-tier keys available"));
    });

    it("still throws when every key is plainly dead (not free-tier) and public endpoints are down", async () => {
      process.env.ETH_RPC_0 = "https://eth-mainnet.g.alchemy.com/v2/deadkey";
      globalThis.fetch = vi.fn(async (url) =>
        String(url).includes("alchemy") ? jsonResponse(quotaError, 429) : jsonResponse({}, 503),
      );
      await expect(
        getUsableRpcUrls("ethereum", { logger: { log() {}, warn() {} }, logRange: true }),
      ).rejects.toThrow(/No usable RPC URLs/);
    });
  });

  it("can be disabled with PUBLIC_RPC_FALLBACK=off", async () => {
    process.env.ETH_RPC_0 = "https://eth-mainnet.g.alchemy.com/v2/deadkey";
    process.env.PUBLIC_RPC_FALLBACK = "off";
    globalThis.fetch = vi.fn(async () => jsonResponse(quotaError, 429));
    await expect(getUsableRpcUrls("ethereum", { logger: { log() {}, warn() {} } })).rejects.toThrow(/No usable RPC URLs/);
  });
});

describe("RPC_PREFER_PUBLIC", () => {
  afterEach(() => {
    delete process.env.RPC_PREFER_PUBLIC;
  });

  it("uses public endpoints first even when a configured key works", async () => {
    process.env.ETH_RPC_0 = "https://eth-mainnet.g.alchemy.com/v2/goodkey";
    process.env.RPC_PREFER_PUBLIC = "1";
    globalThis.fetch = vi.fn(async () => jsonResponse({ jsonrpc: "2.0", id: 1, result: "0x1" }));
    const urls = await getUsableRpcUrls("ethereum", { logger: { log() {}, warn() {} } });
    expect(urls).toEqual(getPublicFallbackUrls("ethereum"));
  });

  it("falls back to configured keys when no public endpoint answers", async () => {
    process.env.ETH_RPC_0 = "https://eth-mainnet.g.alchemy.com/v2/goodkey";
    process.env.RPC_PREFER_PUBLIC = "true";
    globalThis.fetch = vi.fn(async (url) =>
      String(url).includes("alchemy") ? jsonResponse({ jsonrpc: "2.0", id: 1, result: "0x1" }) : jsonResponse({}, 503),
    );
    const urls = await getUsableRpcUrls("ethereum", { logger: { log() {}, warn() {} } });
    expect(urls).toEqual(["https://eth-mainnet.g.alchemy.com/v2/goodkey"]);
  });
});

describe("workflow cost guards", () => {
  // Private-repo Actions minutes are billed; an unbounded job (360-minute default)
  // that fails slowly is how the included minutes were exhausted in October 2026.
  for (const file of ["refresh-holders.yml", "pipeline-watchdog.yml"]) {
    it(`${file} has a timeout on every job and shares the holders-refresh concurrency group`, () => {
      const wf = yaml.parse(fs.readFileSync(path.resolve(process.cwd(), ".github/workflows", file), "utf8"));
      for (const job of Object.values(wf.jobs)) {
        // The refresh matrix job takes its cap per project from config (an expression).
        if (typeof job["timeout-minutes"] === "string") {
          expect(job["timeout-minutes"]).toBe("${{ matrix.timeout }}");
          continue;
        }
        expect(job["timeout-minutes"]).toBeGreaterThan(0);
        expect(job["timeout-minutes"]).toBeLessThanOrEqual(120);
      }
      expect(wf.concurrency.group).toBe("holders-refresh");
      expect(wf.concurrency["cancel-in-progress"]).toBe(false);
    });
  }
});

describe("a chain with no key pool (onboarded by config only)", () => {
  afterEach(() => {
    delete process.env.CRONOS_RPC_0;
    delete process.env.HD_JOB_ID;
  });

  it("uses only its keyless public endpoints and never touches Alchemy", async () => {
    const seen = [];
    globalThis.fetch = vi.fn(async (url) => {
      seen.push(String(url));
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: "0x1" });
    });
    const urls = await getUsableRpcUrls("cronos", { logger: { log() {}, warn() {} }, logRange: true });
    expect(urls).toEqual(getPublicFallbackUrls("cronos"));
    expect(urls).toEqual(["https://evm.cronos.org", "https://rpc.vvs.finance"]);
    expect(seen.every((u) => !/alchemy/i.test(u))).toBe(true);
  });

  it("returns no URLs for a chain with neither keys nor public endpoints", async () => {
    globalThis.fetch = vi.fn();
    await expect(getUsableRpcUrls("nowhere", { logger: { log() {}, warn() {} } })).resolves.toEqual([]);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("keeps its configured keys ahead of the public list once a key exists", async () => {
    process.env.CRONOS_RPC_0 = "https://cronos.example.invalid/key";
    globalThis.fetch = vi.fn(async () => jsonResponse({ jsonrpc: "2.0", id: 1, result: "0x1" }));
    await expect(getUsableRpcUrls("cronos", { logger: { log() {}, warn() {} } })).resolves.toEqual(["https://cronos.example.invalid/key"]);
  });
});

describe("keyless public pool is for public-only chains", () => {
  const KEYS = ["ETH", "MATIC", "BASE", "CRONOS"].map((p) => `${p}_RPC_0`);
  it("ethereum, polygon and base without keys still get no pool; cronos gets its public endpoint", async () => {
    for (const k of KEYS) delete process.env[k];
    globalThis.fetch = vi.fn(async () => jsonResponse({ jsonrpc: "2.0", id: 1, result: "0x1" }));
    const quiet = { logger: { log() {}, warn() {} } };
    for (const chain of ["ethereum", "polygon", "base"]) {
      await expect(getUsableRpcUrls(chain, quiet)).resolves.toEqual([]);
    }
    expect(globalThis.fetch).not.toHaveBeenCalled();
    await expect(getUsableRpcUrls("cronos", quiet)).resolves.toEqual(["https://evm.cronos.org", "https://rpc.vvs.finance"]);
  });
});
