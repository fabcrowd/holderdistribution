import { describe, expect, it } from "vitest";
import { BROWSER_DATA_FILES } from "../lib/browserDataFiles.js";
import { FEED_FILES, createLive, decodeBalances, encodeBalanceCalls, exchangeName, readExchangeBalance, readableChains, toAmount } from "./liveServer.js";

const TOKEN = "0x" + "7e".repeat(20);
const OLD = "0x" + "46".repeat(20);
const A = "0x" + "aa".repeat(20);
const B = "0x" + "bb".repeat(20);
const w = (v) => BigInt(v).toString(16).padStart(64, "0");
/** aggregate3's return value for the given balances; `null` is a failed call. */
const returned = (balances) => {
  const items = balances.map((b) => (b === null ? w(0) + w(0x40) + w(0) : w(1) + w(0x40) + w(32) + w(b)));
  let at = balances.length * 32;
  const offsets = items.map((item) => { const o = w(at); at += item.length / 2; return o; });
  return "0x" + w(0x20) + w(balances.length) + offsets.join("") + items.join("");
};
const project = { chains: [{ key: "ethereum", tokens: [{ address: OLD, decimals: 2 }, { address: TOKEN, decimals: 18 }] }], supply: { coingeckoId: "tkn" } };
const feed = { items: [{ address: A, category: "cex", name: "Big 2" }, { address: B, category: "cex", name: "Big (vault)" }, { address: TOKEN, category: "treasury", name: "T" }] };
const response = (body, { status = 200, etag = '"v1"' } = {}) => ({ ok: status < 400, status, headers: new Map([["etag", etag]]), json: async () => body, text: async () => JSON.stringify(body) });
const network = ({ failRpc = false, price = 0.5 } = {}) => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push(url);
    if (new URL(url).hostname === "raw.githubusercontent.com") {
      if (init.headers?.["if-none-match"]) return response(null, { status: 304 });
      if (url.endsWith("config/projects.json")) return response({ projects: [{ slug: "tkn", legacyRoot: true }, { slug: "Bad Slug" }] });
      if (url.endsWith("config/projects/tkn.json")) return response(project);
      if (url.endsWith("public/data/supply-reconciliation.json")) return response(feed);
      if (url.endsWith("public/data/holders-lite.json")) return response({ holders: 3 });
      return response(null, { status: 404 });
    }
    if (new URL(url).hostname === "api.coingecko.com") return response({ tkn: { usd: price, last_updated_at: 1_798_800_000 } });
    const { method, params } = JSON.parse(init.body);
    if (failRpc) return response({ error: { message: "down" } });
    if (method === "eth_blockNumber") return response({ result: "0x10" });
    // Four calls: the old token for A and B, then the new one.
    expect(params[0].data).toBe(encodeBalanceCalls([[OLD, A], [OLD, B], [TOKEN, A], [TOKEN, B]]));
    return response({ result: returned([150n, null, 2n * 10n ** 18n, 5n * 10n ** 17n]) });
  };
  return { fetchImpl, calls };
};
const request = (app, url, headers = {}, method = "GET") => {
  const out = { status: 0, headers: {}, body: undefined };
  app.handle({ method, url, headers }, { writeHead: (s, h) => { out.status = s; out.headers = h; }, end: (b) => { out.body = b; } });
  return out;
};

describe("live server", () => {
  it("serves exactly the feeds the browser reads", () => {
    expect([...FEED_FILES].sort()).toEqual([...BROWSER_DATA_FILES].sort());
  });

  it("encodes and decodes a batch of balance calls", () => {
    const data = encodeBalanceCalls([[TOKEN, A], [TOKEN, B]]);
    expect(data.slice(0, 10)).toBe("0x82ad56cb");
    expect((data.length - 10) / 64).toBe(2 + 2 + 2 * 6);
    expect(decodeBalances(returned([7n, null, 9n]))).toEqual([7n, 0n, 9n]);
    expect(toAmount(1234567n, 2)).toBe(12345.67);
    expect(toAmount(21_065_893_584n * 10n ** 18n + 5n * 10n ** 17n, 18)).toBe(21_065_893_584.5);
    expect([exchangeName("KuCoin 51"), exchangeName("KuCoin (vault)"), exchangeName(null)]).toEqual(["KuCoin", "KuCoin", "Exchange"]);
  });

  it("reads only projects whose every chain it can reach", () => {
    expect(readableChains(project, {})[0]).toMatchObject({ key: "ethereum", tokens: [{ decimals: 2 }, { decimals: 18 }] });
    expect(readableChains(project, { HD_RPC_ETHEREUM: "https://mine" })[0].urls[0]).toBe("https://mine");
    expect(readableChains({ chains: [...project.chains, { key: "solana", vm: "svm", tokens: [] }] }, {})).toBeNull();
    expect(readableChains({ chains: [{ key: "ethereum", tokens: [...project.chains[0].tokens, { address: "ZBCNpuD7YMXzTHB2fhGkGi78MNsHGLRXUhRewNRm9RU", decimals: 6 }] }] }, {})).toBeNull();
    expect(readableChains({ chains: [{ key: "unknown-chain", tokens: project.chains[0].tokens }] }, {})).toBeNull();
  });

  it("adds every chain and token generation per exchange, and publishes nothing partial", async () => {
    const wallets = [{ address: A, label: "Big" }, { address: B, label: "Big" }];
    const chains = readableChains(project, {});
    expect(await readExchangeBalance({ chains, wallets, fetchImpl: network().fetchImpl })).toEqual({ total: 4, byExchange: { Big: 4 }, wallets: 2, blocks: { ethereum: 16 } });
    await expect(readExchangeBalance({ chains, wallets, fetchImpl: network({ failRpc: true }).fetchImpl })).rejects.toThrow("down");
  });

  it("mirrors the feeds, serves them compressed to allowed origins only, and keeps the last copy", async () => {
    const net = network();
    const app = createLive({ env: {}, fetchImpl: net.fetchImpl, now: () => 1_798_800_000_000, logger: { warn: () => {} } });
    expect(request(app, "/healthz").status).toBe(503);
    await app.mirror();
    const ok = request(app, "/data/tkn/holders-lite.json", { origin: "https://holderdistribution.com", "accept-encoding": "gzip, br" });
    expect(ok).toMatchObject({ status: 200, headers: { "content-encoding": "br", "access-control-allow-origin": "https://holderdistribution.com" } });
    expect(request(app, "/data/tkn/holders-lite.json", { origin: "https://evil.example" }).headers["access-control-allow-origin"]).toBeUndefined();
    expect(request(app, "/data/tkn/holders-lite.json", { "if-none-match": ok.headers.etag }).status).toBe(304);
    expect(request(app, "/data/tkn/holders-lite.json", {}, "HEAD").body).toBeUndefined();
    // Not a browser feed, an unknown project, a path outside the two folders, a write: all refused.
    for (const url of ["/data/tkn/cex-wallets.json", "/data/other/holders-lite.json", "/data/tkn/../x.json", "/etc/passwd"]) expect(request(app, url).status).toBe(404);
    expect(request(app, "/data/tkn/holders-lite.json", {}, "POST").status).toBe(405);
    await app.mirror(); // every answer is now "not changed"
    expect(request(app, "/data/tkn/holders-lite.json").body.toString()).toBe('{"holders":3}');
  });

  it("publishes live numbers and keeps the last good ones when a read fails", async () => {
    const net = network();
    let clock = 1_798_800_000_000;
    const app = createLive({ env: {}, fetchImpl: (...a) => net.fetchImpl(...a), now: () => clock, logger: { warn: () => {} } });
    await app.mirror();
    await app.refreshLive();
    const first = JSON.parse(request(app, "/live/tkn.json").body.toString());
    expect(first).toMatchObject({ schema: "live/1", slug: "tkn", price: { usd: 0.5, source: "coingecko" }, exchangeBalance: { total: 4, wallets: 2, byExchange: { Big: 4 }, asOf: "2027-01-01T10:40:00.000Z" } });
    clock += 60_000;
    const down = network({ failRpc: true, price: 0.6 });
    net.fetchImpl = down.fetchImpl;
    await app.refreshLive();
    const second = JSON.parse(request(app, "/live/tkn.json").body.toString());
    expect(second.price.usd).toBe(0.6);
    expect(second.exchangeBalance).toEqual(first.exchangeBalance);
    expect(request(app, "/live/none.json").status).toBe(404);
  });
});
