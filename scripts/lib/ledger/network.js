/**
 * Checks and balances for a network where the token is the native coin (ledger config `network`): how much left the
 * governance reserve, how much crossed the bridge in each direction, and whether three independent records agree.
 *
 * The bridge locks the coin on the way out and releases it on the way in, so its balance minus what governance put in
 * must equal what went out minus what came in. Chain explorers are not needed: everything is read from the network's RPC.
 */
import { addr } from "./config.js";

/** OFTSent / OFTReceived of the LayerZero OFT standard: data is (uint32 endpoint id, uint256 amount, ...). */
const OUT = "0x85496b760a4b7f8d66384b9df21b381f5d1b1e79f229a47aaf4c232edc2fe59a";
const IN = "0xefed6d3500546b29533b128a29e3a94d70788727f0507505ac12eaf2e578fd9c";
/** Blocks per eth_getLogs call; the public RPC refuses 5,000. */
const SPAN = 1000;
/** Largest single transfers listed in the report. */
const TOP = 10;

const word = (data, i) => BigInt(`0x${data.slice(2 + 64 * i, 66 + 64 * i)}`);
const tokens = (v) => Number(v / 10n ** 12n) / 1e6;
const wordAddr = (w) => `0x${w.slice(-40).toLowerCase()}`;
const dateOf = (time) => new Date(time * 1000).toISOString().slice(0, 10);

/**
 * Reads on from `state` (undefined on the first run) and returns the next state; throws on a failed read, so the
 * caller keeps the previous state and nothing is half counted.
 * @returns {Promise<{ lastBlock:number, asOf:string, reserve:number, bridge:number, atLaunch:number, transfers:object[], releases:object[] }>}
 */
export async function readNetwork({ network, state, rpc }) {
  const call = (method, params) => rpc(network.url, method, params);
  const head = parseInt(await call("eth_blockNumber", []), 16);
  const hex = (n) => `0x${n.toString(16)}`;
  const balance = async (a, block) => tokens(BigInt(await call("eth_getBalance", [a, hex(block)])));
  const blockTime = async (n) => parseInt((await call("eth_getBlockByNumber", [hex(n), false])).timestamp, 16);
  const reserve = addr(network.reserve);
  const bridge = addr(network.bridge);
  const times = new Map();
  const transfers = [...(state?.transfers ?? [])];
  const releases = [...(state?.releases ?? [])];
  for (let from = (state?.lastBlock ?? -1) + 1; from <= head; from += SPAN) {
    const logs = await call("eth_getLogs", [{ fromBlock: hex(from), toBlock: hex(Math.min(head, from + SPAN - 1)), address: [bridge, reserve], topics: [[OUT, IN, network.releaseTopic]] }]);
    for (const l of logs) {
      const block = parseInt(l.blockNumber, 16);
      if (!times.has(block)) times.set(block, await blockTime(block));
      const row = { time: times.get(block), hash: l.transactionHash };
      if (addr(l.address) === reserve && l.topics[0] === network.releaseTopic) {
        const amount = tokens(word(l.data, 1));
        if (amount > 0) releases.push({ ...row, to: wordAddr(l.data.slice(2, 66)), amount });
      } else if (addr(l.address) === bridge && l.topics[0] !== network.releaseTopic) {
        transfers.push({ ...row, out: l.topics[0] === OUT, chain: network.endpoints[Number(word(l.data, 0))] ?? `endpoint ${word(l.data, 0)}`, address: wordAddr(l.topics[2]), amount: tokens(word(l.data, 1)) });
      }
    }
  }
  return {
    lastBlock: head,
    asOf: new Date((await blockTime(head)) * 1000).toISOString(),
    reserve: await balance(reserve, head),
    bridge: await balance(bridge, head),
    atLaunch: state?.atLaunch ?? network.supply - (await balance(reserve, 0)),
    transfers,
    releases,
    onward: state?.onward,
    upgraded: state?.upgraded,
  };
}

/**
 * @param {object} network            ledger config `network`
 * @param {object} state              readNetwork() result
 * @param {object} p
 * @param {{ time:number, amount:number } | null} p.elsewhere  new supply on the counted chains that no old token backs,
 *                                     and when it was read (supply-reconciliation.json)
 * @param {Map<string,string>} [p.labels]  known address -> label
 */
export function networkReport(network, state, { elsewhere = null, labels = new Map() } = {}) {
  const sum = (list) => list.reduce((s, x) => s + x.amount, 0);
  const net = (list) => sum(list.filter((t) => t.out)) - sum(list.filter((t) => !t.out));
  const bridge = addr(network.bridge);
  const funding = sum(state.releases.filter((r) => r.to === bridge));
  const released = state.releases.filter((r) => r.to !== bridge);
  const name = (a) => labels.get(a) ?? null;
  const days = new Map();
  for (const t of state.transfers) {
    const d = days.get(dateOf(t.time)) ?? { out: 0, in: 0 };
    d[t.out ? "out" : "in"] += t.amount;
    days.set(dateOf(t.time), d);
  }
  const daily = [];
  if (days.size) for (let t = Date.parse([...days.keys()].sort()[0]); t <= Date.parse(state.asOf); t += 86_400_000) {
    const date = new Date(t).toISOString().slice(0, 10);
    daily.push({ date, ...(days.get(date) ?? { out: 0, in: 0 }) });
  }
  const netOut = net(state.transfers);
  const check = (key, label, expected, actual, tolerance) => ({ key, label, expected, actual, ok: Math.abs(expected - actual) <= tolerance });
  return {
    label: network.label,
    asOf: state.asOf,
    released: sum(released) + state.atLaunch,
    atLaunch: state.atLaunch,
    bridgedOut: sum(state.transfers.filter((t) => t.out)),
    bridgedIn: sum(state.transfers.filter((t) => !t.out)),
    netOut,
    onNetwork: network.supply - state.reserve - state.bridge,
    reserve: state.reserve,
    chains: Object.values(network.endpoints).map((chain) => {
      const mine = state.transfers.filter((t) => t.chain === chain);
      return { chain, out: sum(mine.filter((t) => t.out)), in: sum(mine.filter((t) => !t.out)) };
    }),
    daily,
    releases: released.sort((a, b) => b.time - a.time).map((r) => ({ date: dateOf(r.time), to: r.to, label: name(r.to), amount: r.amount, hash: r.hash })),
    largest: [...state.transfers].sort((a, b) => b.amount - a.amount).slice(0, TOP).map((t) => ({ date: dateOf(t.time), out: t.out, chain: t.chain, address: t.address, label: name(t.address), amount: t.amount, hash: t.hash })),
    checks: [
      // One token absorbs rounding; nothing else may differ.
      check("bridge", "The bridge holds what its transfer log says", netOut, state.bridge - funding, 1),
      // Gas fees move a little between wallets, so this one allows a rounding share of the supply.
      check("released", "Everything outside the reserve was released by governance", sum(released) + state.atLaunch, network.supply - state.reserve - funding, network.supply * 1e-6),
      ...(elsewhere ? [check("elsewhere", "Other chains hold the same extra TEL", net(state.transfers.filter((t) => t.time <= elsewhere.time)), elsewhere.amount, network.supply * 1e-5)] : []),
    ],
  };
}

/** Wallets that bridged out at least this share of the net amount are followed one step further. */
const SOURCE_SHARE = 0.01;
/** Share of the supply under which a recipient is not listed by itself. */
const SMALL = 1e-8;
/** Event types that move tokens between networks instead of to someone. */
const NOT_ONWARD = new Set(["bridge", "burn"]);

/** address -> { net bridged out, time of the first transfer out }. */
const netByAddress = (transfers) => {
  const out = new Map();
  for (const t of transfers) {
    const x = out.get(t.address) ?? { net: 0, first: Infinity };
    x.net += t.out ? t.amount : -t.amount;
    if (t.out) x.first = Math.min(x.first, t.time);
    out.set(t.address, x);
  }
  return out;
};
const sourcesOf = (transfers) => {
  const all = netByAddress(transfers);
  const total = [...all.values()].reduce((s, x) => s + x.net, 0);
  return new Map([...all].filter(([, x]) => x.net > 0 && x.net >= SOURCE_SHARE * total));
};

/**
 * Where the large bridged-out amounts went next. Kept in the network state for good, because the ledger drops its
 * events after the history window and the answer must not change then.
 * @param {object[]} [previous]  rows of earlier runs
 * @param {object[]} events      ledger events of the developer wallets
 */
export function onwardRows(previous = [], transfers, events) {
  const sources = sourcesOf(transfers);
  const rows = new Map(previous.map((r) => [r.id, r]));
  for (const e of events) {
    const from = sources.get(addr(e.wallet));
    if (!from || e.asset !== "token" || e.direction === "in" || e.time < from.first || NOT_ONWARD.has(e.type)) continue;
    const id = e.uniqueId ?? `${e.chain}:${e.hash}:${e.counterparty}:${e.amount}`;
    rows.set(id, { id, time: e.time, from: addr(e.wallet), to: addr(e.counterparty), amount: e.amount, sold: Boolean(e.headline) });
  }
  return [...rows.values()].sort((a, b) => a.time - b.time);
}

/**
 * The tokens above the fixed supply: everything bridged out of the network and not back, split by who got it. The rows
 * add up to the net amount. A wallet's transfers count only up to what it bridged out; what it sends after that is its other money.
 * @param {object} p
 * @param {object[]} p.onward        onwardRows()
 * @param {object[]} [p.watchEvents] classified rows of the watched wallets, for what they sold since
 * @param {Set<string>} [p.watched]  addresses whose sales are read
 * @param {object | null} [p.holdings]  readHoldings() snapshot
 * @param {string} [p.chain]         the network's key in that snapshot
 */
export function overSupply(network, state, { onward = [], labels = new Map(), watchEvents = [], watched = new Set(), holdings = null, chain = null }) {
  const sources = sourcesOf(state.transfers);
  const balances = (holdings?.wallets ?? []);
  const holds = (a) => (balances.some((w) => w.address === a) ? balances.filter((w) => w.address === a && w.chain !== chain).reduce((s, w) => s + w.amount, 0) : null);
  const got = new Map();
  const rows = [];
  let sold = 0;
  let small = 0;
  for (const [address, { net }] of sources) {
    let left = net;
    for (const r of onward.filter((x) => x.from === address)) {
      const amount = Math.min(left, r.amount);
      left -= amount;
      if (r.sold) sold += amount;
      else if (amount > 0) {
        const g = got.get(r.to) ?? { amount: 0, time: r.time };
        got.set(r.to, { amount: g.amount + amount, time: g.time });
      }
    }
    rows.push({ kind: "source", address, label: labels.get(address) ?? null, amount: left, sold: null, holds: holds(address), date: null });
  }
  for (const [address, g] of got) {
    if (g.amount < network.supply * SMALL) { small += g.amount; continue; }
    const since = watchEvents.filter((e) => e.wallet === address && e.asset === "token" && e.direction === "out" && e.headline && e.time >= g.time);
    rows.push({ kind: "recipient", address, label: labels.get(address) ?? null, amount: g.amount, sold: watched.has(address) ? since.reduce((s, e) => s + e.amount, 0) : null, holds: holds(address), date: dateOf(g.time) });
  }
  const total = [...netByAddress(state.transfers).values()].reduce((s, x) => s + x.net, 0);
  const inside = new Set([addr(network.reserve), addr(network.bridge)]);
  return {
    supply: network.supply,
    amount: total,
    rows: rows.sort((a, b) => b.amount - a.amount),
    sold,
    small,
    others: total - [...sources.values()].reduce((s, x) => s + x.net, 0),
    onNetwork: balances.filter((w) => w.chain === chain && w.amount > 0 && !inside.has(w.address)).map((w) => ({ label: w.label, entity: w.entity ?? null, amount: w.amount })),
  };
}
