import { describe, expect, it, vi } from "vitest";
import { entriesFromPrices, fetchPrices, marketChartUrl, mergeEntries } from "./priceHistory.js";

const at = (iso) => Date.parse(iso);
const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const fail = (status) => ({ ok: false, status, json: async () => ({}) });

describe("entriesFromPrices", () => {
  it("dates the midnight point of day D as day D-1", () => {
    expect(entriesFromPrices([[at("2026-03-01T00:00:00Z"), 1.5]])).toEqual([{ date: "2026-02-28", usd: 1.5 }]);
  });

  it("drops the in-progress last point", () => {
    const prices = [[at("2026-03-02T00:00:00Z"), 2], [at("2026-03-02T14:05:09Z"), 3]];
    expect(entriesFromPrices(prices)).toEqual([{ date: "2026-03-01", usd: 2 }]);
  });

  it("drops non-finite, non-positive and non-numeric prices and malformed points", () => {
    const t = at("2026-03-02T00:00:00Z");
    expect(entriesFromPrices([[t, 0], [t, -1], [t, NaN], [t, Infinity], [t, null], [t, "2"], null, [t]])).toEqual([]);
  });

  it("is ascending with unique dates", () => {
    const a = at("2026-03-02T00:00:00Z");
    const b = at("2026-03-03T00:00:00Z");
    expect(entriesFromPrices([[b, 2], [a, 1], [a, 9]])).toEqual([
      { date: "2026-03-01", usd: 1 },
      { date: "2026-03-02", usd: 2 },
    ]);
  });
});

describe("mergeEntries", () => {
  it("keeps existing entries, adds only missing dates, ascending", () => {
    const existing = [{ date: "2025-01-01", usd: 1 }, { date: "2026-03-01", usd: 5 }];
    const fetched = [{ date: "2026-03-01", usd: 99 }, { date: "2026-03-02", usd: 6 }, { date: "2026-02-28", usd: 4 }];
    expect(mergeEntries(existing, fetched)).toEqual([
      { date: "2025-01-01", usd: 1 },
      { date: "2026-02-28", usd: 4 },
      { date: "2026-03-01", usd: 5 },
      { date: "2026-03-02", usd: 6 },
    ]);
    expect(existing).toHaveLength(2);
  });
});

describe("fetchPrices", () => {
  it("makes one request with a generic user agent", async () => {
    const fetchImpl = vi.fn(async () => ok({ prices: [[1, 2]] }));
    await expect(fetchPrices("some-coin", { fetchImpl })).resolves.toEqual([[1, 2]]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(marketChartUrl("some-coin"));
    expect(init.headers["user-agent"]).toBe("price-history/1");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("retries 429 and 5xx with backoff", async () => {
    const replies = [fail(429), fail(503), ok({ prices: [] })];
    const fetchImpl = vi.fn(async () => replies.shift());
    const sleep = vi.fn(async () => {});
    await expect(fetchPrices("x", { fetchImpl, sleep })).resolves.toEqual([]);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([5000, 10000]);
  });

  it("gives up after 3 retries", async () => {
    const fetchImpl = vi.fn(async () => fail(429));
    await expect(fetchPrices("x", { fetchImpl, sleep: async () => {} })).rejects.toThrow("HTTP 429");
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("does not retry another HTTP error", async () => {
    const fetchImpl = vi.fn(async () => fail(401));
    await expect(fetchPrices("x", { fetchImpl })).rejects.toThrow("HTTP 401");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects a body without a prices array", async () => {
    await expect(fetchPrices("x", { fetchImpl: async () => ok({ error: "no" }) })).rejects.toThrow("no prices array");
  });
});
