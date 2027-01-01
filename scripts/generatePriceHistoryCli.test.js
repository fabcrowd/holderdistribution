import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "./generate-price-history.js";

const SLUG = "abc";
const REL = `public/data/${SLUG}/price-history.json`;

let root;
let logger;
const writeJson = (rel, value) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};
const configure = (supply) =>
  writeJson(`config/projects/${SLUG}.json`, {
    slug: SLUG,
    name: "Abc",
    ticker: "ABC",
    chains: [{ key: "hedera", vm: "hedera", asset: { kind: "native", decimals: 8 } }],
    holders: { retailThreshold: 1000 },
    supply: { target: 100000, ...supply },
    data: { legacyRoot: false, dir: `public/data/${SLUG}` },
  });
const read = () => fs.readFileSync(path.join(root, REL), "utf8");
const exists = () => fs.existsSync(path.join(root, REL));

const reply = async () => ({
  ok: true,
  status: 200,
  json: async () => ({
    prices: [
      [Date.parse("2026-03-02T00:00:00Z"), 2],
      [Date.parse("2026-03-03T00:00:00Z"), 3],
      [Date.parse("2026-03-03T11:00:00Z"), 4],
    ],
  }),
});
const run = (fetchImpl, extra = []) =>
  main(["--project", SLUG, ...extra], { root, env: {}, fetchImpl, sleep: async () => {}, logger });
const printed = () => [...logger.log.mock.calls, ...logger.error.mock.calls].map((c) => c[0]).join("\n");

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "hd-price-history-"));
  logger = { log: vi.fn(), error: vi.fn() };
  writeJson("config/projects.json", { projects: [{ slug: "tel", default: true, legacyRoot: true }, { slug: SLUG }] });
  configure({ coingeckoId: "abc-coin" });
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("generate-price-history CLI", () => {
  it("writes the contract shape", async () => {
    expect(await run(reply)).toBe(0);
    const doc = JSON.parse(read());
    expect(doc).toEqual({
      schema: "price-history/1",
      generatedAt: expect.any(String),
      source: "coingecko",
      coingeckoId: "abc-coin",
      currency: "usd",
      entries: [{ date: "2026-03-01", usd: 2 }, { date: "2026-03-02", usd: 3 }],
    });
    expect(new Date(doc.generatedAt).toISOString()).toBe(doc.generatedAt);
  });

  it("merges into the existing file, existing entries winning", async () => {
    writeJson(REL, { entries: [{ date: "2024-12-31", usd: 1 }, { date: "2026-03-01", usd: 7 }] });
    expect(await run(reply)).toBe(0);
    expect(JSON.parse(read()).entries).toEqual([
      { date: "2024-12-31", usd: 1 },
      { date: "2026-03-01", usd: 7 },
      { date: "2026-03-02", usd: 3 },
    ]);
  });

  it("dry run prints the count and rows and writes nothing", async () => {
    expect(await run(reply, ["--dry-run"])).toBe(0);
    expect(exists()).toBe(false);
    expect(printed()).toContain("2 entries");
    expect(printed()).toContain("2026-03-02  3");
  });

  it("exits 0 without a request or a file when no CoinGecko id is configured", async () => {
    configure({});
    const fetchImpl = vi.fn(reply);
    expect(await run(fetchImpl)).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(exists()).toBe(false);
    expect(printed()).toContain("no CoinGecko id");
  });

  it.each([
    ["a fetch failure", async () => { throw new Error("network down"); }],
    ["an HTTP error", async () => ({ ok: false, status: 500 })],
    ["an unparseable body", async () => ({ ok: true, status: 200, json: async () => JSON.parse("<html>") })],
  ])("leaves the file untouched and exits 1 on %s", async (_name, fetchImpl) => {
    writeJson(REL, { entries: [{ date: "2026-03-01", usd: 7 }] });
    const before = read();
    expect(await run(fetchImpl)).toBe(1);
    expect(read()).toBe(before);
    expect(logger.error).toHaveBeenCalled();
  });

  it("does not overwrite a corrupt existing file", async () => {
    writeJson(REL, { rows: [] });
    const before = read();
    expect(await run(reply)).toBe(1);
    expect(read()).toBe(before);
  });

  it("exits 2 on an unknown project", async () => {
    expect(await main(["--project", "nope"], { root, env: {}, logger })).toBe(2);
  });
});
