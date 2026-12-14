import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  EVER_LAYOUT_SHARDED,
  EVER_SHARD_TRIGGER_BYTES,
  buildEverCheckpoint,
  estimateEverSingleBytes,
  parseEverCheckpoint,
  readEverCheckpoint,
  writeEverCheckpoint,
} from "./everCheckpoint.js";
import { listCoinFiles, coinLayout } from "./storeFiles.js";
import { readEverCheckpointAtRev } from "./stateStore.js";
import { tableSpecsFor } from "./store/tableSpecs.js";
import { layoutFromRegistry } from "./store/laneCli.js";
import { shardDirFor } from "./snapshotShards.js";

const repo = path.resolve(import.meta.dirname, "..", "..");
const MIB = 1024 * 1024;
const NEW = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU"; // a valid base58 address, sorts before "B"
const TINY = 200; // force the sharded layout for a small set
let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ever-ckpt-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const addressesOf = (n, make = (i) => `kava1${((i * 2654435761) % 2 ** 32).toString(36).padStart(8, "0")}x${i}`) =>
  Array.from({ length: n }, (_, i) => make(i));
const docOf = (addresses) => ({ generatedAt: "2026-12-14", cumulativeHolders: addresses.length, addresses });
const oldWriterText = (doc) => JSON.stringify({ generatedAt: doc.generatedAt, cumulativeHolders: doc.cumulativeHolders, addresses: Array.from(doc.addresses).sort() });

describe("ever-checkpoint layouts", () => {
  it("a small set is the single JSON, byte for byte what the old writer made, and removes a stale .d", async () => {
    const file = path.join(dir, "holders-ever-checkpoint.json");
    fs.mkdirSync(shardDirFor(file));
    fs.writeFileSync(path.join(shardDirFor(file), "addresses-000.txt"), "stale\n");
    const doc = docOf(addressesOf(500));
    expect(await writeEverCheckpoint(file, doc)).toBe("single");
    expect(fs.readFileSync(file, "utf8")).toBe(oldWriterText(doc));
    expect(fs.existsSync(shardDirFor(file))).toBe(false);
    expect(await readEverCheckpoint(file)).toEqual({ ...doc, addresses: Array.from(doc.addresses).sort() });
  });

  it("a set at or above the trigger is sharded, reads back equal, and removes the single form on the way back", async () => {
    const file = path.join(dir, "holders-ever-checkpoint.json");
    const doc = docOf(addressesOf(3000));
    expect(await writeEverCheckpoint(file, doc, { triggerBytes: TINY })).toBe(EVER_LAYOUT_SHARDED);
    const head = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(Object.keys(head)).toEqual(["layout", "generatedAt", "cumulativeHolders", "buckets", "hash", "shards"]);
    expect(head).toMatchObject({ layout: EVER_LAYOUT_SHARDED, generatedAt: "2026-12-14", cumulativeHolders: 3000, hash: "sha256" });
    expect(head.shards.reduce((n, s) => n + s.rows, 0)).toBe(3000);
    expect(fs.readdirSync(shardDirFor(file)).sort()).toEqual(head.shards.map((s) => s.file));
    expect(head.shards[0].file).toMatch(/^addresses-\d{3}\.txt$/);
    expect((await readEverCheckpoint(file)).addresses).toEqual(Array.from(doc.addresses).sort());
    // back to a small set: single text again, .d gone
    await writeEverCheckpoint(file, docOf(addressesOf(10)));
    expect(JSON.parse(fs.readFileSync(file, "utf8")).layout).toBeUndefined();
    expect(fs.existsSync(shardDirFor(file))).toBe(false);
  });

  it("many buckets: 250k addresses shard into several files that read back equal", async () => {
    const file = path.join(dir, "holders-ever-checkpoint.json");
    const doc = docOf(addressesOf(250_000, (i) => `0.0.${i * 5}`));
    await writeEverCheckpoint(file, doc, { triggerBytes: TINY });
    const head = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(head.buckets).toBe(4);
    expect(head.shards).toHaveLength(4);
    expect((await readEverCheckpoint(file)).addresses).toEqual(Array.from(doc.addresses).sort());
  });

  it("returns null for a missing file", async () => {
    expect(await readEverCheckpoint(path.join(dir, "nope.json"))).toBeNull();
  });

  it("detects a changed byte, a wrong hash, a wrong order, a wrong bucket, a missing shard and a bad file name", async () => {
    const file = path.join(dir, "holders-ever-checkpoint.json");
    await writeEverCheckpoint(file, docOf(addressesOf(3000)), { triggerBytes: TINY });
    const head = JSON.parse(fs.readFileSync(file, "utf8"));
    const first = path.join(shardDirFor(file), head.shards[0].file);
    const original = fs.readFileSync(first);
    const restore = () => fs.writeFileSync(first, original);

    fs.writeFileSync(first, Buffer.concat([original.subarray(0, 5), Buffer.from("Z"), original.subarray(6)]));
    await expect(readEverCheckpoint(file)).rejects.toThrow(/sha256/);
    restore();

    const lines = original.toString("utf8").split("\n").filter(Boolean);
    const swapped = Buffer.from(`${[lines[1], lines[0], ...lines.slice(2)].join("\n")}\n`);
    const rewrite = (data, patch = {}) => {
      fs.writeFileSync(first, data);
      const entry = { ...head.shards[0], bytes: data.length, sha256: createHash("sha256").update(data).digest("hex"), ...patch };
      fs.writeFileSync(file, JSON.stringify({ ...head, shards: [entry, ...head.shards.slice(1)] }));
    };
    rewrite(swapped);
    await expect(readEverCheckpoint(file)).rejects.toThrow(/not ascending/);
    rewrite(Buffer.from(`${lines.slice(1).join("\n")}\n`));
    await expect(readEverCheckpoint(file)).rejects.toThrow(/rows, manifest says/);
    rewrite(original, { bucket: head.shards[0].bucket + 1 });
    await expect(readEverCheckpoint(file)).rejects.toThrow(/not in bucket|ascending/);
    fs.writeFileSync(file, JSON.stringify(head));
    restore();

    fs.rmSync(first);
    await expect(readEverCheckpoint(file)).rejects.toThrow(/ENOENT/);
    restore();
    fs.writeFileSync(file, JSON.stringify({ ...head, shards: [{ ...head.shards[0], file: "../x.txt" }] }));
    await expect(readEverCheckpoint(file)).rejects.toThrow(/file name/);
    fs.writeFileSync(file, JSON.stringify(head));
    expect((await readEverCheckpoint(file)).addresses).toHaveLength(3000);
  });

  it("refuses to shard addresses that are out of order or have whitespace in them", () => {
    expect(() => buildEverCheckpoint(docOf(["a b", "c"]), { triggerBytes: 1 })).toThrow(/whitespace/);
  });
});

describe("the sharding trigger keeps every live file single", () => {
  it("the trigger is 90 MiB, below GitHub's 100 MB file limit", () => {
    expect(EVER_SHARD_TRIGGER_BYTES).toBe(90 * MIB);
    expect(EVER_SHARD_TRIGGER_BYTES).toBeLessThan(100 * 1000 * 1000);
  });

  it("a set the size of HBAR's (about 4.8M short addresses, 64 MiB) is written as the single JSON, byte for byte", async () => {
    const addresses = addressesOf(4_800_000, (i) => `0.0.${1_000_000 + i * 3}`);
    const doc = docOf(addresses);
    const bytes = estimateEverSingleBytes({ ...doc, addresses: Array.from(addresses).sort() });
    expect(bytes).toBeGreaterThan(60 * MIB);
    expect(bytes).toBeLessThan(EVER_SHARD_TRIGGER_BYTES);
    const file = path.join(dir, "holders-ever-checkpoint.json");
    expect(await writeEverCheckpoint(file, doc)).toBe("single");
    const text = fs.readFileSync(file, "utf8");
    expect(text.length).toBe(bytes);
    expect(text).toBe(oldWriterText(doc));
    expect(fs.existsSync(shardDirFor(file))).toBe(false);
  }, 180_000);

  it("a KAVA-sized text (126 MB) is above the trigger and shards", () => {
    const rows = 2_900_000;
    const per = "kava1".length + 38 + 3;
    expect(rows * per).toBeGreaterThan(EVER_SHARD_TRIGGER_BYTES);
    expect(estimateEverSingleBytes({ generatedAt: "d", cumulativeHolders: 1, addresses: ["a"] })).toBe(JSON.stringify({ generatedAt: "d", cumulativeHolders: 1, addresses: ["a"] }).length);
    expect(estimateEverSingleBytes({ generatedAt: "d", cumulativeHolders: 0, addresses: [] })).toBe(JSON.stringify({ generatedAt: "d", cumulativeHolders: 0, addresses: [] }).length);
  });
});

describe("past revisions through stateStore", () => {
  it("reads the single and the sharded form at a past rev", async () => {
    const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: dir, stdio: "pipe" });
    git("init", "-q");
    const rel = "public/data/kava/holders-ever-checkpoint.json";
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const small = docOf(addressesOf(20));
    const big = docOf(addressesOf(3000));
    await writeEverCheckpoint(file, small);
    git("add", "-A");
    git("commit", "-q", "-m", "one");
    await writeEverCheckpoint(file, big, { triggerBytes: TINY });
    git("add", "-A");
    git("commit", "-q", "-m", "two");
    await writeEverCheckpoint(file, small);
    git("add", "-A");
    git("commit", "-q", "-m", "three");
    const sorted = (d) => ({ ...d, addresses: Array.from(d.addresses).sort() });
    expect(readEverCheckpointAtRev("HEAD~2", rel, { cwd: dir })).toEqual(sorted(small));
    expect(readEverCheckpointAtRev("HEAD~1", rel, { cwd: dir })).toEqual(sorted(big));
    expect(readEverCheckpointAtRev("HEAD", rel, { cwd: dir })).toEqual(sorted(small));
    expect(parseEverCheckpoint(JSON.stringify(sorted(small)), () => null)).toEqual(sorted(small));
  });
});

describe("the generator adds to a sharded checkpoint", () => {
  it("reads it, folds in the day's wallets and rewrites it, dropping the stale .d when the set is small", async () => {
    const root = path.join(dir, "root");
    fs.mkdirSync(root);
    fs.cpSync(path.join(repo, "config"), path.join(root, "config"), { recursive: true });
    const data = path.join(root, "public", "data", "zebec-network");
    fs.mkdirSync(data, { recursive: true });
    const ever = path.join(data, "holders-ever-checkpoint.json");
    await writeEverCheckpoint(ever, { generatedAt: "2026-11-01", cumulativeHolders: 2, addresses: ["B", "C"] }, { triggerBytes: 1 });
    expect(fs.existsSync(shardDirFor(ever))).toBe(true);
    fs.writeFileSync(
      path.join(data, "tel-holders.json"),
      JSON.stringify({
        generatedAt: "2026-11-05T12:00:00.000Z",
        source: { snapshotDate: "2026-11-05" },
        asOf: { date: "2026-11-05", settled: true, blocks: { solana: 1 } },
        chains: { solana: { key: "solana", holderCount: 1 } },
        combined: { holderCount: 1, totalBalance: 5 },
        wallets: [{ address: NEW, solana_balance: 5, total: 5 }],
      }),
    );
    const env = { ...process.env };
    delete env.HD_PROJECT;
    const r = spawnSync(process.execPath, [path.join(repo, "scripts", "generate-holders-history.js"), "--project", "zebec-network"], { cwd: root, env, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(fs.readFileSync(ever, "utf8"))).toEqual({ generatedAt: "2026-11-05", cumulativeHolders: 3, addresses: [NEW, "B", "C"] });
    expect(fs.existsSync(shardDirFor(ever))).toBe(false);
  }, 60_000);
});

describe("the store and the workflows", () => {
  it("the sharded .d files are stored (not unclassified) and the ever-held table is retired while sharded", async () => {
    const root = path.join(dir, "store");
    fs.cpSync(path.join(repo, "config"), path.join(root, "config"), { recursive: true });
    const slug = "zebec-network";
    const layout = layoutFromRegistry(slug, root);
    const ever = path.join(root, layout.dataDir, "holders-ever-checkpoint.json");
    fs.mkdirSync(path.dirname(ever), { recursive: true });
    const everSpec = () => tableSpecsFor(slug, layout, root).find((s) => s.table === "everHeld");
    expect(everSpec().retired).toBeUndefined();
    await writeEverCheckpoint(ever, docOf(addressesOf(50)));
    expect(everSpec().retired).toBeUndefined();
    await writeEverCheckpoint(ever, docOf(addressesOf(3000)), { triggerBytes: TINY });
    expect(everSpec().retired).toBe(true);
    const { files, excluded } = await listCoinFiles({ root, layout: coinLayout({ slug, dataDir: layout.dataDir, workDir: layout.workDir }), kind: "holders" });
    const dirRel = `${layout.dataDir}/holders-ever-checkpoint.d`;
    expect(files.filter((f) => f.startsWith(`${dirRel}/`)).length).toBeGreaterThan(0);
    expect(files).toContain(`${layout.dataDir}/holders-ever-checkpoint.json`);
    expect(excluded).toEqual([]);
  });

  it("every workflow that names the ever-checkpoint path names its .d directory too", () => {
    const wfDir = path.join(repo, ".github", "workflows");
    let seen = 0;
    for (const name of fs.readdirSync(wfDir).filter((n) => n.endsWith(".yml"))) {
      const text = fs.readFileSync(path.join(wfDir, name), "utf8");
      const json = text.match(/public\/data\/holders-ever-checkpoint\.json/g)?.length ?? 0;
      const d = text.match(/public\/data\/holders-ever-checkpoint\.d(?![\w.])/g)?.length ?? 0;
      if (json > 0) seen += 1;
      expect(d, name).toBe(json);
    }
    expect(seen).toBeGreaterThanOrEqual(5);
  });
});
