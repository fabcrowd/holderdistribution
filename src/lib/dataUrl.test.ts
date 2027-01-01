import { describe, expect, it } from "vitest";
import { dataOrigin, dataUrl, liveUrl, resolveDataUrl, siteDataUrl } from "./dataUrl";

describe("dataUrl(slug, file)", () => {
  it("uses the live-data function path in production", () => {
    expect(dataUrl("tel", "holders-lite.json", { base: "/", live: true })).toBe("/live-data/tel/holders-lite.json");
  });
  it("uses the static /data/<slug>/ path when live data is off", () => {
    expect(dataUrl("tel", "holders-lite.json", { base: "/", live: false })).toBe("/data/tel/holders-lite.json");
    expect(dataUrl("abc", "tier-outflows.json", { base: "/", live: false })).toBe("/data/abc/tier-outflows.json");
  });
  it("normalizes a base without a trailing (or leading) slash", () => {
    expect(dataUrl("tel", "x.json", { base: "/sub", live: true })).toBe("/sub/live-data/tel/x.json");
    expect(dataUrl("tel", "x.json", { base: "sub", live: false })).toBe("/sub/data/tel/x.json");
  });
  it("defaults to the static path under vitest/dev (no functions there)", () => {
    expect(dataUrl("tel", "x.json")).toBe("/data/tel/x.json");
  });
});

describe("resolveDataUrl (pre-multi-token helper)", () => {
  it("resolves to the default project", () => {
    expect(resolveDataUrl("holders-lite.json", { base: "/", live: true })).toBe("/live-data/tel/holders-lite.json");
    expect(resolveDataUrl("x.json")).toBe("/data/tel/x.json");
  });
});

describe("separate data host", () => {
  const origin = "https://data.example.org";
  it("is used only when set to an https origin in a production build", () => {
    expect(dataOrigin("https://data.example.org/", false)).toBe(origin);
    expect(dataOrigin("https://data.example.org", true)).toBeNull();
    for (const bad of [undefined, "", "http://data.example.org", "https://data.example.org/path", "javascript:alert(1)"]) expect(dataOrigin(bad, false)).toBeNull();
  });
  it("serves the feeds and the live numbers, and maps a feed back to the site's own copy", () => {
    expect(dataUrl("tel", "x.json", { base: "/", live: true, origin })).toBe("https://data.example.org/data/tel/x.json");
    expect(dataUrl("tel", "x.json", { base: "/", live: false, origin })).toBe("/data/tel/x.json");
    expect(siteDataUrl("https://data.example.org/data/tel/x.json", { base: "/", origin })).toBe("/live-data/tel/x.json");
    expect(siteDataUrl("https://data.example.org/live/tel.json", { base: "/", origin })).toBeNull();
    expect(siteDataUrl("/live-data/tel/x.json", { base: "/", origin })).toBeNull();
    expect(liveUrl("tel", origin)).toBe("https://data.example.org/live/tel.json");
    expect(liveUrl("tel", null)).toBeNull();
  });
});
