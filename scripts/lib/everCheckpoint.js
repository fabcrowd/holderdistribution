/**
 * The ever-held list `holders-ever-checkpoint.json`: the one module that reads and writes it.
 *
 * Small sets stay one JSON, byte for byte what the writers always produced:
 *   {"generatedAt":"<day>","cumulativeHolders":<n>,"addresses":["a","b",...]}   (addresses sorted, no newline)
 * A set whose single-file text would reach EVER_SHARD_TRIGGER_BYTES is written as "ever-sharded-v1": a small
 * head JSON at the same path plus `<name>.d/addresses-<NNN>.txt` (shardDirFor), one address per line in
 * ascending code-unit order, bucketed by the same hash as sharded-v2 (bucketOf, sha256 mod buckets). The head
 * lists every shard with its bytes and sha256; a read checks bytes, sha256, order, bucket and row counts.
 * Switching layouts removes the stale form, so one path never holds both.
 */

import { createHash } from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { bucketCountFor, bucketOf } from "./snapshotShardsHashed.js";
import { shardDirFor } from "./snapshotShards.js";

export const EVER_LAYOUT_SHARDED = "ever-sharded-v1";
export const EVER_HASH = "sha256";
/** GitHub refuses files of 100 MB or more; 90 MiB of text leaves room and keeps every file that is live today single. */
export const EVER_SHARD_TRIGGER_BYTES = 90 * 1024 * 1024;

const SHARD_FILE_PATTERN = /^addresses-\d{3,}\.txt$/;
const ADDRESS_PATTERN = /^\S+$/;
const HEAD_PREFIX = `{"layout":"${EVER_LAYOUT_SHARDED}"`;

const sha256Of = (buffer) => createHash("sha256").update(buffer).digest("hex");
const shardFileName = (index) => `addresses-${String(index).padStart(3, "0")}.txt`;
const fail = (what) => new Error(`ever-checkpoint: ${what}`);
const shardFail = (file, what) => fail(`shard ${file}: ${what}`);

/** True when the first bytes of a checkpoint file are a sharded head (cheap sniff, no parse). */
export const isEverShardedHeadText = (text) => text.startsWith(HEAD_PREFIX);

/** Exact byte size of the single-file text for sorted addresses without escapes (every address is \S+, no quotes or backslashes). */
export const estimateEverSingleBytes = ({ generatedAt, cumulativeHolders, addresses }) => {
  const prefix = `{"generatedAt":${JSON.stringify(generatedAt)},"cumulativeHolders":${JSON.stringify(cumulativeHolders)},"addresses":[`;
  let bytes = Buffer.byteLength(prefix) + 2;
  for (const address of addresses) bytes += Buffer.byteLength(address) + 3;
  return addresses.length === 0 ? bytes : bytes - 1;
};

const checkAddresses = (addresses) => {
  for (let i = 0; i < addresses.length; i += 1) {
    if (typeof addresses[i] !== "string" || !ADDRESS_PATTERN.test(addresses[i])) throw fail(`address ${i} is empty or has whitespace`);
    if (i > 0 && !(addresses[i - 1] < addresses[i])) throw fail(`address ${addresses[i]} does not come after ${addresses[i - 1]}`);
  }
};

/** `iterable` of addresses -> sorted array (Array.prototype.sort, as the writers always did). */
const sortedAddresses = (iterable) => Array.from(iterable).sort();

/** Pure. `{ single: text }` or `{ headText, shards: [{file,bytes,sha256,rows,data}] }`. */
export const buildEverCheckpoint = ({ generatedAt, cumulativeHolders, addresses: input }, { triggerBytes = EVER_SHARD_TRIGGER_BYTES } = {}) => {
  const addresses = sortedAddresses(input);
  const doc = { generatedAt, cumulativeHolders, addresses };
  if (estimateEverSingleBytes(doc) < triggerBytes) return { single: JSON.stringify(doc) };
  checkAddresses(addresses);
  const buckets = bucketCountFor(addresses.length);
  const groups = Array.from({ length: buckets }, () => []);
  for (const address of addresses) groups[bucketOf(address, buckets)].push(address);
  const shards = [];
  groups.forEach((rows, bucket) => {
    if (rows.length === 0) return;
    const data = Buffer.from(`${rows.join("\n")}\n`, "utf8");
    shards.push({ file: shardFileName(bucket), bucket, rows: rows.length, bytes: data.length, sha256: sha256Of(data), data });
  });
  const head = {
    layout: EVER_LAYOUT_SHARDED,
    generatedAt,
    cumulativeHolders,
    buckets,
    hash: EVER_HASH,
    shards: shards.map(({ file, bucket, rows, bytes, sha256 }) => ({ file, bucket, rows, bytes, sha256 })),
  };
  return { headText: JSON.stringify(head), shards, addresses };
};

const parseShard = (entry, buckets, text, out) => {
  if (text.length === 0 || !text.endsWith("\n")) throw shardFail(entry.file, "is empty or its last row has no line feed");
  const lines = text.slice(0, -1).split("\n");
  if (lines.length !== entry.rows) throw shardFail(entry.file, `has ${lines.length} rows, manifest says ${entry.rows}`);
  let prev = null;
  for (const address of lines) {
    if (!ADDRESS_PATTERN.test(address)) throw shardFail(entry.file, "has an empty or whitespace address");
    if (prev !== null && !(prev < address)) throw shardFail(entry.file, `address ${address} is not ascending after ${prev}`);
    if (bucketOf(address, buckets) !== entry.bucket) throw shardFail(entry.file, `address ${address} is not in bucket ${entry.bucket}/${buckets}`);
    out.push(address);
    prev = address;
  }
};

/** Head text + `loadShard(file)` (a Buffer) -> `{ generatedAt, cumulativeHolders, addresses }`; verifies everything. */
export const parseEverCheckpoint = (headText, loadShard) => {
  const doc = JSON.parse(headText);
  if (doc?.layout !== EVER_LAYOUT_SHARDED) {
    if (!Array.isArray(doc?.addresses)) throw fail("not a single-file or sharded ever-checkpoint");
    return doc;
  }
  if (!Array.isArray(doc.shards) || !Number.isInteger(doc.buckets) || doc.buckets < 1 || doc.hash !== EVER_HASH) {
    throw fail(`sharded head has no valid shards/buckets/hash (${doc.buckets}, ${doc.hash})`);
  }
  const addresses = [];
  let prevBucket = -1;
  for (const entry of doc.shards) {
    if (typeof entry.file !== "string" || !SHARD_FILE_PATTERN.test(entry.file)) throw shardFail(entry.file, "manifest file name is not addresses-<NNN>.txt");
    if (!Number.isInteger(entry.bucket) || entry.bucket <= prevBucket || entry.bucket >= doc.buckets) {
      throw shardFail(entry.file, "manifest buckets are not ascending and inside the bucket count");
    }
    prevBucket = entry.bucket;
    const data = loadShard(entry.file);
    if (data.length !== entry.bytes) throw shardFail(entry.file, `has ${data.length} bytes, manifest says ${entry.bytes}`);
    const sha = sha256Of(data);
    if (sha !== entry.sha256) throw shardFail(entry.file, `sha256 ${sha} does not match manifest ${entry.sha256}`);
    parseShard(entry, doc.buckets, data.toString("utf8"), addresses);
  }
  // Shards hold disjoint buckets, so the merged list is sorted once, as the single form is.
  addresses.sort();
  return { generatedAt: doc.generatedAt, cumulativeHolders: doc.cumulativeHolders, addresses };
};

/** The checkpoint at `file` in either form, or null when the file does not exist. */
export const readEverCheckpoint = async (file) => {
  let text;
  try {
    text = await fsp.readFile(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  if (!isEverShardedHeadText(text)) return JSON.parse(text);
  const dir = shardDirFor(file);
  const loaded = [];
  const doc = JSON.parse(text);
  for (const entry of doc.shards ?? []) {
    if (!SHARD_FILE_PATTERN.test(String(entry.file))) throw shardFail(entry.file, "manifest file name is not addresses-<NNN>.txt");
    loaded.push([entry.file, await fsp.readFile(path.join(dir, entry.file))]);
  }
  const byFile = new Map(loaded);
  return parseEverCheckpoint(text, (name) => byFile.get(name));
};

const writeShardDir = async (dir, shards) => {
  const tmp = `${dir}.new`;
  await fsp.rm(tmp, { recursive: true, force: true });
  await fsp.mkdir(tmp, { recursive: true });
  for (const shard of shards) await fsp.writeFile(path.join(tmp, shard.file), shard.data);
  await fsp.rm(dir, { recursive: true, force: true });
  await fsp.rename(tmp, dir);
};

/**
 * Writes the checkpoint in the layout its size calls for and removes the other form. `addresses` is any
 * iterable of strings; it is sorted here. A sharded write is read back and compared before it is kept.
 * Returns the layout written ("single" | EVER_LAYOUT_SHARDED).
 */
export const writeEverCheckpoint = async (file, doc, options = {}) => {
  const dir = shardDirFor(file);
  const built = buildEverCheckpoint(doc, options);
  if (built.single !== undefined) {
    await fsp.writeFile(file, built.single, "utf8");
    await fsp.rm(dir, { recursive: true, force: true });
    return "single";
  }
  const byFile = new Map(built.shards.map((s) => [s.file, s.data]));
  const back = parseEverCheckpoint(built.headText, (name) => byFile.get(name));
  if (back.addresses.length !== built.addresses.length || back.addresses.some((a, i) => a !== built.addresses[i])) {
    throw fail("the sharded form does not read back to the same address list; nothing was written");
  }
  await writeShardDir(dir, built.shards);
  await fsp.writeFile(file, built.headText, "utf8");
  return EVER_LAYOUT_SHARDED;
};
