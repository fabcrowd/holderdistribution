import { describe, expect, it } from "vitest";
import { createLcdClient, LcdError } from "./lcd.js";
import { createMockLcd } from "./mockLcd.js";

const A = "https://a.example";
const B = "https://b.example";
const owners = Array.from({ length: 7 }, (_, i) => ({ address: `addr${i}`, amount: 10 + i }));
const rig = (mock, urls = [A], extra = {}) => {
  const sleeps = [];
  const client = createLcdClient({ urls, fetch: mock.fetch, sleep: async (ms) => void sleeps.push(ms), random: () => 0, ...extra });
  return { client, sleeps };
};

describe("lcd key paging", () => {
  it("walks every page by pagination.key and never sends count_total", async () => {
    const mock = createMockLcd({ owners });
    const { client } = rig(mock);
    const seen = [];
    const keys = [];
    for await (const page of client.pages("/cosmos/bank/v1beta1/denom_owners/ubase", { limit: 3, field: "denom_owners" })) {
      keys.push(page.key);
      seen.push(...page.items.map((o) => o.address));
    }
    expect(seen).toEqual(owners.map((o) => o.address));
    expect(keys[0]).toBeNull();
    expect(keys).toHaveLength(3);
    expect(mock.calls.every((c) => !c.query.includes("count_total"))).toBe(true);
    expect(mock.calls[1].query).toContain("pagination.key=");
  });

  it("can start from a saved key", async () => {
    const mock = createMockLcd({ owners });
    const { client } = rig(mock);
    const first = await client.page("/cosmos/bank/v1beta1/denom_owners/ubase", { limit: 3, field: "denom_owners" });
    const rest = [];
    for await (const page of client.pages("/cosmos/bank/v1beta1/denom_owners/ubase", { key: first.nextKey, limit: 3, field: "denom_owners" })) rest.push(...page.items);
    expect(rest).toHaveLength(4);
  });

  it("throws when the node repeats a page key, or the list field is missing", async () => {
    const looping = { fetch: async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ denom_owners: [], pagination: { next_key: "AAAA" } }) }) };
    const { client } = rig(looping);
    await expect((async () => { for await (const p of client.pages("/x", { field: "denom_owners" })) void p; })()).rejects.toThrow(/repeated page key/);
    const missing = { fetch: async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => "{}" }) };
    await expect(rig(missing).client.page("/x", { field: "denom_owners" })).rejects.toThrow(/no denom_owners list/);
  });
});

describe("lcd retry and failover", () => {
  it("retries a 503 with backoff, then succeeds", async () => {
    let n = 0;
    const mock = createMockLcd({ owners, fail: () => (n++ < 2 ? 503 : null) });
    const { client, sleeps } = rig(mock);
    const body = await client.getJson("/cosmos/bank/v1beta1/supply/by_denom?denom=ubase");
    expect(body.amount.amount).toBe(String(owners.reduce((s, o) => s + o.amount, 0)));
    expect(sleeps).toHaveLength(2);
    expect(client.stats()).toMatchObject({ retries: 2, errorReplies: 2 });
  });

  it("honors Retry-After on a 429 and retries a network error", async () => {
    let n = 0;
    const mock = createMockLcd({ owners, fail: () => ["network", 429][n++] ?? null });
    const { client, sleeps } = rig(mock);
    await client.getJson("/cosmos/bank/v1beta1/supply/by_denom?denom=ubase");
    expect(sleeps).toHaveLength(2);
    expect(sleeps[1]).toBeGreaterThanOrEqual(1000);
    expect(client.stats()).toMatchObject({ rateLimited: 1, networkErrors: 1 });
  });

  it("fails over to the next URL when one keeps failing, and keeps using the one that worked", async () => {
    const mock = createMockLcd({ owners, fail: (_p, _i, root) => (root === A ? 502 : null) });
    const { client } = rig(mock, [A, B]);
    await client.getJson("/cosmos/bank/v1beta1/supply/by_denom?denom=ubase");
    await client.getJson("/cosmos/bank/v1beta1/supply/by_denom?denom=ubase");
    expect(mock.calls.map((c) => c.root)).toEqual([A, B, B]);
    expect(client.stats().failovers).toBe(1);
  });

  it("moves past a Cloudflare 403 at once, with no sleep", async () => {
    const mock = createMockLcd({ owners, blocked: [A] });
    const { client, sleeps } = rig(mock, [A, B]);
    await client.getJson("/cosmos/bank/v1beta1/supply/by_denom?denom=ubase");
    expect(sleeps).toEqual([]);
    expect(mock.calls.map((c) => c.root)).toEqual([A, B]);
  });

  it("throws the status when every URL refuses, without retrying", async () => {
    const mock = createMockLcd({ owners, blocked: [A, B] });
    const { client, sleeps } = rig(mock, [A, B]);
    await expect(client.getJson("/x")).rejects.toMatchObject({ name: "LcdError", status: 403 });
    expect(sleeps).toEqual([]);
    expect(mock.calls).toHaveLength(2);
  });

  it("gives up after maxAttempts retryable failures", async () => {
    const mock = createMockLcd({ owners, fail: () => 500 });
    const { client } = rig(mock, [A], { maxAttempts: 3 });
    const error = await client.getJson("/x").catch((e) => e);
    expect(error).toBeInstanceOf(LcdError);
    expect(error.retryable).toBe(true);
    expect(mock.calls).toHaveLength(3);
  });

  it("treats a hung request as a retryable timeout", async () => {
    let n = 0;
    const slow = { fetch: () => (n++ === 0 ? new Promise(() => {}) : Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: async () => "{}" })) };
    const { client } = rig(slow, [A], { timeoutMs: 20 });
    await expect(client.getJson("/x")).resolves.toEqual({});
    expect(client.stats().networkErrors).toBe(1);
  });

  it("needs at least one URL", () => {
    expect(() => createLcdClient({ urls: [] })).toThrow(/at least one URL/);
  });
});
