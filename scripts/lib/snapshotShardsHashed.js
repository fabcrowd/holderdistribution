/**
 * "sharded-v2" snapshot layout: the sharded layout for any single-chain snapshot whose addresses are
 * strings (bech32, base58, 0x hex). sharded-v1 (snapshotShards.js) stays the layout for Hedera `0.0.<n>`
 * and its bytes never change; this file never touches it.
 *
 * Every address goes to bucket `uint32be(sha256(address)[0..4]) mod buckets`, so a wallet stays in the same
 * shard night to night (git deltas each shard) whatever its balance does. `buckets` is a power of two
 * derived from the row count (ROWS_PER_SHARD) and stored in the head; it changes only when the row count
 * crosses a power-of-two multiple, which rewrites the shards once. Shard `wallets-<NNN>.tsv` holds the
 * wallets of bucket NNN, one `<address>\t<balance>` per line in ascending address (code-unit) order, after
 * a header line `#sharded-v2 bucket=<i>/<buckets> col=<column>`. Empty buckets write no file.
 * Readers concatenate the shards and sort by balance descending, ties ascending address (holderOrder.js
 * compareAddress), which reproduces the canonical wallets[] order. Pure (no fs).
 */

import { createHash } from "node:crypto";
import { compareAddress } from "./holderOrder.js";
import { SNAPSHOT_LAYOUT_SLIM, slimChain, snapshotLayout } from "./snapshotFormat.js";
import { TOTAL_KEY } from "./snapshotShards.js";

export const SNAPSHOT_LAYOUT_SHARDED_V2 = "sharded-v2";
export const SHARD_V2_ORDER = "total-desc-address-asc";
export const SHARD_V2_HASH = "sha256-u32be-mod";
/** About 5 MiB for bech32 rows and 7 MiB for 0x rows, 10 MiB only at 100 bytes a row. */
export const ROWS_PER_SHARD = 100_000;

const SHARD_FILE_PATTERN = /^wallets-\d{3,}\.tsv$/;
const ADDRESS_PATTERN = /^\S+$/;
const BALANCE_SUFFIX = "_balance";

/** Smallest power of two with at most ROWS_PER_SHARD rows per bucket on average. */
export const bucketCountFor = (rows) => {
  let buckets = 1;
  while (rows / buckets > ROWS_PER_SHARD) buckets *= 2;
  return buckets;
};

export const bucketOf = (address, buckets) => createHash("sha256").update(address).digest().readUInt32BE(0) % buckets;

const sha256Of = (buffer) => createHash("sha256").update(buffer).digest("hex");
const shardFileName = (index) => `wallets-${String(index).padStart(3, "0")}.tsv`;
const shardHeader = (bucket, buckets, column) => `#${SNAPSHOT_LAYOUT_SHARDED_V2} bucket=${bucket}/${buckets} col=${column}`;

const slimShell = (snapshot) => {
  const { layout: _layout, wallets: _wallets, ...rest } = snapshot;
  const chains = {};
  for (const [key, chain] of Object.entries(rest.chains)) chains[key] = slimChain(snapshot, key, chain);
  return { ...rest, chains };
};

const hasExactKeys = (wallet, keys) => {
  const own = Object.keys(wallet ?? {});
  return own.length === keys.length && keys.every((key, i) => own[i] === key);
};

const walletProblem = (wallet, index, column) => {
  if (!hasExactKeys(wallet, ["address", column, TOTAL_KEY])) return `wallet ${index} does not have exactly the keys address, ${column}, ${TOTAL_KEY}`;
  if (typeof wallet.address !== "string" || !ADDRESS_PATTERN.test(wallet.address)) return `wallet ${index} address is empty or has whitespace`;
  const balance = wallet[column];
  if (!Number.isFinite(balance) || !Number.isFinite(wallet[TOTAL_KEY])) return `wallet ${index} balance is not finite`;
  if (balance !== wallet[TOTAL_KEY]) return `wallet ${index} ${column} differs from ${TOTAL_KEY}`;
  return null;
};

const inCanonicalOrder = (prev, next) => {
  if (prev[TOTAL_KEY] !== next[TOTAL_KEY]) return prev[TOTAL_KEY] > next[TOTAL_KEY];
  return compareAddress(prev.address, next.address) < 0;
};

/** null when the snapshot can be written as sharded-v2, else a short reason. */
export const shardV2Problem = (snapshot) => {
  if (snapshotLayout(snapshot) !== SNAPSHOT_LAYOUT_SLIM) return "not a single-chain snapshot";
  if (!Array.isArray(snapshot.wallets)) return "wallets[] is missing";
  const column = `${Object.keys(snapshot.chains)[0]}${BALANCE_SUFFIX}`;
  const seen = new Set();
  let prev = null;
  for (let i = 0; i < snapshot.wallets.length; i += 1) {
    const wallet = snapshot.wallets[i];
    const problem = walletProblem(wallet, i, column);
    if (problem) return problem;
    if (seen.has(wallet.address)) return `duplicate address ${wallet.address}`;
    seen.add(wallet.address);
    if (prev && !inCanonicalOrder(prev, wallet)) return `wallets[] is not in canonical order at index ${i}`;
    prev = wallet;
  }
  return null;
};

const rowText = (address, balance) => {
  const text = String(balance);
  if (!Number.isFinite(balance) || !Object.is(Number(text), balance)) {
    throw new Error(`Account ${address}: balance ${text} does not round-trip through String/Number`);
  }
  return `${address}\t${text}\n`;
};

const buildShard = (bucket, buckets, wallets, column) => {
  wallets.sort((a, b) => compareAddress(a.address, b.address));
  const lines = [`${shardHeader(bucket, buckets, column)}\n`];
  for (const wallet of wallets) lines.push(rowText(wallet.address, wallet[TOTAL_KEY]));
  const data = Buffer.from(lines.join(""), "utf8");
  return { file: shardFileName(bucket), bucket, rows: wallets.length, bytes: data.length, sha256: sha256Of(data), data };
};

/** `{ head, headText, shards }`; throws the shardV2Problem reason when the snapshot cannot be sharded. */
export const buildShardsV2 = (snapshot) => {
  const problem = shardV2Problem(snapshot);
  if (problem) throw new Error(`Snapshot cannot be sharded: ${problem}`);
  const column = `${Object.keys(snapshot.chains)[0]}${BALANCE_SUFFIX}`;
  const buckets = bucketCountFor(snapshot.wallets.length);
  const groups = Array.from({ length: buckets }, () => []);
  for (const wallet of snapshot.wallets) groups[bucketOf(wallet.address, buckets)].push(wallet);
  const shards = [];
  groups.forEach((wallets, bucket) => {
    if (wallets.length > 0) shards.push(buildShard(bucket, buckets, wallets, column));
  });
  const walletShards = {
    buckets,
    hash: SHARD_V2_HASH,
    order: SHARD_V2_ORDER,
    column,
    rows: snapshot.wallets.length,
    files: shards.map(({ file, bucket, rows, bytes, sha256 }) => ({ file, bucket, rows, bytes, sha256 })),
  };
  const head = { layout: SNAPSHOT_LAYOUT_SHARDED_V2, ...slimShell(snapshot), walletShards };
  return { head, headText: `${JSON.stringify(head, null, 2)}\n`, shards };
};

const shardFail = (file, what) => new Error(`Shard ${file}: ${what}`);

const loadVerifiedBytes = (entry, loadShard) => {
  if (typeof entry.file !== "string" || !SHARD_FILE_PATTERN.test(entry.file)) throw shardFail(entry.file, "manifest file name is not wallets-<NNN>.tsv");
  const data = loadShard(entry.file);
  if (data.length !== entry.bytes) throw shardFail(entry.file, `has ${data.length} bytes, manifest says ${entry.bytes}`);
  const sha = sha256Of(data);
  if (sha !== entry.sha256) throw shardFail(entry.file, `sha256 ${sha} does not match manifest ${entry.sha256}`);
  return data;
};

/** Appends the shard's wallets to `out`; one indexed pass, every row re-stringified so garbage cannot slip through Number(). */
const parseShardInto = (entry, text, buckets, column, out) => {
  const headerEnd = text.indexOf("\n");
  const expected = shardHeader(entry.bucket, buckets, column);
  if (headerEnd < 0 || text.slice(0, headerEnd) !== expected) throw shardFail(entry.file, `header is not "${expected}"`);
  let rows = 0;
  let prev = "";
  let pos = headerEnd + 1;
  while (pos < text.length) {
    const lineEnd = text.indexOf("\n", pos);
    if (lineEnd < 0) throw shardFail(entry.file, "last row has no line feed");
    const tab = text.indexOf("\t", pos);
    if (tab < 0 || tab > lineEnd) throw shardFail(entry.file, `row ${rows + 1} has no tab`);
    const address = text.slice(pos, tab);
    const balanceText = text.slice(tab + 1, lineEnd);
    const balance = Number(balanceText);
    if (!ADDRESS_PATTERN.test(address)) throw shardFail(entry.file, `row ${rows + 1} has a bad address`);
    if (!Number.isFinite(balance) || String(balance) !== balanceText) throw shardFail(entry.file, `row ${rows + 1} has a bad balance`);
    if (rows > 0 && compareAddress(prev, address) >= 0) throw shardFail(entry.file, `address ${address} is not ascending after ${prev}`);
    out.push({ address, [column]: balance, [TOTAL_KEY]: balance });
    prev = address;
    rows += 1;
    pos = lineEnd + 1;
  }
  if (rows !== entry.rows) throw shardFail(entry.file, `has ${rows} rows, manifest says ${entry.rows}`);
};

const manifestOf = (head) => {
  const manifest = head?.walletShards;
  if (!manifest || !Array.isArray(manifest.files) || typeof manifest.column !== "string") {
    throw new Error("Sharded head has no valid walletShards manifest");
  }
  if (!Number.isInteger(manifest.buckets) || manifest.buckets < 1 || manifest.hash !== SHARD_V2_HASH || manifest.order !== SHARD_V2_ORDER) {
    throw new Error(`Sharded head: unsupported buckets/hash/order (${manifest.buckets}, ${manifest.hash}, ${manifest.order})`);
  }
  return manifest;
};

/** Head + shards -> slim-v1 shaped snapshot with `wallets` in canonical order. `loadShard(file)` returns the Buffer. */
export const assembleSnapshotV2 = (head, loadShard) => {
  const manifest = manifestOf(head);
  const wallets = [];
  let prevBucket = -1;
  for (const entry of manifest.files) {
    if (!Number.isInteger(entry.bucket) || entry.bucket <= prevBucket || entry.bucket >= manifest.buckets) {
      throw shardFail(entry.file, "manifest buckets are not ascending and inside the bucket count");
    }
    prevBucket = entry.bucket;
    const text = loadVerifiedBytes(entry, loadShard).toString("utf8");
    parseShardInto(entry, text, manifest.buckets, manifest.column, wallets);
  }
  if (wallets.length !== manifest.rows) {
    throw new Error(`Sharded snapshot has ${wallets.length} rows in its shards, manifest says ${manifest.rows}`);
  }
  wallets.sort((a, b) => (a[TOTAL_KEY] !== b[TOTAL_KEY] ? b[TOTAL_KEY] - a[TOTAL_KEY] : compareAddress(a.address, b.address)));
  const { walletShards: _manifest, layout: _layout, ...rest } = head;
  return { layout: SNAPSHOT_LAYOUT_SLIM, ...rest, wallets };
};
