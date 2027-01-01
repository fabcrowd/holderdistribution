import { describe, expect, it } from "vitest";
import { mergeTradingVenues, parseOhlcv, parsePools, parseTickers, readTradingVenues } from "./tradingVenues.js";

const pool = (address, volume, reserve) => ({ attributes: { address, name: `P ${address}`, reserve_in_usd: String(reserve), volume_usd: { h24: String(volume) } }, relationships: { dex: { data: { id: "dex" } } } });
const DAY = 1_798_675_200; // 2026-12-31 00:00 UTC
const tickers = { tickers: [
  { base: "TKN", target: "USDT", market: { name: "Big" }, converted_volume: { usd: 900 }, bid_ask_spread_percentage: 0.5, cost_to_move_up_usd: 10, cost_to_move_down_usd: 40, is_anomaly: false, is_stale: false },
  { base: "TKN", target: "USD", market: { name: "Odd" }, converted_volume: { usd: 100 }, bid_ask_spread_percentage: null, cost_to_move_up_usd: null, cost_to_move_down_usd: 5, is_anomaly: true, is_stale: false },
  { base: "0X7E13B43065380ACDEC1C2D138C579CBBBAFA0731", target: "0X3C499C542CEF5E3811E1192CE70D8CC03D5C3359", market: { name: "A pool" }, converted_volume: { usd: 7e6 } },
] };
const fetchImpl = (fail = () => false) => async (url) => {
  if (fail(url)) return { ok: false, status: 500 };
  const body = url.includes("/tickers") ? tickers
    : url.includes("/ohlcv/") ? { data: { attributes: { ohlcv_list: [[DAY, 1, 1, 1, 1, url.includes("0xa") ? 70.4 : 30], [DAY - 86400, 1, 1, 1, 1, 5]] } } }
    : { data: url.includes("/tokens/0x1/") ? [pool("0xa", 50, 1000), pool("0xb", 20, 400)] : [pool("0xa", 50, 1000), pool("0xc", 0, 0)] };
  return { ok: true, json: async () => body };
};
const args = { pools: { networks: { one: "net1", two: "net2" } }, tokens: { one: ["0x1", "0x2"], two: ["0x1"] }, tickerIds: ["tkn"], nowSec: DAY + 3600, pauseMs: 0, retryMs: 0, logger: { warn: () => {} } };

describe("trading venues", () => {
  it("parses pools, daily volume and exchange markets, leaving pool pairs out of the exchanges", () => {
    expect(parsePools({ data: [pool("0xa", 50, 1000)] })).toEqual([{ address: "0xa", name: "P 0xa", dex: "dex", liquidityUsd: 1000, volume24hUsd: 50 }]);
    expect([...parseOhlcv({ data: { attributes: { ohlcv_list: [[DAY, 1, 1, 1, 1, 9]] } } })]).toEqual([["2026-12-31", 9]]);
    expect(parseTickers(tickers)).toEqual([
      { exchange: "Big", pair: "TKN/USDT", volumeUsd: 900, spread: 0.005, depthUp: 10, depthDown: 40, flagged: false },
      { exchange: "Odd", pair: "TKN/USD", volumeUsd: 100, spread: null, depthUp: null, depthDown: 5, flagged: true },
    ]);
  });

  it("adds up each chain once per pool, whichever token listed it", async () => {
    const r = await readTradingVenues({ ...args, fetchImpl: fetchImpl() });
    expect(r.chains.map((c) => [c.chain, c.liquidityUsd, c.volume24hUsd, c.pools.length])).toEqual([["one", 1400, 70, 3], ["two", 1400, 70, 2]]);
    expect(r.days["2026-12-31"]).toEqual({ one: 100, two: 100 });
    expect(r.exchanges.map((e) => e.exchange)).toEqual(["Big", "Odd"]);
  });

  it("keeps what an earlier run read when a chain or the exchanges fail", async () => {
    const first = mergeTradingVenues(null, await readTradingVenues({ ...args, fetchImpl: fetchImpl() }));
    expect(first.log).toEqual({ "2026-12-31": { depthDown: 40, depthUp: 10, liquidityUsd: 2800 } });
    const next = await readTradingVenues({ ...args, nowSec: DAY + 90_000, fetchImpl: fetchImpl((u) => u.includes("net2") || u.includes("/tickers")) });
    const merged = mergeTradingVenues(first, next);
    expect(merged.chains.map((c) => c.chain)).toEqual(["one", "two"]);
    expect(merged.days["2026-12-31"]).toEqual({ one: 100, two: 100 });
    expect(merged.exchanges).toHaveLength(2);
    expect(Object.keys(merged.log)).toEqual(["2026-12-31"]);
    await expect(readTradingVenues({ ...args, fetchImpl: fetchImpl(() => true) })).rejects.toThrow("no trading venue");
  });

  it("retries a refusal once and stops starting calls when its time is up", async () => {
    let refused = 0;
    const flaky = async (url) => (url.includes("/tokens/0x1/") && url.includes("net1") && !refused++ ? { ok: false, status: 429 } : fetchImpl()(url));
    expect((await readTradingVenues({ ...args, fetchImpl: flaky })).chains).toHaveLength(2);
    expect(refused).toBe(2);
    await expect(readTradingVenues({ ...args, budgetMs: -1, fetchImpl: fetchImpl() })).rejects.toThrow("no trading venue");
  });
});
