#!/usr/bin/env node
/**
 * scan-cosmos-flows.js [--project <slug>] [--since YYYY-MM-DD] [--as-of YYYY-MM-DD]
 *
 * Exchange flows of a project's native Cosmos SDK coin (chains[].vm "cosmos"), venue-anchored like the Solana and
 * Hedera scans: every deposit to and withdrawal from the project's CEX accounts (classification.cexWallets),
 * bucketed by the repo's block-cutoff days and settled to the last height of the target day. The method (the LCD
 * transaction search per account and day) and its limits: scripts/lib/cosmos/flowScan.js.
 *
 * Writes (nothing else):
 *   <data>/exchange-flow-checkpoint.json   chains.<key> = { since, setHash, accounts{addr:{exchange,until}}, throughDate, throughBlock,
 *                                          dayEnds{date:{block}}, complete, failed? }
 *   <work>/cosmos-flow-days.json           exact per-day / per-counterparty base-unit sums (not served)
 *   <data>/date-blocks.json                day cutoffs (first height at or after each UTC midnight) it had to resolve
 * scan-exchange-flows.js and generate-tier-outflows.js publish the feeds from that store, so run this first.
 *
 * setHash = hash of the sorted (account, exchange) set plus the classifier version. When it differs from the stored
 * one, this chain's cursors and day rows are discarded and rebuilt from the floor, so the store always equals a
 * fresh scan of the current set.
 *
 * Target day: --as-of | yesterday UTC (never earlier than a day already scanned). Floor: --since | COSMOS_FLOWS_SINCE
 * (one-off) | holders-history.json firstLiveDate, the first live holder snapshot day (forward-only history) | the
 * floor recorded in the checkpoint | the latest history row, with a warning (lib/solana/flowConfig.js resolveFlowFloor).
 * Budget: COSMOS_FLOW_MAX_MS (default 40 min): stops cleanly before the next day window, saves, and the next run
 * resumes. A window that still fails after the client's retries keeps that account's cursor, marks the scan
 * incomplete (the feeds then stamp no day) and exits 1.
 */
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { loadEnv } from "./loadEnv.js";
import { selectPipelineProject, projectPaths, projectWork } from "./lib/projects.js";
import { resolveSettledDate } from "./lib/asOf.js";
import { loadChainAdapter } from "./lib/chainAdapters.js";

await loadEnv();
const project = selectPipelineProject("scan-cosmos-flows", { ported: true });
const adapter = await loadChainAdapter("cosmos");
const kit = await adapter.flows();
const chains = kit.flowChains(project.config);
if (chains.length === 0) {
  console.log(`${project.slug}: no Cosmos chain; nothing to do.`);
  process.exit(0);
}
if (chains.length > 1) throw new Error(`${project.slug}: ${chains.length} Cosmos chains; the flow scan supports one native coin per project`);
const [{ chain, key, denom }] = chains;

const argValue = (flag) => {
  const i = process.argv.indexOf(flag);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const data = projectPaths(project);
const work = projectWork(project);
const CHECKPOINT_PATH = data("exchange-flow-checkpoint.json");
const STORE_PATH = work(kit.FLOW_STORE_FILE);
const day = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? "");
const dayBefore = (d) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

const readOptionalJson = async (p) => {
  try {
    return JSON.parse(await fs.readFile(p, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
};
// A half-written JSON file would make the next run discard the cursors or the store.
const writeJsonAtomic = async (file, value) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await fs.rename(tmp, file);
};

const checkpoint = (await readOptionalJson(CHECKPOINT_PATH)) ?? { chains: {} };
checkpoint.chains ??= {};
const { resolveFlowFloor, latestRowFloorWarning } = await import("./lib/solana/flowConfig.js");
const override = argValue("--since") ?? (process.env.COSMOS_FLOWS_SINCE || null);
const floor = resolveFlowFloor({ override, checkpoint, chainKeys: [key], historyPath: data("holders-history.json") });
const floorWarning = latestRowFloorWarning(project.slug, floor);
if (floorWarning) console.warn(`  WARNING ${floorWarning}`);
const { since } = floor;
if (!day(since)) {
  console.error(`${project.slug}: no flow floor (no recorded floor and no holders-history.json firstLiveDate or row; pass --since YYYY-MM-DD).`);
  process.exit(1);
}
const accounts = kit.flowAccounts(project, chain);
if (accounts.length === 0) {
  console.log(`${project.slug}: no exchange accounts in classification.cexWallets; nothing to scan.`);
  process.exit(0);
}

const { applyFlowEventsOnce } = await import("./lib/solana/flowFeeds.js");
// The stored flows must equal a fresh scan of the CURRENT inputs: a missing store, another floor, another
// exchange account set (addresses or labels) or classifier version rebuilds this chain from `since`.
const plan = kit.planFlowResume({ prev: checkpoint.chains[key] ?? null, store: (await readOptionalJson(STORE_PATH)) ?? null, since, accounts, key });
let { store } = plan;
const { prev, setHash } = plan;
const staleDayEnds = checkpoint.chains[key]?.dayEnds ?? {};
if (plan.reason) console.warn(`  ${key}: rebuilding the flow scan from ${since} because ${plan.reason}; cursors reset and ${key} day rows cleared.`);

const requested = resolveSettledDate({ asOf: argValue("--as-of") ?? null });
const targetDate = prev?.throughDate && prev.throughDate > requested ? prev.throughDate : requested;
if (dayBefore(since) > targetDate) {
  console.error(`${project.slug}: floor ${since} is after the settled day ${targetDate}; nothing to scan yet.`);
  process.exit(0);
}

const deadlineMs = Date.now() + (Number(process.env.COSMOS_FLOW_MAX_MS) || 40 * 60 * 1000);
const client = adapter.lcdClient(chain);
const clock = adapter.clock(chain, { client });
const startedAt = Date.now();

const { ends, startBlock } = await kit.resolveDayEnds(project, { key, clock, firstDate: since, lastDate: targetDate, known: prev?.dayEnds ?? staleDayEnds });
const throughBlock = ends[targetDate].block;
const dayEnds = Object.entries(ends).filter(([d]) => d >= since).map(([date, e]) => ({ date, block: e.block }));
console.log(`  ${key}: ${accounts.length} exchange accounts; floor ${since}, through ${targetDate} (height ${throughBlock})`);

let state = {
  since,
  ...floor.markers,
  setHash,
  accounts: Object.fromEntries(accounts.map((a) => [a.id, { exchange: a.exchange, until: prev?.accounts?.[a.id]?.until ?? startBlock }])),
  throughDate: targetDate,
  throughBlock,
  dayEnds: ends,
  complete: false,
};
const behind = () => accounts.filter((a) => state.accounts[a.id].until < throughBlock).map((a) => a.id);
const persist = async () => {
  // Store first: a crash in between re-delivers the window, which applyFlowEventsOnce drops.
  await writeJsonAtomic(STORE_PATH, store);
  await writeJsonAtomic(CHECKPOINT_PATH, checkpoint);
};
const save = async ({ newEvents, cursors }) => {
  applyFlowEventsOnce(store, key, newEvents);
  state = { ...state, accounts: Object.fromEntries(accounts.map((a) => [a.id, { exchange: a.exchange, until: cursors[a.id].until }])) };
  checkpoint.chains[key] = { ...state, lastBlock: state.throughBlock, complete: false };
  await persist();
};

const res = await kit.scanCosmosFlows({ client, denom, txSearch: chain.txSearch, accounts, cursors: state.accounts, start: startBlock, dayEnds, modules: kit.cosmosModuleAddresses(chain), deadlineMs, onProgress: save });
state = { ...state, accounts: Object.fromEntries(accounts.map((a) => [a.id, { exchange: a.exchange, until: res.cursors[a.id].until }])) };
const left = behind();
const final = { ...state, lastBlock: state.throughBlock, complete: left.length === 0 && res.failed.length === 0 };
if (res.failed.length) final.failed = res.failed;
checkpoint.chains[key] = final;
await persist();

const s = res.stats;
console.log(
  `  ${key}: ${s.windows} account-day windows, ${s.transactions} transactions read (${s.transfers} transfers of labelled accounts: ${s.moduleTransfers} with module accounts skipped, ${s.failedTransactions} failed txs), ` +
    `${res.events.length} events, ${client.stats().requests} LCD requests, ${((Date.now() - startedAt) / 1000).toFixed(1)} s`,
);
if (res.timedOut) console.log(`  ${key}: stopped at the time budget (COSMOS_FLOW_MAX_MS); ${left.length} accounts behind, resumes next run`);
console.log(`Wrote ${STORE_PATH} and ${CHECKPOINT_PATH}${final.complete ? ` (complete through ${targetDate})` : " (incomplete)"}`);
if (res.failed.length) {
  console.error(`  ${key}: ${res.failed.length} account scans failed after retries; the feeds stamp no day until they catch up`);
  process.exit(1);
}
