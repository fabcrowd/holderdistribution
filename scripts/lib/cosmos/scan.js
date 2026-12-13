/**
 * Full holder snapshot of one Cosmos SDK bank denom through an LCD (scripts/lib/cosmos/lcd.js).
 *
 * The owner crawl pages /cosmos/bank/v1beta1/denom_owners/{denom} by key and lists every account with a positive
 * balance (explorer parity: no floor, module accounts and contracts included; classification happens later).
 *
 * Height: a Cosmos node answers a query at an older height when the request carries `x-cosmos-block-height`.
 * The scan reads the head height, probes once whether the node honors the header (it must echo the height in its
 * reply), and if so sends it on every request, so the crawl, the supply and the staking pages describe one block
 * (pinned). If the node refuses or does not echo it, the whole snapshot is live: the pages are read minutes apart,
 * and the supply gate allows a documented drift (LIVE_SUPPLY_TOLERANCE_PPM).
 *
 * Resume: an in-progress crawl is saved through onProgress as { open: { owners: { key, rows } } } and continues
 * from that key; it is dropped after RESUME_MAX_AGE_MS (a live crawl that old describes another night).
 */
import { moduleAccountAddress } from "./address.js";
import { HEIGHT_HEADER, LCD_PAGE_LIMIT } from "./lcd.js";
import { attributeStake, BONDED_POOL, collectStake, LIVE_STAKE_TOLERANCE_PPM, NOT_BONDED_POOL } from "./stake.js";

export const COSMOS_SCAN_STATE_VERSION = 1;
export const RESUME_MAX_AGE_MS = 6 * 60 * 60 * 1000;
export { HEIGHT_HEADER };

/**
 * How far the owner list may differ from `supply/by_denom` on a live (unpinned) crawl, in parts per million of
 * supply: 1000 = 0.1%. The crawl takes minutes, during which the chain mints and balances move between pages
 * (a coin that moves from a page not yet read to one already read is counted twice or missed). A pinned snapshot
 * reads one block and must match exactly.
 */
export const LIVE_SUPPLY_TOLERANCE_PPM = 1000;

/** Module accounts listed by name in the checkpoint, so they are visible and never mistaken for retail. */
export const MODULE_ACCOUNT_NAMES = Object.freeze([BONDED_POOL, NOT_BONDED_POOL, "distribution", "fee_collector", "mint", "gov"]);

const SUPPLY_PATH = (denom) => `/cosmos/bank/v1beta1/supply/by_denom?denom=${encodeURIComponent(denom)}`;

/** Base units to a human number, without passing through a lossy 2^53 intermediate for the whole part. */
export function rawToNumber(raw, decimals) {
  const unit = 10n ** BigInt(decimals);
  return Number(raw / unit) + Number(raw % unit) / Number(unit);
}

/** Chain-entry settings with defaults and checks. Throws on a missing denom or an unknown address format. */
export function cosmosConfig(chain) {
  const denom = chain?.denom;
  if (typeof denom !== "string" || denom === "") throw new Error(`chain ${chain?.key}: a cosmos chain needs denom (the bank denom of its native coin)`);
  const decimals = chain?.asset?.decimals ?? chain?.decimals;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw new Error(`chain ${chain?.key}: asset.decimals must be an integer 0-36`);
  const format = chain?.addressFormat ?? "bech32";
  if (format !== "bech32" && format !== "hex") throw new Error(`chain ${chain?.key}: addressFormat must be "bech32" or "hex"`);
  const urls = chain?.lcdUrls ?? [];
  if (!Array.isArray(urls) || urls.length === 0) throw new Error(`chain ${chain?.key}: lcdUrls must list at least one LCD URL`);
  return { key: chain.key, denom, decimals, format, hrp: chain.bech32Prefix ?? null, urls, staking: chain.staking === "cosmos", pageLimit: chain.pageLimit ?? LCD_PAGE_LIMIT, symbol: chain.symbol ?? chain.asset?.symbol ?? denom, name: chain.name, modules: (chain.moduleAccounts ?? []).map((m) => m.name) };
}

/** Why a saved scan state cannot be resumed, or null when it can. */
export function resumeProblem(resume, { denom, chain = null }) {
  if (resume === null || typeof resume !== "object" || Array.isArray(resume)) return "checkpoint is malformed";
  if (resume.version !== COSMOS_SCAN_STATE_VERSION) return `unknown checkpoint version ${resume.version}`;
  if (chain !== null && resume.chain !== chain) return `saved for chain ${resume.chain}, not ${chain}`;
  if (resume.denom !== denom) return `saved for denom ${resume.denom}, not ${denom}`;
  if (resume.complete !== undefined) return "a finished state is not reused";
  if (typeof resume.timestamp !== "string" || !Number.isFinite(Date.parse(resume.timestamp))) return "checkpoint has no valid timestamp";
  const owners = resume.open?.owners;
  if (typeof resume.ranges !== "object" || resume.ranges === null || !owners || !Array.isArray(owners.rows)) return "checkpoint is malformed";
  if (owners.key !== null && typeof owners.key !== "string") return "checkpoint is malformed";
  if (resume.height !== null && resume.height !== undefined && !Number.isSafeInteger(resume.height)) return "checkpoint height is not an integer";
  if (resume.pinned && !Number.isSafeInteger(resume.height)) return "pinned checkpoint has no height";
  if (!owners.rows.every((row) => Array.isArray(row) && row.length === 2 && typeof row[0] === "string" && /^[1-9]\d*$/.test(String(row[1])))) return "checkpoint rows are malformed";
  return null;
}

/** { height, time, hash } of the newest block. */
export async function readHead(client) {
  const reply = await client.getJson("/cosmos/base/tendermint/v1beta1/blocks/latest");
  const header = reply.block?.header;
  const height = Number(header?.height);
  if (!Number.isSafeInteger(height) || height < 1) throw new Error("the node's latest block has no height");
  return { height, time: header.time ?? null, hash: reply.block_id?.hash ?? null };
}

/**
 * True when a node serves a query at `height` and echoes that height. Never throws: any failure means "live". The client
 * itself refuses (and fails over from) any reply to a pinned request that does not echo the pinned height, so the
 * probe is the same check every later page goes through.
 */
export async function probePin(client, { height, denom }) {
  try {
    await client.request(SUPPLY_PATH(denom), { headers: { [HEIGHT_HEADER]: String(height) }, attempts: 2 });
    return true;
  } catch {
    return false;
  }
}

/** Throws when the owner list and supply differ by more than the snapshot allows. */
export function checkSupply({ listedRaw, supplyRaw, pinned, tolerancePpm = LIVE_SUPPLY_TOLERANCE_PPM }) {
  const diff = listedRaw > supplyRaw ? listedRaw - supplyRaw : supplyRaw - listedRaw;
  const allowed = pinned ? 0n : (supplyRaw * BigInt(tolerancePpm)) / 1_000_000n;
  if (diff > allowed) {
    throw new Error(`owner balances sum to ${listedRaw}, supply is ${supplyRaw} (difference ${diff}, allowed ${allowed}${pinned ? ", pinned snapshot" : ", live snapshot"})`);
  }
  return { diffRaw: supplyRaw - listedRaw, allowedRaw: allowed };
}

/**
 * Pages every owner of `denom`. Rows with a zero balance are skipped; an address seen twice throws (key paging
 * never repeats a row, so a repeat means the node paged wrongly). Returns { rows: Map<address, bigint>, pages }.
 */
export async function crawlOwners(client, { denom, normalize, pageLimit = LCD_PAGE_LIMIT, headers = {}, resume = null, onProgress = null, log = () => {}, snapshot = {} }) {
  const seen = new Set();
  const list = [];
  let key = null;
  if (resume) {
    for (const [address, amount] of resume.open.owners.rows) {
      seen.add(address);
      list.push([address, amount]);
    }
    key = resume.open.owners.key;
  }
  let pages = 0;
  for await (const page of client.pages(`/cosmos/bank/v1beta1/denom_owners/${encodeURIComponent(denom)}`, { key, limit: pageLimit, field: "denom_owners", headers })) {
    pages += 1;
    for (const owner of page.items) {
      const address = normalize(owner.address);
      if (address === null) throw new Error(`denom_owners returned ${JSON.stringify(owner.address)}, which is not a valid address`);
      if (owner.balance?.denom !== undefined && owner.balance.denom !== denom) throw new Error(`denom_owners/${denom} returned a ${owner.balance.denom} balance for ${address}`);
      const amount = BigInt(owner.balance?.amount ?? "0");
      if (amount < 0n) throw new Error(`denom_owners returned a negative balance for ${address}`);
      if (amount === 0n) continue;
      if (seen.has(address)) throw new Error(`denom_owners listed ${address} twice (page ${pages} after key ${page.key ?? "start"})`);
      seen.add(address);
      list.push([address, amount.toString()]);
    }
    if (page.nextKey) onProgress?.({ ...snapshot, ranges: {}, open: { owners: { key: page.nextKey, rows: list } } });
    if (pages % 50 === 0) log(`owners: ${list.length} accounts after ${pages} pages`);
  }
  return { rows: new Map(list.map(([address, amount]) => [address, BigInt(amount)])), pages };
}

/**
 * The whole snapshot for one chain: owners, supply gate, staking attribution. Returns the pieces pull-holders-rpc
 * reads from any non-EVM scan (balances, tokenTotals, checkpointData, tokenAccountOwners, meta) plus `positions`.
 * opts: { client, normalize, resume, onProgress, now (Date factory), logger }.
 */
export async function scanSnapshot(cfg, opts) {
  const { client, normalize, onProgress = null, now = () => new Date(), logger = console } = opts;
  let { resume = null } = opts;
  if (resume) {
    let problem;
    try {
      problem = resumeProblem(resume, { denom: cfg.denom, chain: cfg.key });
    } catch (error) {
      problem = `unusable (${error.message})`;
    }
    if (problem) {
      logger.warn?.(`  ${cfg.key}: ignoring saved scan state (${problem}); starting a fresh scan.`);
      resume = null;
    }
  }
  const log = (line) => logger.log?.(`  ${cfg.key}: ${line}`);
  if (resume && now().getTime() - Date.parse(resume.timestamp) > RESUME_MAX_AGE_MS) {
    logger.warn?.(`  ${cfg.key}: saved scan state from ${resume.timestamp} is older than ${RESUME_MAX_AGE_MS / 3_600_000} h; starting a fresh scan.`);
    resume = null;
  }
  let snapshot;
  if (resume) {
    snapshot = { version: COSMOS_SCAN_STATE_VERSION, chain: cfg.key, denom: cfg.denom, timestamp: resume.timestamp, height: resume.height ?? null, pinned: Boolean(resume.pinned), headTime: resume.headTime ?? null };
    log(`resuming the crawl of ${resume.height ?? "a live snapshot"} with ${resume.open.owners.rows.length} accounts saved`);
  } else {
    const head = await readHead(client);
    // One block behind the head: every node of a failover list has it, and a node that ignores the header answers
    // with the head height, which the probe then sees is not the height it asked for.
    const pinHeight = head.height - 1;
    const pinned = pinHeight >= 1 && (await probePin(client, { height: pinHeight, denom: cfg.denom }));
    snapshot = { version: COSMOS_SCAN_STATE_VERSION, chain: cfg.key, denom: cfg.denom, timestamp: now().toISOString(), height: pinned ? pinHeight : head.height, pinned, headTime: head.time };
    if (pinned) log(`pinned to height ${pinHeight}`);
    else logger.warn?.(`  ${cfg.key}: WARNING no LCD serves ${HEIGHT_HEADER} (a pinned query must echo its height): this is a LIVE snapshot at about height ${head.height}; balances move while it is read, so the supply check allows ${LIVE_SUPPLY_TOLERANCE_PPM} ppm of drift.`);
  }
  const headers = snapshot.pinned ? { [HEIGHT_HEADER]: String(snapshot.height) } : {};

  const { rows, pages } = await crawlOwners(client, { denom: cfg.denom, normalize, pageLimit: cfg.pageLimit, headers, resume, onProgress, log, snapshot });
  const bankTotal = [...rows.values()].reduce((sum, v) => sum + v, 0n);
  const supplyRaw = BigInt((await client.getJson(SUPPLY_PATH(cfg.denom), { headers })).amount?.amount);
  const gate = checkSupply({ listedRaw: bankTotal, supplyRaw, pinned: snapshot.pinned });
  log(`${rows.size} accounts hold ${bankTotal} ${cfg.denom} (supply ${supplyRaw}, ${pages} pages)`);

  const moduleAddress = (name) => moduleAccountAddress(name, { format: cfg.format, hrp: cfg.hrp });
  const moduleAccounts = [...MODULE_ACCOUNT_NAMES, ...cfg.modules].map((name) => ({ name, address: moduleAddress(name), balanceRaw: rows.get(moduleAddress(name)) ?? 0n }));

  let stake = null;
  const positions = { bonded: new Map(), unbonding: new Map() };
  if (cfg.staking) {
    const collected = await collectStake(client, { denom: cfg.denom, normalize, headers, pageLimit: cfg.pageLimit, log });
    const tolerancePpm = snapshot.pinned ? 0 : LIVE_STAKE_TOLERANCE_PPM;
    const attributed = attributeStake(rows, collected.claims, { poolAddresses: { [BONDED_POOL]: moduleAddress(BONDED_POOL), [NOT_BONDED_POOL]: moduleAddress(NOT_BONDED_POOL) }, tolerancePpm });
    for (const kind of Object.keys(positions)) positions[kind] = attributed.positions[kind];
    stake = { validators: collected.validators, delegations: collected.delegations, unbondingEntries: collected.unbondingEntries, pools: attributed.pools };
    log(`staking: ${positions.bonded.size} delegators and ${positions.unbonding.size} unbonding accounts moved off the pool accounts`);
  }
  const heldRaw = [...rows.values()].reduce((sum, v) => sum + v, 0n);
  if (heldRaw !== bankTotal) throw new Error(`staking attribution changed the total from ${bankTotal} to ${heldRaw}`);

  const balances = new Map([...rows].map(([address, raw]) => [address, rawToNumber(raw, cfg.decimals)]));
  const supplyHuman = rawToNumber(supplyRaw, cfg.decimals);
  const meta = { symbol: cfg.symbol, name: cfg.name ?? cfg.symbol, decimals: cfg.decimals, supplyRaw, supply: supplyHuman };
  return {
    chainKey: cfg.key,
    balances,
    positions,
    meta,
    tokenTotals: { legacy: supplyHuman, v3: 0, retiredLegacy: 0, strandedInUpgrade: 0 },
    checkpointData: {
      vm: "cosmos",
      ...(snapshot.height !== null ? { lastBlock: snapshot.height } : {}),
      denom: cfg.denom,
      decimals: cfg.decimals,
      pinned: snapshot.pinned,
      ...(snapshot.pinned ? {} : { warnings: [`live snapshot: no LCD served ${HEIGHT_HEADER}; supply drift allowed up to ${LIVE_SUPPLY_TOLERANCE_PPM} ppm`] }),
      holders: balances.size,
      heldRawTotal: heldRaw.toString(),
      supplyRaw: supplyRaw.toString(),
      // Supply outside every row: 0 when pinned, the live drift otherwise (reconcile-supply.js reads it into residualParts.unlisted).
      unlistedRawTotal: gate.diffRaw.toString(),
      supplyToleranceRaw: gate.allowedRaw.toString(),
      pages,
      moduleAccounts: moduleAccounts.map((m) => ({ name: m.name, address: m.address, bankBalanceRaw: m.balanceRaw.toString(), afterAttributionRaw: (rows.get(m.address) ?? 0n).toString() })),
      ...(stake
        ? {
            staking: {
              validators: stake.validators,
              delegations: stake.delegations,
              unbondingEntries: stake.unbondingEntries,
              bondedRawTotal: [...positions.bonded.values()].reduce((s, v) => s + v, 0n).toString(),
              unbondingRawTotal: [...positions.unbonding.values()].reduce((s, v) => s + v, 0n).toString(),
              pools: Object.fromEntries(Object.entries(stake.pools).map(([name, p]) => [name, { address: p.address, claimedRaw: p.claimedRaw.toString(), attributedRaw: p.attributedRaw.toString(), residualRaw: p.residualRaw.toString(), scaled: p.scaled }])),
            },
          }
        : {}),
      snapshotAt: snapshot.headTime ?? snapshot.timestamp,
      scannedAt: now().toISOString(),
      requestStats: client.stats(),
    },
    tokenAccountOwners: new Map(),
  };
}
