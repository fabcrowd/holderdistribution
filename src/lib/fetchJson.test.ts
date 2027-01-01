import { describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { FeedError, fetchFeed, fetchJson, forgetHostFailure, HOST_REST_MS } from "./fetchJson";

describe("fetchJson", () => {
  it("returns parsed JSON on 2xx", async () => {
    const f = vi.fn(async () => new Response('{"a":1}', { status: 200 }));
    await expect(fetchJson("/data/x.json", undefined, f as unknown as typeof fetch)).resolves.toEqual({ a: 1 });
  });
  it.each([404, 429, 500, 503])("throws FeedError on HTTP %i", async (status) => {
    const f = vi.fn(async () => new Response("nope", { status }));
    await expect(fetchJson("/data/x.json", undefined, f as unknown as typeof fetch)).rejects.toBeInstanceOf(FeedError);
    await expect(fetchJson("/data/x.json", undefined, f as unknown as typeof fetch)).rejects.toMatchObject({ status });
  });
  it("asks the site itself when the data host fails, and only then", async () => {
    forgetHostFailure();
    const f = vi.fn(async (url: string) => (url.startsWith("https://") ? new Response("down", { status: 502 }) : new Response('{"a":2}', { status: 200 })));
    await expect(fetchJson("https://data.example.org/data/tel/x.json", undefined, f as unknown as typeof fetch, "/live-data/tel/x.json")).resolves.toEqual({ a: 2 });
    expect(f.mock.calls.map((c) => c[0])).toEqual(["https://data.example.org/data/tel/x.json", "/live-data/tel/x.json"]);
    forgetHostFailure();
    const offline = vi.fn(async (url: string) => { if (url.startsWith("https://")) throw new TypeError("Failed to fetch"); return new Response('{"a":3}', { status: 200 }); });
    await expect(fetchJson("https://data.example.org/data/tel/x.json", undefined, offline as unknown as typeof fetch, "/live-data/tel/x.json")).resolves.toEqual({ a: 3 });
    await expect(fetchJson("https://data.example.org/live/tel.json", undefined, f as unknown as typeof fetch, null)).rejects.toBeInstanceOf(FeedError);
  });
  it("leaves a failed data host alone for a minute, then asks it again", async () => {
    forgetHostFailure();
    const host = "https://data.example.org/data/tel/x.json";
    let up = false;
    const f = vi.fn(async (url: string, _init?: RequestInit) => new Response("{}", { status: url.startsWith("https://") && !up ? 503 : 200 }));
    const ask = (at: number) => fetchFeed(host, undefined, f as unknown as typeof fetch, "/live-data/tel/x.json", () => at);
    await ask(1_000);
    await ask(2_000);
    expect(f.mock.calls.map((c) => c[0])).toEqual([host, "/live-data/tel/x.json", "/live-data/tel/x.json"]);
    up = true;
    await ask(1_000 + HOST_REST_MS);
    expect(f.mock.calls.at(-1)?.[0]).toBe(host);
    expect(f.mock.calls.at(-1)?.[1]?.signal).toBeInstanceOf(AbortSignal);
    forgetHostFailure();
  });
  it("passes any other address straight through", async () => {
    const f = vi.fn(async () => new Response("no", { status: 500 }));
    expect((await fetchFeed("/live-data/tel/x.json", { cache: "no-store" }, f as unknown as typeof fetch)).status).toBe(500);
    expect(f.mock.calls).toEqual([["/live-data/tel/x.json", { cache: "no-store" }]]);
  });
  it("is what every hook uses: a bare fetch of a feed would skip the fallback", () => {
    const dir = fileURLToPath(new URL("../hooks/", import.meta.url));
    const bare = readdirSync(dir).filter((name) => /\.tsx?$/.test(name) && !/\.test\./.test(name) && /\bfetch\(/.test(readFileSync(`${dir}${name}`, "utf8")));
    expect(bare).toEqual([]);
  });
});
