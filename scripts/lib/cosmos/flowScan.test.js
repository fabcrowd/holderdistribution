import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyFlowEventsOnce, buildExchangeHistory, emptyFlowStore } from "../solana/flowFeeds.js";
import { moduleAccountAddress } from "./address.js";
import { encodeBech32 } from "./bech32.js";
import { createCosmosClock } from "./clock.js";
import { cosmosFlowAccounts, cosmosFlowAsOf, cosmosFlowChains, cosmosModuleAddresses, flowSetHash, planFlowResume, buildTierDays, resolveDayEnds } from "./flowConfig.js";
import { classifyCosmosTx, FLOW_CLASSIFIER_VERSION, readAccountWindow, scanCosmosFlows, transfersOf } from "./flowScan.js";
import { createLcdClient } from "./lcd.js";
import { createMockLcd } from "./mockLcd.js";
import { COSMOS_CHAIN_PRESETS } from "./presets.js";

const addr = (i) => encodeBech32("cro", Uint8Array.from({ length: 20 }, (_, k) => (i * 29 + k) & 255));
const chain = COSMOS_CHAIN_PRESETS["cronos-pos"];
const MODULES = cosmosModuleAddresses(chain);
const FEE_COLLECTOR = moduleAccountAddress("fee_collector", { hrp: "cro" });
const BONDED = moduleAccountAddress("bonded_tokens_pool", { hrp: "cro" });
const DENOM = "basecro";

const transfer = (sender, recipient, amount, denom = DENOM) => ({
  type: "transfer",
  attributes: [{ key: "recipient", value: recipient }, { key: "sender", value: sender }, { key: "amount", value: `${amount}${denom}` }],
});
const tx = (hash, height, events, code = 0) => ({ hash, height, code, events });
const clientOf = (mock) => createLcdClient({ urls: ["https://lcd.test"], fetch: mock.fetch, sleep: async () => {}, random: () => 0 });

const BINANCE = addr(1);
const KRAKEN = addr(2);
const BINANCE_2 = addr(3);
const alice = addr(10);
const bob = addr(11);
const accounts = [{ id: BINANCE, exchange: "Binance" }, { id: KRAKEN, exchange: "Kraken" }, { id: BINANCE_2, exchange: "Binance" }];
const roles = { cex: new Map(accounts.map((a) => [a.id, a.exchange])) };

describe("transfersOf", () => {
  it("reads recipient/sender/amount triplets of our denom only, one per transfer, multi-coin amounts split", () => {
    const events = [
      transfer(alice, BINANCE, 500),
      transfer(alice, bob, 7, "uatom"),
      { type: "transfer", attributes: [{ key: "recipient", value: bob }, { key: "sender", value: alice }, { key: "amount", value: "9basecro,4uatom" }, { key: "recipient", value: KRAKEN }, { key: "sender", value: alice }, { key: "amount", value: "11basecro" }] },
      { type: "message", attributes: [{ key: "sender", value: alice }] },
    ];
    expect(transfersOf({ events }, DENOM).map((t) => [t.sender, t.recipient, t.raw])).toEqual([
      [alice, BINANCE, 500n],
      [alice, bob, 9n],
      [alice, KRAKEN, 11n],
    ]);
  });
});

describe("classifyCosmosTx", () => {
  const run = (events, owner, code = 0) => classifyCosmosTx({ txhash: "H1", code, events }, { denom: DENOM, owner, roles, modules: MODULES });

  it("a deposit is cexIn for the receiving exchange with the sender as counterparty, a withdrawal is cexOut", () => {
    expect(run([transfer(alice, BINANCE, 500)], BINANCE).events).toEqual([{ kind: "cexIn", venue: "Binance", counterparty: alice, raw: "500", signature: "H1:0" }]);
    expect(run([transfer(KRAKEN, bob, 40)], KRAKEN).events).toEqual([{ kind: "cexOut", venue: "Kraken", counterparty: bob, raw: "40", signature: "H1:0" }]);
  });

  it("a transfer between two accounts of one exchange is internal; between two exchanges it is a withdrawal and a deposit, counted once by the lower account", () => {
    const events = [transfer(BINANCE, BINANCE_2, 30)];
    const [low, high] = [BINANCE, BINANCE_2].sort();
    expect(run(events, low).events.map((e) => e.kind)).toEqual(["internal"]);
    expect(run(events, high).events).toEqual([]);
    const cross = [transfer(BINANCE, KRAKEN, 70)];
    const owner = [BINANCE, KRAKEN].sort()[0];
    const other = owner === BINANCE ? KRAKEN : BINANCE;
    expect(run(cross, owner).events.map((e) => [e.kind, e.venue])).toEqual([["cexOut", "Binance"], ["cexIn", "Kraken"]]);
    expect(run(cross, other).events).toEqual([]);
  });

  it("fees, rewards and staking moves with a module account are not exchange flows, and failed txs have none", () => {
    const events = [transfer(BINANCE, FEE_COLLECTOR, 3156), transfer(BONDED, BINANCE, 90), transfer(BINANCE, BONDED, 10)];
    const { events: found, audit } = run(events, BINANCE);
    expect(found).toEqual([]);
    expect(audit).toEqual({ transfers: 3, moduleTransfers: 3 });
    expect(run([transfer(alice, BINANCE, 5)], BINANCE, 5).events).toEqual([]);
  });

  it("ignores transfers that do not touch a labelled account", () => {
    expect(run([transfer(alice, bob, 5)], BINANCE).events).toEqual([]);
  });
});

describe("readAccountWindow", () => {
  const txs = [
    tx("A", 100, [transfer(alice, BINANCE, 1)]),
    tx("B", 105, [transfer(BINANCE, bob, 2)]),
    tx("SELF", 106, [transfer(BINANCE, BINANCE, 3)]),
    tx("OUT", 300, [transfer(alice, BINANCE, 9)]),
  ];

  it("returns each transaction of the height window once, whichever direction found it, across pages", async () => {
    const many = Array.from({ length: 230 }, (_, i) => tx(`T${i}`, 110, [transfer(alice, BINANCE, 1)]));
    const mock = createMockLcd({ txs: [...txs, ...many] });
    const got = await readAccountWindow(clientOf(mock), BINANCE, 100, 200);
    expect(got.map((t) => t.txhash).sort()).toEqual(["A", "B", "SELF", ...many.map((t) => t.hash)].sort());
    expect(mock.calls.some((c) => /page=3/.test(c.query))).toBe(true);
  });

  it("fails rather than keep a short read when the node returns fewer rows than its own total", async () => {
    const mock = createMockLcd({ txs });
    const real = mock.fetch;
    mock.fetch = async (url, init) => {
      const res = await real(url, init);
      if (!/\/txs\?/.test(url)) return res;
      const body = JSON.parse(await res.text());
      body.total = String(Number(body.total) + 5);
      return { ...res, text: async () => JSON.stringify(body) };
    };
    await expect(readAccountWindow(clientOf(mock), BINANCE, 100, 200)).rejects.toThrow(/ended at \d+ of \d+/);
  });

  describe("tx search form", () => {
    const formOf = (call) => (/[?&]events=/.test(call.query) ? "events" : "query");
    const want = ["A", "B", "SELF"];

    it("a chain that prefers the events form reads it first and never sends the query form", async () => {
      const mock = createMockLcd({ txs, txForms: ["events"] });
      const got = await readAccountWindow(clientOf(mock), BINANCE, 100, 200, { txSearch: "events" });
      expect(got.map((t) => t.txhash).sort()).toEqual(want);
      expect(new Set(mock.calls.filter((c) => /\/txs$/.test(c.path)).map(formOf))).toEqual(new Set(["events"]));
    });

    it("sends the repeated events parameters with the account condition and both height bounds", async () => {
      const mock = createMockLcd({ txs, txForms: ["events"] });
      await readAccountWindow(clientOf(mock), BINANCE, 100, 200, { txSearch: "events" });
      const params = new URL(mock.calls.find((c) => /\/txs$/.test(c.path)).url).searchParams;
      expect(params.getAll("events")).toEqual([`transfer.recipient='${BINANCE}'`, "tx.height>=100", "tx.height<=200"]);
      expect(params.has("query")).toBe(false);
    });

    it("falls back to the other form when the node refuses the preferred one, and remembers what worked for that client", async () => {
      const mock = createMockLcd({ txs, txForms: ["events"] });
      const client = clientOf(mock);
      const got = await readAccountWindow(client, BINANCE, 100, 200); // no preference: "query" is refused (400)
      expect(got.map((t) => t.txhash).sort()).toEqual(want);
      const afterFirst = mock.calls.length;
      await readAccountWindow(client, BINANCE, 100, 200);
      const second = mock.calls.slice(afterFirst).filter((c) => /\/txs$/.test(c.path));
      expect(second.length).toBeGreaterThan(0);
      expect(new Set(second.map(formOf))).toEqual(new Set(["events"]));
    });

    it("keeps the query form for a chain that never needed the other (the default)", async () => {
      const mock = createMockLcd({ txs, txForms: ["query"] });
      await readAccountWindow(clientOf(mock), BINANCE, 100, 200);
      expect(new Set(mock.calls.filter((c) => /\/txs$/.test(c.path)).map(formOf))).toEqual(new Set(["query"]));
    });

    it("a refusal of both forms is an error, not an empty read; a transient failure is not taken for a refusal", async () => {
      await expect(readAccountWindow(clientOf(createMockLcd({ txs, txForms: [] })), BINANCE, 100, 200)).rejects.toThrow(/400/);
      const flaky = createMockLcd({ txs, fail: (p) => (p === "/cosmos/tx/v1beta1/txs" ? 500 : null) });
      const client = createLcdClient({ urls: ["https://lcd.test"], fetch: flaky.fetch, sleep: async () => {}, random: () => 0, maxAttempts: 2 });
      await expect(readAccountWindow(client, BINANCE, 100, 200)).rejects.toThrow(/500/);
      expect(new Set(flaky.calls.map(formOf))).toEqual(new Set(["query"]));
    });

    it("an SDK 0.46 node answering the events form with its 500 'query cannot be empty' falls back to the query form", async () => {
      const mock = createMockLcd({ txs });
      const real = mock.fetch;
      mock.fetch = async (url, init) => (/[?&]events=/.test(url) ? { ok: false, status: 500, headers: { get: () => null }, text: async () => '{"code":13,"message":"query cannot be empty","details":[]}' } : real(url, init));
      const got = await readAccountWindow(clientOf(mock), BINANCE, 100, 200, { txSearch: "events" });
      expect(got.map((t) => t.txhash).sort()).toEqual(want);
    });

    it("cronos-pos keeps the query form: its preset names no events preference", () => {
      expect(COSMOS_CHAIN_PRESETS["cronos-pos"].txSearch).toBeUndefined();
      expect(COSMOS_CHAIN_PRESETS.kava.txSearch).toBe("events");
    });
  });
});

describe("scanCosmosFlows", () => {
  const dayEnds = [{ date: "2026-12-01", block: 199 }, { date: "2026-12-02", block: 299 }];
  const chainTxs = [
    tx("D1", 120, [transfer(alice, BINANCE, 1_000)]), // day 1 deposit
    tx("W1", 130, [transfer(KRAKEN, bob, 400), transfer(alice, FEE_COLLECTOR, 5)]),
    tx("X1", 140, [transfer(BINANCE, KRAKEN, 250)]), // cross-exchange
    tx("D2", 250, [transfer(bob, BINANCE, 600)]), // day 2 deposit
    tx("I2", 260, [transfer(BINANCE, BINANCE_2, 20)]), // internal
  ];
  const run = async (extra = {}) => {
    const mock = createMockLcd({ txs: chainTxs });
    const delivered = [];
    const res = await scanCosmosFlows({ client: clientOf(mock), denom: DENOM, accounts, cursors: {}, start: 99, dayEnds, modules: MODULES, logger: { warn() {} }, onProgress: async (p) => delivered.push(p), ...extra });
    return { res, mock, delivered };
  };

  it("builds exact day sums per venue with every transfer counted once", async () => {
    const { res } = await run();
    const store = emptyFlowStore();
    applyFlowEventsOnce(store, "cronos-pos", res.events.map((e) => ({ ...e })));
    const days = store.chains["cronos-pos"].days;
    expect(days["2026-12-01"].totals).toEqual({ cexIn: "1250", cexOut: "650" });
    expect(days["2026-12-01"].byExchange).toEqual({ Binance: { cexIn: "1000", cexOut: "250" }, Kraken: { cexOut: "400", cexIn: "250" } });
    expect(days["2026-12-02"].totals).toEqual({ cexIn: "600", internal: "20" });
    expect(res.stats.moduleTransfers).toBe(0); // the fee leg belongs to alice, not to a labelled account
    const history = buildExchangeHistory(store, { decimals: { "cronos-pos": 0 } });
    expect(history.map((r) => [r.date, r.in, r.out, r.net])).toEqual([["2026-12-01", 1250, 650, 600], ["2026-12-02", 600, 0, 600]]);
    expect(res.cursors[BINANCE].until).toBe(299);
  });

  it("resumes from the cursors: a second run with them reads nothing new and a first day done is not read again", async () => {
    const first = await run({ dayEnds: [dayEnds[0]] });
    expect(first.res.cursors[BINANCE].until).toBe(199);
    const second = await run({ cursors: first.res.cursors });
    expect(second.res.events.every((e) => e.date === "2026-12-02")).toBe(true);
    expect(second.mock.calls.every((c) => !/tx\.height%3E%3D100/.test(c.query) && !/tx\.height>=100/.test(decodeURIComponent(c.query)))).toBe(true);
  });

  it("a failed window keeps the cursor, is reported, and later accounts still run", async () => {
    const mock = createMockLcd({ txs: chainTxs, fail: (p, _i) => null });
    const real = mock.fetch;
    mock.fetch = async (url, init) => (url.includes(encodeURIComponent(`'${KRAKEN}'`)) ? { ok: false, status: 400, headers: { get: () => null }, text: async () => "bad" } : real(url, init));
    const res = await scanCosmosFlows({ client: clientOf(mock), denom: DENOM, accounts, cursors: {}, start: 99, dayEnds, modules: MODULES, logger: { warn() {} } });
    expect(res.failed.map((f) => f.account)).toEqual([KRAKEN]);
    expect(res.cursors[KRAKEN].until).toBe(99);
    expect(res.cursors[BINANCE].until).toBe(299);
  });

  it("stops cleanly at the time budget and reports it", async () => {
    let t = 0;
    const { res } = await run({ deadlineMs: 2, now: () => (t += 1) });
    expect(res.timedOut).toBe(true);
  });
});

describe("cosmos clock", () => {
  it("finds the first height at or after a UTC instant by galloping back from the head, exactly at the day boundary", async () => {
    // head 100000 at 2026-12-13T00:00:00Z, 6 s per block: the midnight of 12-12 is 14400 blocks back (86400 / 6).
    const mock = createMockLcd({ blockSeconds: 6, height: 100_000, blockTime: "2026-12-13T00:00:00Z" });
    const clock = createCosmosClock(clientOf(mock));
    expect(await clock.firstAtOrAfter(Date.parse("2026-12-12T00:00:00Z") / 1000)).toBe(100_000 - 14_400);
    expect(await clock.firstAtOrAfter(Date.parse("2026-12-12T00:00:01Z") / 1000)).toBe(100_000 - 14_400 + 1);
    expect(mock.calls.length).toBeLessThan(60);
  });

  it("returns null when the head is still before the instant, and throws when the node has pruned the needed heights", async () => {
    const mock = createMockLcd({ blockSeconds: 6, height: 100_000, blockTime: "2026-12-13T00:00:00Z", lowestBlock: 95_000 });
    const clock = createCosmosClock(clientOf(mock));
    expect(await clock.firstAtOrAfter(Date.parse("2026-12-14T00:00:00Z") / 1000)).toBeNull();
    await expect(clock.firstAtOrAfter(Date.parse("2026-12-12T00:00:00Z") / 1000)).rejects.toThrow(/longer history/);
  });
});

describe("flow config", () => {
  let dir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "cosmos-flow-config-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const projectWith = (wallets) => {
    const file = path.join(dir, "cex.json");
    fs.writeFileSync(file, JSON.stringify({ wallets }));
    return { slug: "cro", dataDir: "public/data/cro", config: { classification: { cexWallets: file } } };
  };

  it("lists cosmos chains with decimals and denom, and refuses a hex-stored chain whose flows are not bank events", () => {
    expect(cosmosFlowChains({ chains: [chain, { key: "ethereum", vm: "evm" }] }).map((c) => [c.key, c.decimals, c.denom])).toEqual([["cronos-pos", 8, "basecro"]]);
    expect(cosmosFlowChains({ chains: [{ key: "ethereum", vm: "evm" }] })).toEqual([]);
    expect(() => cosmosFlowChains({ chains: [COSMOS_CHAIN_PRESETS.cronos] })).toThrow(/no flow source yet/);
  });

  it("keeps config order, normalized addresses and labels; refuses a bad address or an account under two exchanges", () => {
    expect(cosmosFlowAccounts(projectWith([{ address: BINANCE.toUpperCase().toLowerCase(), label: "Binance" }, { address: KRAKEN, walletName: "Kraken" }]), chain)).toEqual([{ id: BINANCE, exchange: "Binance" }, { id: KRAKEN, exchange: "Kraken" }]);
    expect(() => cosmosFlowAccounts(projectWith([{ address: "0.0.1234", label: "X" }]), chain)).toThrow(/not a cro account/);
    expect(() => cosmosFlowAccounts(projectWith([{ address: BINANCE, label: "A" }, { address: BINANCE, label: "B" }]), chain)).toThrow(/listed under/);
  });

  it("stamps a day only for a complete scan of the current account set", () => {
    const setHash = flowSetHash(accounts);
    const state = { complete: true, throughDate: "2026-12-12", throughBlock: 500, setHash };
    expect(cosmosFlowAsOf(state, "cronos-pos", setHash)).toEqual({ date: "2026-12-12", blocks: { "cronos-pos": 500 }, settled: true });
    expect(cosmosFlowAsOf({ ...state, complete: false }, "cronos-pos", setHash).settled).toBe(false);
    expect(cosmosFlowAsOf(state, "cronos-pos", "other").settled).toBe(false);
    expect(flowSetHash([...accounts].reverse())).toBe(setHash);
    expect(flowSetHash(accounts.slice(1))).not.toBe(setHash);
    expect(FLOW_CLASSIFIER_VERSION).toBe(1);
  });

  it("rebuilds a chain's scan when the floor, the account set or the store changes, and keeps other chains", () => {
    const store = { schema: 1, chains: { "cronos-pos": { days: {} }, other: { days: { d: 1 } } } };
    const prev = { since: "2026-12-01", setHash: flowSetHash(accounts) };
    expect(planFlowResume({ prev, store, since: "2026-12-01", accounts, key: "cronos-pos" }).reason).toBeNull();
    expect(planFlowResume({ prev, store, since: "2026-12-02", accounts, key: "cronos-pos" }).reason).toMatch(/floor/);
    expect(planFlowResume({ prev, store, since: "2026-12-01", accounts: accounts.slice(1), key: "cronos-pos" }).reason).toMatch(/set/);
    const rebuilt = planFlowResume({ prev, store: null, since: "2026-12-01", accounts, key: "cronos-pos" });
    expect(rebuilt.reason).toMatch(/missing/);
    expect(rebuilt.prev).toBeNull();
    const kept = planFlowResume({ prev, store, since: "2026-12-02", accounts, key: "cronos-pos" });
    expect(Object.keys(kept.store.chains)).toEqual(["other"]);
  });

  it("puts counterparties without a tier and every untiered day in the unattributed bucket", () => {
    const store = emptyFlowStore();
    applyFlowEventsOnce(store, "cronos-pos", [
      { kind: "cexIn", venue: "Binance", counterparty: alice, raw: "300", date: "2026-12-01", signature: "a" },
      { kind: "cexIn", venue: "Binance", counterparty: bob, raw: "100", date: "2026-12-01", signature: "b" },
    ]);
    const days = buildTierDays(store, { decimals: { "cronos-pos": 0 }, tierAt: () => new Map([[alice, "whale"]]) });
    expect(Object.keys(days.get("2026-12-01")).sort()).toEqual(["unattributed", "whale"]);
    expect(days.get("2026-12-01").whale.cex).toBe(300);
    expect(days.get("2026-12-01").unattributed.cex).toBe(100);
  });

  it("resolves each day's last height from clock cutoffs, saving them to date-blocks.json", async () => {
    const mock = createMockLcd({ blockSeconds: 6, height: 400_000, blockTime: "2026-12-13T00:00:00Z" });
    const project = { slug: "cro", dataDir: path.join(dir, "data") };
    const clock = createCosmosClock(clientOf(mock));
    const { ends, startBlock } = await resolveDayEnds(project, { key: "cronos-pos", clock, firstDate: "2026-12-11", lastDate: "2026-12-12", root: dir });
    const midnight12 = 400_000 - 14_400; // 2026-12-12T00:00
    expect(ends["2026-12-12"].block).toBe(400_000 - 1);
    expect(ends["2026-12-11"].block).toBe(midnight12 - 1);
    expect(startBlock).toBe(midnight12 - 14_400 - 1);
    expect(JSON.parse(fs.readFileSync(path.join(dir, "data", "date-blocks.json"), "utf8")).cutoffs["cronos-pos"]["2026-12-13"]).toBe(400_000);
  });
});
