/**
 * The Cosmos bank ledger behind the ledger adapter contract (scripts/lib/adapter/contract.js).
 *
 * A Cosmos LCD is read live: there is no past state to list (pastReadable false), no per-day change feed
 * (changeSource "none": the caller diffs two full lists, and `changes` here is always empty), and `settledEnd`
 * is the head block at the time of the call. The owner list is one key-paged sequence that cannot be split by
 * range (the page key is opaque), so `ranges` returns one range whatever `n` is.
 *
 * fullList serves the bank balances as the chain holds them. Staking positions are the delegations and
 * unbonding entries (kinds "bonded" and "unbonding", stake.js); the pool accounts that custody them are still
 * listed in the owner list, so a reader that wants one total per holder moves the claims off the pools
 * (stake.js attributeStake), exactly as the holder scan does.
 *
 * Page tokens carry the running row count and sum: "<count>.<sum>.<pageKey>" for owners, "<offset>.<sum>" for positions.
 */
import { chainExplorerUrl } from "../chainAdapters.js";
import { makeCursor, RESUME_REJECTED } from "../adapter/contract.js";
import { normalizeCosmosAddress } from "./address.js";
import { readHead } from "./scan.js";
import { collectStake, POSITION_KINDS } from "./stake.js";

const POSITION_ACCOUNT_ORDER = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

function parseOwnersToken(token) {
  const m = /^(\d+)\.(\d+)\.(.+)$/.exec(String(token));
  if (!m) throw Object.assign(new Error(`bad page token ${String(token)}`), { code: RESUME_REJECTED });
  return { count: Number(m[1]), sum: BigInt(m[2]), key: m[3] };
}

function parsePositionToken(token) {
  const m = /^(\d+)\.(\d+)$/.exec(String(token));
  if (!m) throw Object.assign(new Error(`bad page token ${String(token)}`), { code: RESUME_REJECTED });
  return { offset: Number(m[1]), sum: BigInt(m[2]) };
}

/** @param {{ key: string, denom: string, decimals: number, format: string, hrp: string|null, staking: boolean, pageLimit: number }} cfg */
export function createCosmosLedger(cfg, { client }) {
  const accountOptions = { format: cfg.format, hrp: cfg.hrp };
  const normalize = (text) => normalizeCosmosAddress(text, accountOptions);
  let lastHead = null;
  const head = async () => {
    const block = await readHead(client);
    return (lastHead = makeCursor(block.height, block.hash ?? String(block.height)));
  };
  const emptyPage = () => ({ rows: [], transfers: [], count: 0, next: null, total: 0 });
  let stakeRows = null;

  async function ownersPage(page) {
    const token = page === null ? { count: 0, sum: 0n, key: null } : parseOwnersToken(page);
    const reply = await client.page(`/cosmos/bank/v1beta1/denom_owners/${encodeURIComponent(cfg.denom)}`, { key: token.key, limit: cfg.pageLimit, field: "denom_owners" });
    const rows = [];
    let sum = 0n;
    for (const owner of reply.items) {
      const account = normalize(owner.address);
      if (account === null) throw new Error(`denom_owners returned ${JSON.stringify(owner.address)}, which is not a valid address`);
      const balance = BigInt(owner.balance?.amount ?? "0");
      if (balance <= 0n) continue;
      rows.push({ account, balance });
      sum += balance;
    }
    const at = lastHead ?? (await head());
    const count = token.count + rows.length;
    const total = token.sum + sum;
    return { rows, count: rows.length, at, next: reply.nextKey ? `${count}.${total}.${reply.nextKey}` : null, ...(reply.nextKey ? {} : { total: count, sum: total }) };
  }

  async function positionRows(kind) {
    if (!POSITION_KINDS.includes(kind)) throw new TypeError(`unknown position kind ${String(kind)}`);
    const { claims } = await collectStake(client, { denom: cfg.denom, normalize, pageLimit: cfg.pageLimit });
    const merged = new Map();
    for (const claim of claims.filter((c) => c.kind === kind)) for (const [account, amount] of claim.amounts) merged.set(account, (merged.get(account) ?? 0n) + amount);
    return [...merged].sort(POSITION_ACCOUNT_ORDER);
  }

  return {
    family: "cosmos",
    capabilities: { pastReadable: false, changeSource: "none", listsTransfers: false, balanceMovesWithoutRecord: true, maxPageRows: cfg.pageLimit, nativeAsset: true, pinsToBlock: false },
    positionKinds: cfg.staking ? [...POSITION_KINDS] : [],
    normalizeAccount: (text) => normalize(text) ?? String(text).trim().toLowerCase(),
    isAccount: (text) => normalize(text) !== null,
    explorerUrl: (kind, id) => chainExplorerUrl({ key: cfg.key, vm: "cosmos" }, kind, id),

    async discover() {
      const [start, supply] = await Promise.all([head(), client.getJson(`/cosmos/bank/v1beta1/supply/by_denom?denom=${encodeURIComponent(cfg.denom)}`)]);
      return { decimals: cfg.decimals, supply: BigInt(supply.amount.amount), start };
    },

    // Live ledger: every day settles at the head block now.
    settledEnd: () => head(),

    changes: async () => emptyPage(),
    positionChanges: async () => emptyPage(),

    ranges(_asset, n) {
      if (!Number.isInteger(n) || n < 1) throw new RangeError(`ranges: n must be an integer of at least 1, got ${String(n)}`);
      return [{ from: null, to: null }];
    },

    async fullList(_asset, at, _range, page = null) {
      if (at !== "live") throw Object.assign(new Error("a cosmos LCD can only be listed live"), { code: "past-unreadable" });
      return ownersPage(page);
    },

    async positionsFull(_asset, kind, _range, page = null) {
      if (page === null || stakeRows === null || stakeRows.kind !== kind) stakeRows = { kind, rows: await positionRows(kind) };
      const token = page === null ? { offset: 0, sum: 0n } : parsePositionToken(page);
      const slice = stakeRows.rows.slice(token.offset, token.offset + cfg.pageLimit);
      const sum = token.sum + slice.reduce((s, [, amount]) => s + amount, 0n);
      const end = token.offset + slice.length;
      const last = end >= stakeRows.rows.length;
      return { rows: slice.map(([account, balance]) => ({ account, balance })), count: slice.length, at: lastHead ?? (await head()), next: last ? null : `${end}.${sum}`, ...(last ? { total: end, sum } : {}) };
    },
  };
}
