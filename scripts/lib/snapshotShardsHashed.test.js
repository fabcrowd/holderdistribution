import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { compareAddress } from "./holderOrder.js";
import { SNAPSHOT_FAIL_BYTES, hydrateChainHolders } from "./snapshotFormat.js";
import { readSnapshot, readSnapshotSync, writeSnapshotFiles } from "./snapshotIo.js";
import { SHARD_ID_WIDTH, buildShards, shardDirFor } from "./snapshotShards.js";
import {
  ROWS_PER_SHARD,
  SNAPSHOT_LAYOUT_SHARDED_V2,
  assembleSnapshotV2,
  bucketCountFor,
  bucketOf,
  buildShardsV2,
  shardV2Problem,
} from "./snapshotShardsHashed.js";
import { readSnapshotAtRev } from "./stateStore.js";

const ENV = "HD_SNAPSHOT_SHARD_BYTES";
const BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const MIB = 1024 * 1024;

const prng = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
};

const bech32Address = (rand) => {
  let tail = "";
  for (let i = 0; i < 38; i += 1) tail += BECH32[Math.floor(rand() * 32)];
  return `kava1${tail}`;
};

/** Canonical single-chain snapshot: many ties (small integer balances) so the tie-break matters. */
const bech32Fixture = (count, seed = 1) => {
  const rand = prng(seed);
  const seen = new Set();
  const wallets = [];
  while (wallets.length < count) {
    const address = bech32Address(rand);
    if (seen.has(address)) continue;
    seen.add(address);
    const r = rand();
    const balance = r < 0.5 ? Math.floor(rand() * 20) + 1 : r < 0.9 ? Math.round(rand() * 1e6) / 100 : rand() * 1e9;
    wallets.push({ address, kava_balance: balance, total_telcoin_balance: balance });
  }
  wallets.sort((a, b) => b.total_telcoin_balance - a.total_telcoin_balance || compareAddress(a.address, b.address));
  const holders = wallets.filter((_, i) => i % 50 !== 0).map((w) => ({ address: w.address, balance: w.kava_balance }));
  return {
    generatedAt: "2026-12-14T00:00:00.000Z",
    chains: { kava: { key: "kava", name: "Kava", metrics: { holderCount: holders.length, totalBalance: 0 }, holders } },
    wallets,
    chainOrder: ["kava"],
    asOf: { date: "2026-12-13" },
  };
};

/** Same snapshot shell with different wallets; holders mirror the wallets so the counts agree. */
const withWallets = (fx, wallets) => {
  const holders = wallets.map((w) => ({ address: w.address, balance: w.kava_balance }));
  return { ...fx, wallets, chains: { kava: { ...fx.chains.kava, metrics: { holderCount: holders.length, totalBalance: 0 }, holders } } };
};

const loaderOf = (built) => {
  const map = new Map(built.shards.map((s) => [s.file, s.data]));
  return (file) => {
    if (!map.has(file)) throw new Error(`no such shard ${file}`);
    return map.get(file);
  };
};

const sameSnapshot = (readBack, original) => {
  expect(readBack.wallets).toStrictEqual(original.wallets);
  expect(hydrateChainHolders(readBack).chains.kava.holders).toStrictEqual(original.chains.kava.holders);
};

const quiet = () => ({ warn: () => {}, log: () => {} });

describe("bucketCountFor / bucketOf", () => {
  it("is a power of two with at most ROWS_PER_SHARD rows per bucket on average", () => {
    expect(bucketCountFor(0)).toBe(1);
    expect(bucketCountFor(ROWS_PER_SHARD)).toBe(1);
    expect(bucketCountFor(ROWS_PER_SHARD + 1)).toBe(2);
    expect(bucketCountFor(2_872_470)).toBe(32);
  });

  it("puts an address in the same bucket every time, inside the range", () => {
    const address = "kava1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq";
    expect(bucketOf(address, 32)).toBe(bucketOf(address, 32));
    expect(bucketOf(address, 32)).toBeLessThan(32);
    expect(bucketOf(address, 64) % 32).toBe(bucketOf(address, 32));
  });
});

describe("sharded-v2 round trip", () => {
  it("round-trips a small bech32 fixture exactly, order and balances included", () => {
    const fx = bech32Fixture(500);
    const built = buildShardsV2(fx);
    expect(built.head.layout).toBe(SNAPSHOT_LAYOUT_SHARDED_V2);
    expect(built.head.walletShards.buckets).toBe(1);
    const back = assembleSnapshotV2(JSON.parse(built.headText), loaderOf(built));
    sameSnapshot(back, fx);
  });

  it("round-trips 250k rows over several buckets and keeps each shard ascending by address", { timeout: 60_000 }, () => {
    const fx = bech32Fixture(250_000, 7);
    const built = buildShardsV2(fx);
    expect(built.head.walletShards.buckets).toBe(4);
    expect(built.shards.length).toBe(4);
    for (const shard of built.shards) {
      const lines = shard.data.toString("utf8").split("\n").slice(1, -1);
      const addresses = lines.map((l) => l.split("\t")[0]);
      expect(addresses).toStrictEqual([...addresses].sort(compareAddress));
    }
    sameSnapshot(assembleSnapshotV2(JSON.parse(built.headText), loaderOf(built)), fx);
  });

  it("round-trips 50k 0x hex rows with heavy balance ties", () => {
    const rand = prng(3);
    const wallets = Array.from({ length: 50_000 }, () => {
      const hex = Array.from({ length: 40 }, () => "0123456789abcdef"[Math.floor(rand() * 16)]).join("");
      const balance = Math.floor(rand() * 30) + 1;
      return { address: `0x${hex}`, kava_balance: balance, total_telcoin_balance: balance };
    });
    wallets.sort((a, b) => b.total_telcoin_balance - a.total_telcoin_balance || compareAddress(a.address, b.address));
    const fx = withWallets(bech32Fixture(10), wallets);
    const built = buildShardsV2(fx);
    sameSnapshot(assembleSnapshotV2(JSON.parse(built.headText), loaderOf(built)), fx);
  });

  it("keeps a wallet in the same shard when its balance changes", { timeout: 60_000 }, () => {
    const fx = bech32Fixture(250_000, 11);
    const before = buildShardsV2(fx);
    const next = structuredClone(fx);
    next.wallets[0].kava_balance = next.wallets[0].total_telcoin_balance = 5e10;
    const after = buildShardsV2(next);
    const changed = after.shards.filter((s, i) => s.sha256 !== before.shards[i].sha256);
    expect(changed.length).toBe(1);
    expect(changed[0].file).toBe(`wallets-${String(bucketOf(next.wallets[0].address, 4)).padStart(3, "0")}.tsv`);
  });

  it("is byte stable for the same snapshot", () => {
    const fx = bech32Fixture(2000);
    expect(buildShardsV2(fx).headText).toBe(buildShardsV2(structuredClone(fx)).headText);
  });
});

describe("shardV2Problem", () => {
  it("accepts the bech32 fixture and refuses what the slim shape cannot hold", () => {
    expect(shardV2Problem(bech32Fixture(50))).toBeNull();
    const extra = bech32Fixture(50);
    extra.wallets[0].extra = 1;
    expect(shardV2Problem(extra)).toMatch(/exactly the keys/);
    const unordered = bech32Fixture(50);
    [unordered.wallets[0], unordered.wallets[1]] = [unordered.wallets[1], unordered.wallets[0]];
    expect(shardV2Problem(unordered)).toMatch(/canonical order|differs/);
    const dup = bech32Fixture(50);
    dup.wallets[1] = { ...dup.wallets[0] };
    expect(shardV2Problem(dup)).toMatch(/duplicate|canonical/);
    const spaced = bech32Fixture(50);
    spaced.wallets[0].address = "kava1 x";
    expect(shardV2Problem(spaced)).toMatch(/whitespace/);
    const nan = bech32Fixture(50);
    nan.wallets[0].kava_balance = nan.wallets[0].total_telcoin_balance = Number.NaN;
    expect(shardV2Problem(nan)).toMatch(/finite/);
  });

  it("refuses a Hedera set that is only numerically ordered (that is sharded-v1's job)", () => {
    const wallets = [2, 10].map((n) => ({ address: `0.0.${n}`, kava_balance: 1, total_telcoin_balance: 1 }));
    expect(shardV2Problem({ ...bech32Fixture(2), wallets })).toMatch(/canonical order/);
  });
});

describe("assembleSnapshotV2 corruption", () => {
  const built = buildShardsV2(bech32Fixture(3000));
  const head = () => JSON.parse(built.headText);

  it("rejects a flipped byte", () => {
    const load = loaderOf(built);
    const bad = Buffer.from(load("wallets-000.tsv"));
    bad[bad.length - 3] ^= 1;
    expect(() => assembleSnapshotV2(head(), (f) => (f === "wallets-000.tsv" ? bad : load(f)))).toThrow(/sha256/);
  });

  it("rejects a missing shard and an escaping file name", () => {
    expect(() => assembleSnapshotV2(head(), () => { throw new Error("gone"); })).toThrow(/gone/);
    const h = head();
    h.walletShards.files[0].file = "../x.tsv";
    expect(() => assembleSnapshotV2(h, loaderOf(built))).toThrow(/file name/);
  });

  it("rejects a manifest total and a bucket count that do not match", () => {
    const h = head();
    h.walletShards.rows += 1;
    expect(() => assembleSnapshotV2(h, loaderOf(built))).toThrow(/manifest says/);
    const g = head();
    g.walletShards.buckets = 2;
    expect(() => assembleSnapshotV2(g, loaderOf(built))).toThrow(/header is not/);
  });
});

describe("sharded-v1 bytes are unchanged", () => {
  it("writes the same head and shard bytes for a fixed Hedera fixture as before this change", () => {
    const wallets = [];
    for (let i = 0; i < 3000; i += 1) {
      const balance = i % 7 === 0 ? 1e-8 : i % 11 === 0 ? 1234567890.12345678 : (i % 13) + 0.5;
      const id = [0, 1, 3, 7][i % 4] * SHARD_ID_WIDTH + 10 + Math.floor(i / 4);
      wallets.push({ address: `0.0.${id}`, hedera_balance: balance, total_telcoin_balance: balance });
    }
    wallets.sort((a, b) => b.total_telcoin_balance - a.total_telcoin_balance || Number(a.address.slice(4)) - Number(b.address.slice(4)));
    const holders = wallets.map((w) => ({ address: w.address, balance: w.hedera_balance }));
    const snapshot = { chains: { hedera: { key: "hedera", holders } }, wallets, chainOrder: ["hedera"] };
    const built = buildShards(snapshot);
    const digest = createHash("sha256");
    digest.update(built.headText);
    for (const shard of built.shards) digest.update(shard.data);
    expect(digest.digest("hex")).toBe("e219f5a35e8cc7c089b54c4e180f4d512da67c51ae6ea4fdb6d9d50b0da70564");
  });
});

describe("snapshotIo with sharded-v2", () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "shards-v2-"));
    process.env[ENV] = "1";
  });
  afterEach(() => {
    delete process.env[ENV];
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes sharded-v2 for a bech32 snapshot, reads it back sync and async, and returns to one file when small", async () => {
    const file = join(dir, "tel-holders.json");
    const fx = bech32Fixture(2000);
    const result = await writeSnapshotFiles(file, fx, { log: quiet() });
    expect(result.layout).toBe(SNAPSHOT_LAYOUT_SHARDED_V2);
    expect(JSON.parse(readFileSync(file, "utf8")).layout).toBe(SNAPSHOT_LAYOUT_SHARDED_V2);
    expect(readdirSync(shardDirFor(file))).toStrictEqual(["wallets-000.tsv"]);
    sameSnapshot(readSnapshotSync(file), fx);
    sameSnapshot(await readSnapshot(file), fx);
    delete process.env[ENV];
    await writeSnapshotFiles(file, bech32Fixture(20), { log: quiet() });
    expect(existsSync(shardDirFor(file))).toBe(false);
  });

  it("falls back to a warned single file when the rows do not fit either shape", async () => {
    const file = join(dir, "x.json");
    const fx = bech32Fixture(50);
    fx.wallets[0].extra = 1;
    const lines = [];
    await writeSnapshotFiles(file, fx, { log: { warn: (m) => lines.push(m), log: () => {} } });
    expect(existsSync(shardDirFor(file))).toBe(false);
    expect(lines.some((l) => /cannot be/.test(l))).toBe(true);
  });

  it("reads v1 and v2 past revisions from git", async () => {
    const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
    const commit = (msg) => {
      git("add", "-A");
      git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "commit", "-q", "-m", msg);
    };
    git("init", "-q");
    const rel = "data/tel-holders.json";
    const file = join(dir, rel);
    const v2 = bech32Fixture(1500, 5);
    await writeSnapshotFiles(file, v2, { log: quiet() });
    commit("v2");
    const wallets = [5, 9, 1_000_001].map((n) => ({ address: `0.0.${n}`, kava_balance: 2, total_telcoin_balance: 2 }));
    const hedera = withWallets(bech32Fixture(10), wallets);
    await writeSnapshotFiles(file, hedera, { log: quiet() });
    commit("v1");
    expect(JSON.parse(readFileSync(file, "utf8")).layout).toBe("sharded-v1");
    sameSnapshot(readSnapshotAtRev("HEAD~1", rel, { cwd: dir }), v2);
    sameSnapshot(readSnapshotAtRev("HEAD", rel, { cwd: dir }), hedera);
  });
});

describe.skipIf(!process.env.HD_SHARD_PERF)("2.9M-row bech32 snapshot", () => {
  it("shards under 10 MiB each and reports time and heap", { timeout: 600_000 }, () => {
    const rows = 2_900_000;
    const t0 = Date.now();
    const fx = bech32Fixture(rows, 42);
    const tGen = Date.now();
    let peak = 0;
    const sample = () => {
      peak = Math.max(peak, process.memoryUsage().heapUsed);
    };
    sample();
    const built = buildShardsV2(fx);
    sample();
    const tWrite = Date.now();
    const loader = loaderOf(built);
    const back = assembleSnapshotV2(JSON.parse(built.headText), loader);
    sample();
    const tRead = Date.now();
    expect(back.wallets.length).toBe(rows);
    expect(back.wallets).toStrictEqual(fx.wallets);
    const largest = Math.max(...built.shards.map((s) => s.bytes));
    console.log(
      `v2 perf rows=${rows} buckets=${built.head.walletShards.buckets} largestShard=${(largest / MIB).toFixed(2)}MiB ` +
        `gen=${tGen - t0}ms build=${tWrite - tGen}ms assemble=${tRead - tWrite}ms peakHeapSampled=${(peak / MIB).toFixed(0)}MiB`,
    );
    expect(largest).toBeLessThan(10 * MIB);
    expect(largest).toBeLessThan(SNAPSHOT_FAIL_BYTES);
  });
});
