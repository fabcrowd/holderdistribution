#!/usr/bin/env node
/**
 * build-ledger.js — developer-wallet ledger for one project (docs/LEDGER.md).
 *
 *   node scripts/build-ledger.js --project tel [--chains polygon,ethereum] [--rebuild] [--rescan ethereum] [--dry-run] [--skip-cross-check] [--max-tx 4000]
 *
 * Reads   config/projects/<slug>/ledger.json, config/ledger-tx-types.json,
 *         the project's chain map / CEX / DEX lists.
 * Writes  data/<slug>/ledger/ledger.json             derived report (gated, never under public/)
 *         data/<slug>/ledger/limit-log.json          permanent daily selling-limit record (config market.limit)
 *         data/<slug>/ledger/ledger-checkpoint.json  per-chain cursors + retained events
 *
 * Incremental: each chain resumes from its checkpoint (EVM: lastBlock; Solana:
 * one signature cursor per account). A chain that cannot be scanned this run
 * (no key, RPC down) keeps its previous events and cursor and is reported in
 * `coverage`, never silently zeroed.
 *
 * Providers: EVM = paid Alchemy (alchemy_getAssetTransfers, <PREFIX>_RPC_n keys
 * that point at alchemy.com) + receipts; Etherscan v2 free tier is a count
 * cross-check only. Solana = SOLANA_RPC_0 (Helius) then SOLANA_RPC_1 (public).
 *
 * The old TEL disposition ledger (data/association-forensics/*) is untouched.
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { loadEnv } from "./loadEnv.js";
import { capLogSpan, getAllRpcUrls, getPublicFallbackUrls, getLogs, rpcCall } from "./lib/rpc.js";
import { resolveJobEnv } from "./lib/rpcMetrics.js";
import { assertChainVm } from "./lib/chainVms.js";
import { projectChainsAllVms, selectPipelineProject } from "./lib/projects.js";
import { loadChainAdapter } from "./lib/chainAdapters.js";
import { resolveSettledDate } from "./lib/asOf.js";
import {
  buildLedgerIndex,
  ledgerOutRelDir,
  loadLedgerConfig,
  loadTxTypes,
  validateLedgerConfig,
  walletsForChain,
  addr,
} from "./lib/ledger/config.js";
import { classifyBotTransfer, classifyTransfer } from "./lib/ledger/classify.js";
import { cursorWithHistory, missingHistory } from "./lib/ledger/backfill.js";
import { readHoldings } from "./lib/ledger/holdings.js";
import { networkReport, onwardRows, overSupply, readNetwork } from "./lib/ledger/network.js";
import { supplyPlan } from "./lib/ledger/pressure.js";
import { mergeTradingVenues, readTradingVenues } from "./lib/ledger/tradingVenues.js";
import { readThroughSec } from "./lib/ledger/limits.js";
import { fetchMarketDays } from "./lib/ledger/market.js";
import { WATCH_HISTORY_DAYS, watchClassifier } from "./lib/ledger/watch.js";
import { buildLedgerReport, validateLedgerReport } from "./lib/ledger/aggregate.js";
import { alchemyOnly, evmAssetMap, ledgerEvmProviderOrder, logsAssetTransfers, scanEvmChain } from "./lib/ledger/evmSource.js";
import { scanSolanaChain } from "./lib/ledger/solanaSource.js";

export const CHECKPOINT_VERSION = 1;
const DAY = 86400;

const flag = (argv, name) => argv.includes(name);
const opt = (argv, name) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : undefined;
};

// Public eth_getLogs ledger scan (batched, ascending chunks): stops at this budget, saves its cursor, resumes next run.
const DEFAULT_EVM_LEDGER_MS = 20 * 60 * 1000;
const EVM_CHUNK_BLOCKS = 2000;
// Added wallets are few and quiet next to the bots, so their history is read in longer steps.
const EVM_BACKFILL_BLOCKS = 10_000;
const DEFAULT_HEDERA_LEDGER_MS = 40 * 60 * 1000;
const DEFAULT_COSMOS_LEDGER_MS = 40 * 60 * 1000;

export function emptyCheckpoint(slug) {
  return { version: CHECKPOINT_VERSION, slug, updated: null, chains: {}, events: [], botSales: [] };
}

/** Merge new rows into retained ones (dedupe by uniqueId) and prune to historyDays. */
export function mergeRows(prev, next, { nowSec, historyDays }) {
  const since = nowSec - historyDays * DAY;
  const m = new Map();
  for (const r of [...prev, ...next]) if (r.time >= since) m.set(r.uniqueId ?? `${r.hash}:${r.wallet}:${r.amount}`, r);
  return [...m.values()].sort((a, b) => a.time - b.time);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return fallback;
    throw err;
  }
}

async function crossCheckEtherscan({ chain, chainCfg, wallets, transfers, fromBlock, toBlock, assets, logger }) {
  const { createEtherscanKeyPool, fetchAddressTransfers, keysFromEnv } = await import("./lib/etherscanMultiKey.js");
  const keys = keysFromEnv();
  if (!keys.length || !chainCfg?.chainId) return { chain, status: "skipped (no ETHERSCAN_API_KEY)" };
  const pool = createEtherscanKeyPool(keys);
  const token = [...assets].find(([, a]) => a.asset === "token")?.[0];
  const rows = [];
  for (const w of wallets.slice(0, 3)) {
    const a = w.address.toLowerCase();
    try {
      const es = await fetchAddressTransfers(pool, { chainId: chainCfg.chainId, address: a, contractAddress: token, startBlock: fromBlock, endBlock: toBlock });
      const al = transfers.filter((t) => t.contract === token && (t.from === a || t.to === a)).length;
      rows.push({ address: a, alchemy: al, etherscan: es.filter((t) => t.value > 0n).length });
    } catch (err) {
      logger.warn(`${chain}: Etherscan cross-check ${a} failed (${String(err?.message ?? err).slice(0, 80)})`);
    }
  }
  return { chain, status: "checked", fromBlock, toBlock, rows, mismatches: rows.filter((r) => r.alchemy !== r.etherscan).length };
}

export async function main(argv = process.argv.slice(2), { root = process.cwd(), logger = console, now = () => Date.now() } = {}) {
  const project = selectPipelineProject("build-ledger", { ported: true });
  const cfg = loadLedgerConfig(project.slug, root);
  const problems = validateLedgerConfig(cfg, { projectSlug: project.slug });
  if (problems.length) throw new Error(`ledger config invalid:\n  - ${problems.join("\n  - ")}`);
  const txTypes = loadTxTypes(root);
  const ix = buildLedgerIndex(cfg, { project, root });
  const nowSec = Math.floor(now() / 1000);
  const historyDays = cfg.historyDays ?? 90;
  const outDir = path.join(root, ledgerOutRelDir(project.slug));
  const ckFile = path.join(outDir, "ledger-checkpoint.json");
  const outFile = path.join(outDir, "ledger.json");
  const limitFile = path.join(outDir, "limit-log.json");
  const ck = flag(argv, "--rebuild") ? emptyCheckpoint(project.slug) : readJson(ckFile, emptyCheckpoint(project.slug));
  // --rescan: read these chains again over the whole history window. Added wallets do not need it (backfill.js). Stored rows stay; repeats merge by uniqueId.
  for (const c of (opt(argv, "--rescan") ?? "").split(",").map((s) => s.trim()).filter(Boolean)) delete ck.chains[c];
  const chainMap = projectChainsAllVms(project, root);
  const only = opt(argv, "--chains")?.split(",").map((s) => s.trim());
  const ticker = project.config?.ticker ?? project.slug.toUpperCase();
  const types = txTypes.types;

  let ledgerAdapter;
  const coverage = {};
  const crossCheck = [];
  const newEvents = [];
  const newBot = [];
  const newWatch = [];
  const classifyWatched = cfg.watch ? watchClassifier(cfg, { project, root, types }) : null;
  const isLabelled = (a) => !!a && (ix.dev.has(a) || ix.cex.has(a) || ix.dex.has(a) || ix.bridges.has(a) || ix.custody.has(a) || ix.staking.has(a) || ix.relays.has(a) || ix.bot.has(a));

  // Past of wallets added since a chain was last read: runs after every chain has its new activity.
  const backfills = [];
  // One budget for all EVM chains together, so a night with a long backfill still ends inside the job's time limit.
  const evmDeadline = Date.now() + (Number(process.env.LEDGER_EVM_MAX_MS) || DEFAULT_EVM_LEDGER_MS);

  for (const chain of cfg.chains) {
    if (only && !only.includes(chain)) {
      coverage[chain] = { ...(ck.chains[chain] ?? {}), status: "not selected this run" };
      continue;
    }
    const chainCfg = chainMap[chain];
    if (!chainCfg) {
      coverage[chain] = { status: `chain ${chain} is not in the project's chain map` };
      continue;
    }
    const vm = assertChainVm(chainCfg.vm ?? "evm");
    const stables = cfg.stablecoins?.[chain] ?? [];
    const wallets = walletsForChain(cfg, chain, vm);
    const botAddrs = cfg.botCluster?.chain === chain ? cfg.botCluster.addresses : [];
    try {
      if (vm === "solana") {
        const { configureSolanaChain, getUsableSolanaRpcUrls, keyedFirst, solanaCallWithFailover } = await import("./lib/solana/rpc.js");
        const { associatedTokenAddress } = await import("./lib/solana/zebecStake.js");
        const { PROGRAM_BY_NAME } = await import("./lib/solana/metadata.js");
        configureSolanaChain(chainCfg);
        const urls = keyedFirst(await getUsableSolanaRpcUrls(chain), chain);
        if (!urls.length) throw new Error("no usable Solana RPC (SOLANA_RPC_0 / SOLANA_RPC_1 / public)");
        const call = (m, p) => solanaCallWithFailover(urls, m, p, { chainKey: chain });
        const assets = new Map();
        for (const t of Object.values(chainCfg.tokens ?? {})) assets.set(t.address, { asset: "token", symbol: ticker, decimals: t.decimals, program: t.program ?? "spl-token" });
        for (const s of stables) assets.set(s.address, { asset: "stable", symbol: s.symbol, decimals: s.decimals, program: "spl-token" });
        const owners = [...wallets.map((w) => w.address), ...botAddrs];
        const accounts = [];
        for (const o of owners) {
          accounts.push({ wallet: o, account: o });
          for (const [mint, a] of assets) accounts.push({ wallet: o, account: associatedTokenAddress(o, mint, PROGRAM_BY_NAME[a.program]) });
        }
        const res = await scanSolanaChain({ chain, call, accounts, assets, watched: new Set(owners), checkpoint: ck.chains[chain], nowSec, historyDays, logger, maxTx: Number(opt(argv, "--max-tx") ?? 4000) });
        for (const t of res.transfers) {
          const ev = classifyTransfer(t, ix, types);
          if (ev) newEvents.push({ ...ev, uniqueId: t.uniqueId });
          const b = classifyBotTransfer(t, ix);
          if (b) newBot.push({ ...b, uniqueId: t.uniqueId });
        }
        ck.chains[chain] = res.cursor;
        coverage[chain] = { status: res.stats.backlog ? `partial (${res.stats.backlog} signatures left for the next run)` : "ok", provider: "solana-rpc", ...res.stats, headTime: res.cursor.headTime };
      } else if (vm === "hedera") {
        const adapter = await loadChainAdapter("hedera");
        const kit = await adapter.walletFlows();
        const senders = wallets.map((w) => w.address).sort(kit.compareIds);
        const { client } = kit.countRequests(adapter.mirrorClient(chainCfg));
        const target = resolveSettledDate({});
        const { ends } = await kit.resolveDayEnds(project, { key: chain, clock: adapter.clock(chainCfg, { client }), firstDate: target, lastDate: target, root });
        const deadlineMs = now() + (Number(process.env.LEDGER_HEDERA_MAX_MS) || DEFAULT_HEDERA_LEDGER_MS);
        const res = await kit.scanHederaLedger({ client, chain, symbol: ticker, senders, classifierVersion: kit.FLOW_CLASSIFIER_VERSION, checkpoint: ck.chains[chain], through: ends[target].stamp, nowSec, historyDays, deadlineMs, logger, now });
        // Cursors and events belong together: a rebuilt scan (other sender set) drops this chain's stored events first.
        if (res.rebuilt) ck.events = ck.events.filter((e) => e.chain !== chain);
        for (const t of res.transfers) {
          const ev = classifyTransfer(t, ix, types);
          if (ev) newEvents.push({ ...ev, uniqueId: t.uniqueId });
        }
        ck.chains[chain] = res.cursor;
        const left = res.stats.streamsBehind;
        coverage[chain] = {
          status: res.complete ? "ok" : `partial (${left} of ${res.stats.streams} sender streams behind${res.failed.length ? `; ${res.failed.length} page failures, first: ${res.failed[0].message}` : ""}; resumes next run)`,
          provider: "hedera-mirror",
          ...res.stats,
          headTime: res.cursor.headTime,
        };
      } else if ((ledgerAdapter = await loadChainAdapter(vm)).walletFlows) {
        // An adapter that carries its own ledger source (Cosmos): the sender scan and transfers come from its walletFlows door.
        const kit = await ledgerAdapter.walletFlows();
        const [{ denom, decimals }] = kit.flowChains({ chains: [{ ...chainCfg, key: chain }] });
        const senders = [...new Set(wallets.map((w) => ledgerAdapter.normalizeAddress(chainCfg, w.address)))].sort();
        const skip = kit.cosmosProtocolAddresses(chainCfg);
        const client = ledgerAdapter.lcdClient(chainCfg);
        const clock = ledgerAdapter.clock(chainCfg, { client });
        const target = resolveSettledDate({});
        const { ends } = await kit.resolveDayEnds(project, { key: chain, clock, firstDate: target, lastDate: target, root });
        const through = ends[target].block;
        const sampleFrom = Math.max(1, through - 50_000);
        const [newer, older] = await Promise.all([clock.timeOf(through), clock.timeOf(sampleFrom)]);
        const floor = kit.floorHeight({ through, days: historyDays, older: { height: sampleFrom, timestamp: older }, newer: { height: through, timestamp: newer } });
        const deadlineMs = now() + (Number(process.env.LEDGER_COSMOS_MAX_MS) || DEFAULT_COSMOS_LEDGER_MS);
        const res = await kit.scanCosmosLedger({ client, chain, symbol: ticker, denom, decimals, txSearch: chainCfg.txSearch, senders, skip, checkpoint: ck.chains[chain], through, floor, nowSec, historyDays, deadlineMs, logger, now });
        if (res.rebuilt) ck.events = ck.events.filter((e) => e.chain !== chain);
        for (const t of res.transfers) {
          const ev = classifyTransfer(t, ix, types);
          if (ev) newEvents.push({ ...ev, uniqueId: t.uniqueId });
        }
        ck.chains[chain] = res.cursor;
        const left = res.stats.streamsBehind;
        coverage[chain] = {
          status: res.complete ? "ok" : `partial (${left} of ${res.stats.streams} sender streams behind${res.failed.length ? `; ${res.failed.length} scan failures, first: ${res.failed[0].message}` : ""}; resumes next run)`,
          provider: "lcd-tx-search",
          ...res.stats,
          headTime: res.cursor.headTime,
        };
      } else {
        const assets = evmAssetMap(chainCfg, stables, ticker);
        // Provider order from config/nightly-jobs.json (job "ledger"): keyless
        // public eth_getLogs first, Alchemy last. Same rows either way
        // (evmSource.js logsAssetTransfers). No job env -> Alchemy, as before.
        const attempts = [];
        for (const p of ledgerEvmProviderOrder(resolveJobEnv(process.env))) {
          if (p === "public") for (const u of getPublicFallbackUrls(chain)) attempts.push({ provider: "public-rpc", url: u, assetTransfers: logsAssetTransfers({ rpc: rpcCall, getLogs }), chunked: true });
          if (p === "alchemy") for (const u of alchemyOnly(getAllRpcUrls(chain)).slice(0, 1)) attempts.push({ provider: "alchemy", url: u });
        }
        if (!attempts.length) throw new Error(`no ledger provider for ${chain}: no public RPC listed and no Alchemy key in ${chain} RPC env (alchemy_getAssetTransfers needs an alchemy.com <PREFIX>_RPC_n URL)`);
        // A chunked scan that stopped on a failing chunk (not on its budget) hands its progress to the next endpoint.
        const scanWithFailover = async ({ checkpoint, span, ...range }) => {
          let res;
          let provider;
          let lastErr;
          let carry = null;
          let cursorIn = checkpoint;
          for (let ai = 0; ai < attempts.length; ai++) {
            const a = attempts[ai];
            try {
              const r = await scanEvmChain({ chain, url: a.url, rpc: rpcCall, assets, checkpoint: cursorIn, nowSec, historyDays, isLabelled, logger, ...range, ...(a.assetTransfers ? { assetTransfers: a.assetTransfers } : {}), ...(a.chunked ? { chunkSpan: capLogSpan(chain, span), deadlineMs: evmDeadline } : {}) });
              res = carry ? { ...r, transfers: [...carry.transfers, ...r.transfers], botTransfers: [...carry.botTransfers, ...r.botTransfers], stats: { ...r.stats, fromBlock: carry.fromBlock } } : r;
              provider = a.provider;
              if (r.stats.chunkFailed && ai < attempts.length - 1) {
                logger.warn?.(`${chain}: ${a.provider} stopped on a failing chunk at block ${r.cursor.lastBlock} — continuing on the next endpoint`);
                carry = { transfers: res.transfers, botTransfers: res.botTransfers, fromBlock: res.stats.fromBlock };
                cursorIn = { lastBlock: r.cursor.lastBlock };
                continue;
              }
              break;
            } catch (err) {
              lastErr = err;
              logger.warn?.(`${chain}: ledger scan via ${a.provider} failed (${String(err?.message ?? err).slice(0, 120)}) — trying the next provider`);
            }
          }
          if (!res) throw lastErr;
          return { res, provider };
        };
        const keep = (rows) => {
          for (const t of rows.transfers) {
            const ev = classifyTransfer(t, ix, types);
            if (ev) newEvents.push({ ...ev, uniqueId: t.uniqueId, blockNumber: t.blockNumber });
            const seen = classifyWatched?.(t);
            if (seen) newWatch.push({ ...seen, uniqueId: t.uniqueId });
          }
          for (const t of rows.botTransfers) {
            const b = classifyBotTransfer(t, ix);
            if (b) newBot.push({ ...b, uniqueId: t.uniqueId, blockNumber: t.blockNumber });
          }
        };
        // Watched outside wallets share the developer wallets' queries, so they cost no extra calls.
        const scanWallets = [...wallets, ...walletsForChain({ developerWallets: cfg.watch?.wallets }, chain, vm)];
        const owners = { wallets: scanWallets.map((w) => w.address), bots: botAddrs };
        const missing = missingHistory(ck.chains[chain], owners);
        const { res, provider } = await scanWithFailover({ checkpoint: ck.chains[chain], span: EVM_CHUNK_BLOCKS, wallets: scanWallets, botAddresses: botAddrs });
        keep(res);
        const store = (reached) => {
          const cursor = cursorWithHistory(res.cursor, { ...owners, missing, reached });
          const waiting = cursor.backfill?.wallets.length;
          const left = [res.stats.chunksLeft ? `${res.stats.chunksLeft} block chunks left` : null, waiting ? `history of ${waiting} added wallets still being read` : null].filter(Boolean);
          ck.chains[chain] = cursor;
          coverage[chain] = { status: left.length ? `partial (${left.join("; ")}; resumes next run)` : "ok", provider, ...res.stats, headTime: res.cursor.headTime };
        };
        store(null);
        if (missing) backfills.push(async () => {
          const isMissing = (a) => missing.wallets.includes(a.toLowerCase());
          try {
            const past = await scanWithFailover({ checkpoint: missing.lastBlock === null ? null : { lastBlock: missing.lastBlock }, span: EVM_BACKFILL_BLOCKS, wallets: scanWallets.filter((w) => isMissing(w.address)), botAddresses: botAddrs.filter(isMissing), toBlock: missing.toBlock });
            keep(past.res);
            store(past.res.cursor.lastBlock);
          } catch (err) {
            logger.warn(`[build-ledger] ${chain}: history of ${missing.wallets.length} added wallets: ${String(err?.message ?? err).slice(0, 120)}; continues next run`);
          }
        });
        if (!flag(argv, "--skip-cross-check") && res.transfers.length) {
          crossCheck.push(await crossCheckEtherscan({ chain, chainCfg, wallets, transfers: res.transfers, fromBlock: res.stats.fromBlock, toBlock: res.cursor.lastBlock, assets, logger }));
        }
      }
    } catch (err) {
      const msg = String(err?.message ?? err).slice(0, 200);
      logger.warn(`[build-ledger] ${chain}: ${msg} — keeping the previous ${chain} events and cursor`);
      coverage[chain] = { ...(ck.chains[chain] ?? {}), status: `stale: ${msg}` };
    }
  }

  for (const run of backfills) await run();

  const scanned = Object.values(coverage).some((c) => c.status === "ok" || String(c.status).startsWith("partial"));
  if (!scanned && !ck.updated) {
    throw new Error("no chain could be scanned and there is no previous checkpoint; refusing to write an empty ledger (see coverage above)");
  }

  // A wallet taken out of the config takes its old rows with it.
  const listed = new Set(cfg.developerWallets.map((w) => addr(w.address)));
  ck.events = mergeRows((ck.events ?? []).filter((e) => listed.has(addr(e.wallet))), newEvents, { nowSec, historyDays });
  ck.botSales = mergeRows(ck.botSales ?? [], newBot, { nowSec, historyDays });
  if (cfg.watch) ck.watchFrom ??= nowSec - historyDays * 86400;
  if (cfg.watch) ck.watchEvents = mergeRows(ck.watchEvents ?? [], newWatch, { nowSec, historyDays: WATCH_HISTORY_DAYS });
  ck.updated = new Date(nowSec * 1000).toISOString();

  // Price and volume context. A failed fetch keeps the last known days, so selling still shows.
  if (cfg.market) {
    try {
      ck.marketDays = await fetchMarketDays(cfg.market, { days: historyDays + (cfg.market.limit?.days ?? 0) });
    } catch (err) {
      logger.warn(`[build-ledger] market data: ${String(err?.message ?? err).slice(0, 120)}; keeping the previous days`);
    }
  }

  // Where the token trades: pools per chain and exchanges. A failed read keeps the previous state.
  if (cfg.market?.pools && !flag(argv, "--dry-run")) {
    try {
      const tokens = Object.fromEntries(Object.entries(chainMap).map(([key, c]) => [key, Object.values(c.tokens ?? {}).map((t) => t.address)]));
      ck.venues = mergeTradingVenues(ck.venues, await readTradingVenues({ pools: cfg.market.pools, tokens, tickerIds: cfg.market.volumeIds, nowSec, logger }));
    } catch (err) {
      logger.warn(`[build-ledger] trading venues: ${String(err?.message ?? err).slice(0, 120)}; keeping the previous state`);
    }
  }

  // What the organizations still hold. A failed read keeps the previous snapshot, which carries its own time.
  if (cfg.entities && !flag(argv, "--dry-run")) {
    try {
      ck.holdings = await readHoldings({ cfg, chainMap, urlsFor: getPublicFallbackUrls, rpc: rpcCall, nowSec });
    } catch (err) {
      logger.warn(`[build-ledger] holdings: ${String(err?.message ?? err).slice(0, 120)}; keeping the previous snapshot`);
    }
  }

  // Supply and bridge of the token's own network. Same rule: a failed read keeps the previous state.
  if (cfg.network) {
    try {
      ck.network = await readNetwork({ network: cfg.network, state: ck.network, rpc: rpcCall });
    } catch (err) {
      logger.warn(`[build-ledger] ${cfg.network.label}: ${String(err?.message ?? err).slice(0, 120)}; keeping the previous state`);
    }
  }
  const supply = cfg.network ? readJson(path.resolve(root, project.dataDir, "supply-reconciliation.json"), null) : null;
  // Old tokens swapped for the new one so far, one value per day, for the pace of the upgrade.
  const upgraded = supply?.upgrade?.retiredLegacy ?? null;
  if (ck.network && cfg.network.plan && upgraded !== null) ck.network.upgraded = { ...(ck.network.upgraded ?? {}), [supply.generatedAt.slice(0, 10)]: upgraded };
  if (ck.network) ck.network.onward = onwardRows(ck.network.onward, ck.network.transfers, ck.events);
  const network = ck.network ? networkReport(cfg.network, ck.network, {
    elsewhere: supply?.upgrade ? { time: Date.parse(supply.generatedAt) / 1000, amount: -supply.residualParts.upgradeUnbacked } : null,
    labels: new Map(cfg.developerWallets.map((w) => [addr(w.address), w.label])),
  }) : null;
  if (network) network.over = overSupply(cfg.network, ck.network, {
    onward: ck.network.onward,
    // The shared list names outside wallets; the ledger's own names win.
    labels: new Map([
      ...Object.entries(readJson(path.resolve(root, "config/exclusions.json"), {}).labels ?? {}).map(([a, x]) => [addr(a), x.name]),
      ...cfg.developerWallets.map((w) => [addr(w.address), w.label]),
    ]),
    watchEvents: ck.watchEvents,
    watched: new Set((cfg.watch?.wallets ?? []).map((w) => addr(w.address))),
    holdings: ck.holdings,
    chain: cfg.nativeChains?.find((c) => c.label === cfg.network.label)?.key,
  });

  if (network && cfg.network.plan) network.plan = supplyPlan(cfg.network, ck.network, { issued: network.released, price: ck.marketDays?.at(-1)?.close ?? null, upgraded });

  const report = buildLedgerReport({
    cfg,
    events: ck.events,
    botSales: ck.botSales,
    nowSec,
    txTypes,
    coverage,
    crossCheck: crossCheck.length ? crossCheck : null,
    project: { name: project.config?.name, ticker },
    devShare: ix.botShare,
    marketDays: ck.marketDays ?? null,
    holdings: ck.holdings ?? null,
    network,
    watchEvents: ck.watchEvents ?? [],
    watchFrom: ck.watchFrom,
    venues: ck.venues ?? null,
    flows: readJson(path.resolve(root, project.dataDir, "exchange-flow-history.json"), null)?.entries ?? [],
    chainLabels: Object.fromEntries(Object.entries(chainMap).map(([key, c]) => [key, c.name ?? key])),
    limitLog: readJson(limitFile, null),
    readThrough: readThroughSec(cfg.chains, ck.chains),
  });
  const errors = validateLedgerReport(report);
  if (errors.length) throw new Error(`ledger report invalid:\n  - ${errors.join("\n  - ")}`);

  logger.log(`[build-ledger] ${project.slug}: ${ck.events.length} events, ${ck.botSales.length} bot sales; 30d developer selling ${report.byWindow["30d"]?.devSold.total ?? "n/a"} ${ticker}`);
  for (const [c, v] of Object.entries(coverage)) logger.log(`  ${c}: ${v.status}`);
  if (flag(argv, "--dry-run")) {
    logger.log("[build-ledger] --dry-run: nothing written");
    return report;
  }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(report, null, 1) + "\n");
  fs.writeFileSync(ckFile, JSON.stringify(ck) + "\n");
  if (report.limits) fs.writeFileSync(limitFile, JSON.stringify(report.limits, null, 1) + "\n");
  logger.log(`[build-ledger] wrote ${path.relative(root, outFile)} and ${path.relative(root, ckFile)}`);
  return report;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  // CI: decrypts the Alchemy keys from .env.enc when ENV_PASSPHRASE is set (no-op locally).
  loadEnv().then(() => main()).catch((err) => {
    console.error(`[build-ledger] ${err?.stack ?? err}`);
    process.exit(1);
  });
}
