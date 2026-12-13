import { describe, expect, it } from "vitest";
import { moduleAccountAddress } from "./address.js";
import { encodeBech32 } from "./bech32.js";
import { cosmosProtocolAddresses, cosmosStakingPools } from "./flowConfig.js";
import { createLcdClient } from "./lcd.js";
import { cosmosLedgerTransfers, planLedgerResume, scanCosmosLedger } from "./ledgerSource.js";
import { createMockLcd } from "./mockLcd.js";
import { COSMOS_CHAIN_PRESETS } from "./presets.js";
import { emptyState, floorHeight, mergeEvents, planResume, pruneEvents, scanHash, scanSenderFlows, senderEvents } from "./senderScan.js";
import { COSMOS_REPORT_NOTES, fetchSenderBalances, labelEvents, outflowTotals, sampleTxs } from "./walletFlowsCosmos.js";

const addr = (i) => encodeBech32("cro", Uint8Array.from({ length: 20 }, (_, k) => (i * 31 + k) & 255));
const chain = COSMOS_CHAIN_PRESETS["cronos-pos"];
const SKIP = cosmosProtocolAddresses(chain);
const POOLS = [...cosmosStakingPools(chain)];
const FEE = moduleAccountAddress("fee_collector", { hrp: "cro" });
const DIST = moduleAccountAddress("distribution", { hrp: "cro" });
const DENOM = "basecro";
const T0 = Date.parse("2026-12-10T00:00:00Z") / 1000;

const transfer = (sender, recipient, amount) => ({ type: "transfer", attributes: [{ key: "recipient", value: recipient }, { key: "sender", value: sender }, { key: "amount", value: `${amount}${DENOM}` }] });
const tx = (hash, height, events, extra = {}) => ({ hash, height, code: 0, events, ...extra });
const clientOf = (mock) => createLcdClient({ urls: ["https://lcd.test"], fetch: mock.fetch, sleep: async () => {}, random: () => 0 });
// The mock serves tx_responses without a timestamp; add one derived from the height (1 s per height).
const withTime = (mock) => {
  const real = mock.fetch;
  mock.fetch = async (url, init) => {
    const res = await real(url, init);
    if (!/\/cosmos\/tx\/v1beta1\/txs\?/.test(url)) return res;
    const body = JSON.parse(await res.text());
    body.tx_responses = body.tx_responses.map((t) => ({ ...t, timestamp: new Date((T0 + Number(t.height)) * 1000).toISOString() }));
    return { ...res, text: async () => JSON.stringify(body) };
  };
  return mock;
};

const TREASURY = addr(1);
const TEAM = addr(2);
const CEX = addr(3);
const stranger = addr(9);
const senders = [TREASURY, TEAM].sort();

const chainTxs = [
  tx("A", 100, [transfer(TREASURY, CEX, 1_000), transfer(TREASURY, FEE, 40)]), // sale + fee
  tx("B", 150, [transfer(TREASURY, TEAM, 300)]), // internal
  tx("C", 160, [transfer(DIST, TREASURY, 7)]), // reward leg
  tx("D", 170, [transfer(stranger, TREASURY, 55)]), // inbound
  tx("E", 190, [transfer(TEAM, POOLS[0], 80)]), // delegation
];

describe("senderEvents", () => {
  it("emits outbound and inbound transfers of the account, skips fee and reward legs, and failed txs", () => {
    const row = (t) => ({ txhash: t.hash, height: String(t.height), code: t.code, events: t.events, timestamp: new Date((T0 + t.height) * 1000).toISOString() });
    const ev = (t, account) => senderEvents(row(t), { denom: DENOM, account, skip: SKIP });
    expect(ev(chainTxs[0], TREASURY).map((e) => [e.dir, e.d, e.raw])).toEqual([["out", CEX, "1000"]]);
    expect(ev(chainTxs[1], TREASURY).map((e) => [e.dir, e.d])).toEqual([["out", TEAM]]);
    expect(ev(chainTxs[1], TEAM).map((e) => [e.dir, e.d])).toEqual([["in", TREASURY]]);
    expect(ev(chainTxs[2], TREASURY)).toEqual([]);
    expect(ev(chainTxs[3], TREASURY)[0]).toMatchObject({ dir: "in", d: stranger, raw: "55", t: T0 + 170, h: 170 });
    expect(ev({ ...chainTxs[0], code: 5 }, TREASURY)).toEqual([]);
  });
});

describe("scanSenderFlows", () => {
  it("reads every sender in height chunks, resumes from cursors, and keeps a failed sender's cursor", async () => {
    const mock = withTime(createMockLcd({ txs: chainTxs }));
    const delivered = [];
    const res = await scanSenderFlows({ client: clientOf(mock), denom: DENOM, senders, cursors: {}, start: 50, through: 200, skip: SKIP, chunk: 60, logger: { warn() {} }, onProgress: async (p) => delivered.push(p) });
    expect(res.failed).toEqual([]);
    expect(res.cursors[TREASURY].until).toBe(200);
    expect(res.stats.chunks).toBe(6); // 150 heights in chunks of 60: 3 per sender
    const outs = res.events.filter((e) => e.dir === "out");
    expect(outs.map((e) => [e.w, e.d, e.raw]).sort()).toEqual([[TEAM, POOLS[0], "80"], [TREASURY, CEX, "1000"], [TREASURY, TEAM, "300"]].sort());
    const again = await scanSenderFlows({ client: clientOf(mock), denom: DENOM, senders, cursors: res.cursors, start: 50, through: 200, skip: SKIP, logger: { warn() {} } });
    expect(again.events).toEqual([]);

    const broken = createMockLcd({ txs: chainTxs });
    const real = broken.fetch;
    broken.fetch = async (url, init) => (url.includes(encodeURIComponent(`'${TEAM}'`)) ? { ok: false, status: 400, headers: { get: () => null }, text: async () => "bad" } : real(url, init));
    const partial = await scanSenderFlows({ client: clientOf(withTime(broken)), denom: DENOM, senders, cursors: {}, start: 50, through: 200, skip: SKIP, logger: { warn() {} } });
    expect(partial.failed.map((f) => f.account)).toEqual([TEAM]);
    expect(partial.cursors[TEAM].until).toBe(50);
  });
});

describe("state helpers", () => {
  it("rebuilds for another sender set, merges events once, prunes by time, and sizes the start height from the block rate", () => {
    const hash = scanHash(senders, SKIP);
    expect(scanHash([...senders].reverse(), SKIP)).toBe(hash);
    expect(scanHash(senders.slice(1), SKIP)).not.toBe(hash);
    const state = { ...emptyState({ hash, key: "cronos-pos" }), cursors: { [TREASURY]: { until: 10 } } };
    expect(planResume({ state, hash, key: "cronos-pos", floor: 5 }).rebuilt).toBe(false);
    expect(planResume({ state, hash, key: "cronos-pos", floor: 50 }).state.cursors[TREASURY]).toEqual({ until: 50 });
    expect(planResume({ state, hash: "other", key: "cronos-pos", floor: 5 }).reason).toMatch(/sender set/);
    expect(planResume({ state: null, hash, key: "cronos-pos", floor: 5 }).rebuilt).toBe(true);
    const e = { sig: "H:0", dir: "out", w: TREASURY, d: CEX, raw: "5", t: T0, h: 1 };
    expect(mergeEvents(mergeEvents(state, [e]), [e]).events).toHaveLength(1);
    expect(pruneEvents([{ ...e, t: T0 }, { ...e, sig: "X", t: T0 + 200 * 86_400 }], T0 + 200 * 86_400)).toHaveLength(1);
    // 6 s blocks: 90 days = 1,296,000 blocks, +10% margin.
    expect(floorHeight({ through: 5_000_000, days: 90, older: { height: 100, timestamp: 0 }, newer: { height: 200, timestamp: 600 } })).toBe(5_000_000 - Math.ceil(1_296_000 * 1.1));
  });
});

describe("report helpers", () => {
  const events = [
    { sig: "A:0", dir: "out", w: TREASURY, d: CEX, raw: "1000", t: T0 + 100, h: 100 },
    { sig: "B:0", dir: "out", w: TREASURY, d: TEAM, raw: "300", t: T0 + 150, h: 150 },
    { sig: "E:0", dir: "out", w: TEAM, d: POOLS[0], raw: "80", t: T0 + 190, h: 190 },
    { sig: "F:0", dir: "out", w: TEAM, d: stranger, raw: "20", t: T0 + 195, h: 195 },
  ];
  const roles = { wallets: new Set(senders), labels: new Map(), cex: new Map([[CEX, "Binance"]]), dex: new Set(), staking: new Set(POOLS) };

  it("labels by recipient and the kinds sum exactly to the total", () => {
    const labelled = labelEvents(events, roles);
    expect(labelled.map((e) => e.kind)).toEqual(["CEX", "internal", "staking", "unlabelled"]);
    expect(labelled[0].venue).toBe("Binance");
    const { total, byKind } = outflowTotals(labelled);
    expect(total).toBe(1400n);
    expect(byKind).toMatchObject({ CEX: 1000n, internal: 300n, staking: 80n, unlabelled: 20n });
    expect(() => outflowTotals([{ kind: "mystery", raw: "1", sig: "Z" }])).toThrow(/unknown outflow kind/);
  });

  it("links the largest sell-venue transactions per wallet and writes notes", () => {
    const urls = sampleTxs(labelEvents(events, roles), T0 + 200, (h) => `https://mintscan.io/crypto-org/txs/${h}`);
    expect(urls.get(TREASURY)).toEqual(["https://mintscan.io/crypto-org/txs/A"]);
    expect(COSMOS_REPORT_NOTES("CRO", 2, "2026-12-12T00:00:00.000Z").join(" ")).toMatch(/2 registry accounts hold no CRO/);
  });

  it("sums bank balance, delegations and unbonding entries into coin units", async () => {
    const mock = createMockLcd({ denom: DENOM, owners: [{ address: TREASURY, amount: 5 }] });
    const real = mock.fetch;
    mock.fetch = async (url, init) => {
      const { pathname } = new URL(url);
      const json = (body) => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) });
      if (pathname === `/cosmos/bank/v1beta1/balances/${TREASURY}/by_denom`) return json({ balance: { denom: DENOM, amount: "100000000" } });
      if (pathname === `/cosmos/staking/v1beta1/delegations/${TREASURY}`) return json({ delegation_responses: [{ balance: { denom: DENOM, amount: "250000000" } }, { balance: { denom: "other", amount: "9" } }], pagination: { next_key: null } });
      if (pathname === `/cosmos/staking/v1beta1/delegators/${TREASURY}/unbonding_delegations`) return json({ unbonding_responses: [{ entries: [{ balance: "50000000" }, { balance: "50000000" }] }], pagination: { next_key: null } });
      return real(url, init);
    };
    const balances = await fetchSenderBalances(clientOf(mock), { denom: DENOM, senders: [TREASURY], decimals: 8 });
    expect(balances.get(TREASURY)).toBe(4.5);
  });
});

describe("ledger source", () => {
  it("turns events into ledger transfers, dropping inbound copies of transfers between senders, and keeps hashes as tx hashes", () => {
    const events = [
      { sig: "A:0", dir: "out", w: TREASURY, d: CEX, raw: "100000000", t: T0, h: 1 },
      { sig: "B:0", dir: "out", w: TREASURY, d: TEAM, raw: "300", t: T0, h: 2 },
      { sig: "B:0", dir: "in", w: TEAM, d: TREASURY, raw: "300", t: T0, h: 2 },
      { sig: "D:0", dir: "in", w: TREASURY, d: stranger, raw: "55", t: T0, h: 3 },
    ];
    const transfers = cosmosLedgerTransfers(events, { chain: "cronos-pos", symbol: "CRO", senders, decimals: 8, denom: DENOM });
    expect(transfers.map((t) => [t.hash, t.from, t.to, t.amount])).toEqual([["A", TREASURY, CEX, 1], ["B", TREASURY, TEAM, 0.000003], ["D", stranger, TREASURY, 5.5e-7]]);
    expect(new Set(transfers.map((t) => t.uniqueId)).size).toBe(3);
  });

  it("resumes only for the same sender set and reports an incomplete scan as such", async () => {
    const hash = scanHash(senders, SKIP);
    expect(planLedgerResume({ checkpoint: { hash: "x", accounts: { a: { until: 1 } } }, hash, floor: 0 })).toEqual({ cursors: {}, rebuilt: true });
    expect(planLedgerResume({ checkpoint: { hash, accounts: { [TREASURY]: { until: 5 } } }, hash, floor: 10 }).cursors[TREASURY]).toEqual({ until: 10 });
    const mock = withTime(createMockLcd({ txs: chainTxs }));
    const nowSec = T0 + 200;
    const done = await scanCosmosLedger({ client: clientOf(mock), chain: "cronos-pos", symbol: "CRO", denom: DENOM, decimals: 8, senders, skip: SKIP, checkpoint: null, through: 200, floor: 50, nowSec, historyDays: 90, deadlineMs: Infinity, logger: { warn() {} } });
    expect(done.complete).toBe(true);
    expect(done.transfers.filter((t) => t.to === CEX)).toHaveLength(1);
    expect(done.cursor).toMatchObject({ hash, backlog: 0, through: 200 });
    let t = 0;
    const cut = await scanCosmosLedger({ client: clientOf(mock), chain: "cronos-pos", symbol: "CRO", denom: DENOM, decimals: 8, senders, skip: SKIP, checkpoint: null, through: 200, floor: 50, nowSec, historyDays: 90, deadlineMs: 1, logger: { warn() {} }, now: () => (t += 1) });
    expect(cut.complete).toBe(false);
    expect(cut.stats.streamsBehind).toBe(2);
  });
});
