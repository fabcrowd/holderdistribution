import { describe, expect, it } from "vitest";
import { networkReport, readNetwork } from "./network.js";

const RESERVE = "0x" + "07".repeat(20);
const BRIDGE = "0x" + "6a".repeat(20);
const USER = "0x" + "11".repeat(20);
const REL = "0x66";
const OUT = "0x85496b760a4b7f8d66384b9df21b381f5d1b1e79f229a47aaf4c232edc2fe59a";
const IN = "0xefed6d3500546b29533b128a29e3a94d70788727f0507505ac12eaf2e578fd9c";
const network = { label: "Net", url: "https://x", reserve: RESERVE, bridge: BRIDGE, releaseTopic: REL, supply: 1000, endpoints: { 1: "A", 2: "B" } };
const w = (v) => BigInt(v).toString(16).padStart(64, "0");
const wei = (v) => BigInt(v) * 10n ** 18n;
const pad = (a) => "0x" + a.slice(2).padStart(64, "0");
const log = (block, address, topics, a, b) => ({ blockNumber: `0x${block.toString(16)}`, address, topics, data: "0x" + w(a) + w(b), transactionHash: `0x${block}` });
const LOGS = [
  log(1, RESERVE, [REL], BigInt(BRIDGE), wei(500)),
  log(2, RESERVE, [REL], BigInt(USER), wei(50)),
  log(3, BRIDGE, [OUT, "0x0", pad(USER)], 1n, wei(30)),
  log(1500, BRIDGE, [IN, "0x0", pad(USER)], 2n, wei(4)),
];
const fakeRpc = (head, calls = []) => async (_url, method, params) => {
  calls.push(method);
  if (method === "eth_blockNumber") return `0x${head.toString(16)}`;
  if (method === "eth_getBlockByNumber") return { timestamp: `0x${(Number(params[0]) * 86400).toString(16)}` };
  if (method === "eth_getBalance") {
    const at = Number(params[1]);
    if (params[0] === RESERVE) return `0x${wei(at === 0 ? 990 : 440).toString(16)}`;
    return `0x${wei(at < 1500 ? 530 : 526).toString(16)}`;
  }
  return LOGS.filter((l) => Number(l.blockNumber) >= Number(params[0].fromBlock) && Number(l.blockNumber) <= Number(params[0].toBlock));
};

describe("network supply and bridge", () => {
  it("adds up releases and both bridge directions, and the records agree", async () => {
    const state = await readNetwork({ network, rpc: fakeRpc(1600) });
    const r = networkReport(network, state, { elsewhere: { time: 10 * 86400, amount: 30 }, labels: new Map([[USER, "User"]]) });
    expect(r).toMatchObject({ released: 60, atLaunch: 10, bridgedOut: 30, bridgedIn: 4, netOut: 26, onNetwork: 34, reserve: 440 });
    expect(r.chains).toEqual([{ chain: "A", out: 30, in: 0 }, { chain: "B", out: 0, in: 4 }]);
    expect(r.releases).toMatchObject([{ to: USER, label: "User", amount: 50 }]);
    expect(r.checks.map((c) => [c.key, c.ok])).toEqual([["bridge", true], ["released", true], ["elsewhere", true]]);
    expect(r.daily).toHaveLength(1598);
  });

  it("continues from the last block without counting anything twice", async () => {
    const first = await readNetwork({ network, rpc: fakeRpc(1000) });
    expect(first.transfers).toHaveLength(1);
    const next = await readNetwork({ network, state: first, rpc: fakeRpc(1600) });
    expect(next).toEqual(await readNetwork({ network, rpc: fakeRpc(1600) }));
  });

  it("flags a bridge that holds less than its log says, and extra supply elsewhere", async () => {
    const state = { ...(await readNetwork({ network, rpc: fakeRpc(1600) })), bridge: 500 };
    expect(networkReport(network, state, { elsewhere: { time: 1e12, amount: 90 } }).checks.map((c) => c.ok)).toEqual([false, true, false]);
  });
});
