import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  DEFAULT_FEEDS,
  resolveFeedHealth,
  evaluateFeed,
  isUnhealthy,
  findHistoryGaps,
  holderDayChanges,
  resolveConsistencyOptions,
  seriesBreakDates,
  placeholderLag,
  evaluateProjectHealth,
  evaluateAllProjects,
} from "./feedHealth.js";
import { resolveProject } from "./projects.js";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-10-28T12:00:00Z");
const hoursAgo = (h) => new Date(NOW - h * HOUR).toISOString();

describe("resolveFeedHealth (threshold resolution)", () => {
  it("returns the default table untouched when the project has no health block", () => {
    const feeds = resolveFeedHealth({});
    expect(feeds.map((f) => f.file)).toEqual(DEFAULT_FEEDS.map((f) => f.file));
    expect(feeds.find((f) => f.file === "holders-lite.json").thresholdMs).toBe(36 * HOUR);
    expect(feeds.every((f) => f.placeholder === false)).toBe(true);
  });

  it("lets a project override one feed's maxAgeHours without touching the others", () => {
    const feeds = resolveFeedHealth({ health: { feeds: { "holders-lite.json": { maxAgeHours: 6 } } } });
    expect(feeds.find((f) => f.file === "holders-lite.json").thresholdMs).toBe(6 * HOUR);
    expect(feeds.find((f) => f.file === "tier-outflows.json").thresholdMs).toBe(96 * HOUR);
  });

  it("marks placeholder feeds and drops disabled ones", () => {
    const feeds = resolveFeedHealth({
      health: { feeds: { "tier-outflows.json": { placeholder: true }, "funding-wallets.json": { disabled: true } } },
    });
    expect(feeds.find((f) => f.file === "tier-outflows.json").placeholder).toBe(true);
    expect(feeds.some((f) => f.file === "funding-wallets.json")).toBe(false);
  });

  it("accepts a feed the default table does not know, with its own threshold", () => {
    const feeds = resolveFeedHealth({ health: { feeds: { "solana-staking.json": { maxAgeHours: 30, label: "Staking" } } } });
    const extra = feeds.find((f) => f.file === "solana-staking.json");
    expect(extra.thresholdMs).toBe(30 * HOUR);
    expect(extra.label).toBe("Staking");
  });

  it("rejects a non-positive or non-numeric maxAgeHours", () => {
    for (const bad of [0, -1, "36", null, Infinity]) {
      expect(() => resolveFeedHealth({ health: { feeds: { "holders-lite.json": { maxAgeHours: bad } } } })).toThrow(/maxAgeHours/);
    }
  });
});

describe("evaluateFeed", () => {
  const feed = { file: "x.json", label: "X", thresholdMs: 10 * HOUR, placeholder: false };

  it("classifies healthy, stale, missing and no-timestamp", () => {
    expect(evaluateFeed(feed, { generatedAt: hoursAgo(2) }, NOW).status).toBe("healthy");
    const stale = evaluateFeed(feed, { generatedAt: hoursAgo(11) }, NOW);
    expect(stale.status).toBe("stale");
    expect(stale.ageMs).toBe(11 * HOUR);
    expect(evaluateFeed(feed, null, NOW).status).toBe("missing");
    expect(evaluateFeed(feed, {}, NOW).status).toBe("no-timestamp");
  });

  it("reports a placeholder as PLACEHOLDER whatever its age or presence, and never unhealthy", () => {
    const ph = { ...feed, placeholder: true };
    for (const doc of [null, {}, { generatedAt: hoursAgo(9999) }]) {
      const r = evaluateFeed(ph, doc, NOW);
      expect(r.status).toBe("placeholder");
      expect(isUnhealthy(r)).toBe(false);
    }
  });

  it("treats everything but healthy/placeholder as unhealthy", () => {
    expect(isUnhealthy({ status: "stale" })).toBe(true);
    expect(isUnhealthy({ status: "missing" })).toBe(true);
    expect(isUnhealthy({ status: "no-timestamp" })).toBe(true);
    expect(isUnhealthy({ status: "healthy" })).toBe(false);
  });
});

describe("findHistoryGaps", () => {
  it("anchors the window on today, so a trailing gap is seen", () => {
    const entries = [{ date: "2026-10-24" }, { date: "2026-10-25" }];
    const gaps = findHistoryGaps(entries, { today: new Date("2026-10-28T08:00:00Z"), windowDays: 5 });
    expect(gaps.missing).toEqual(["2026-10-27", "2026-10-26"].sort());
  });

  it("does not count days before the history began", () => {
    const entries = [{ date: "2026-10-26" }, { date: "2026-10-27" }];
    const gaps = findHistoryGaps(entries, { today: new Date("2026-10-28T08:00:00Z"), windowDays: 30 });
    expect(gaps.missing).toEqual([]);
  });

  it("lists rows without a numeric cumulativeHolders", () => {
    const entries = [{ date: "2026-10-27", cumulativeHolders: 5 }, { date: "2026-10-28" }];
    const gaps = findHistoryGaps(entries, { today: new Date("2026-10-29T00:00:00Z"), windowDays: 30 });
    expect(gaps.withoutCumulative).toEqual(["2026-10-28"]);
  });

  it("reports declared knownGapDates separately and does not count them as missing", () => {
    const entries = [{ date: "2026-10-24" }, { date: "2026-10-27" }];
    const gaps = findHistoryGaps(entries, {
      today: new Date("2026-10-28T08:00:00Z"),
      windowDays: 5,
      knownGapDates: ["2026-10-25"],
    });
    expect(gaps.missing).toEqual(["2026-10-26"]);
    expect(gaps.known).toEqual(["2026-10-25"]);
  });

  it("returns null for an empty history", () => {
    expect(findHistoryGaps([], { today: new Date(NOW) })).toBeNull();
    expect(findHistoryGaps(undefined, { today: new Date(NOW) })).toBeNull();
  });
});

describe("holderDayChanges (day-over-day check)", () => {
  const row = (date, n) => ({ date, combined: { holderCount: n } });

  it("flags a day whose holder count moved more than the threshold", () => {
    const out = holderDayChanges([row("2026-10-25", 1000), row("2026-10-26", 1010), row("2026-10-27", 1100)], { maxPct: 2 });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ date: "2026-10-27", previous: 1010, current: 1100 });
    expect(out[0].pct).toBeCloseTo(8.91, 1);
  });

  it("flags drops as well as jumps, and ignores a change exactly at the threshold", () => {
    expect(holderDayChanges([row("2026-10-26", 1000), row("2026-10-27", 900)], { maxPct: 2 })).toHaveLength(1);
    expect(holderDayChanges([row("2026-10-26", 1000), row("2026-10-27", 1020)], { maxPct: 2 })).toHaveLength(0);
  });

  it("skips allowlisted dates", () => {
    const out = holderDayChanges([row("2026-10-26", 1000), row("2026-10-27", 1500)], { maxPct: 2, allowDates: ["2026-10-27"] });
    expect(out).toEqual([]);
  });

  it("only looks back lookbackDays from the latest entry", () => {
    const rows = [row("2026-08-01", 1000), row("2026-08-02", 2000), row("2026-10-26", 2000), row("2026-10-27", 2001)];
    expect(holderDayChanges(rows, { maxPct: 2, lookbackDays: 30 })).toEqual([]);
  });

  it("tolerates entries without a usable holder count", () => {
    const rows = [row("2026-10-25", 0), { date: "2026-10-26" }, row("2026-10-27", 100)];
    expect(holderDayChanges(rows, { maxPct: 2 })).toEqual([]);
  });
});

describe("resolveConsistencyOptions", () => {
  it("defaults to 2%, 30 days and no allowed dates", () => {
    expect(resolveConsistencyOptions({})).toMatchObject({ maxPct: 2, lookbackDays: 30, allowDates: [], placeholderSlackMs: HOUR });
  });

  it("reads overrides from health.consistency and merges extra dates", () => {
    const o = resolveConsistencyOptions(
      { health: { consistency: { maxHolderChangePct: 5, knownHolderChangeDates: ["2026-10-01"] } } },
      ["2026-10-02"],
    );
    expect(o.maxPct).toBe(5);
    expect(o.allowDates.sort()).toEqual(["2026-10-01", "2026-10-02"]);
  });

  it("rejects a non-positive threshold", () => {
    expect(() => resolveConsistencyOptions({ health: { consistency: { maxHolderChangePct: 0 } } })).toThrow(/maxHolderChangePct/);
  });
});

describe("seriesBreakDates", () => {
  it("uses breaksSeries.at when present, else the event date, and ignores other events", () => {
    const events = [
      { id: "a", date: "2026-10-18", breaksSeries: { metrics: ["retail.balance"], at: "2026-10-03" } },
      { id: "b", date: "2026-09-29", breaksSeries: { metrics: ["retail.balance"] } },
      { id: "c", date: "2026-09-01" },
    ];
    expect(seriesBreakDates(events)).toEqual(["2026-10-03", "2026-09-29"]);
    expect(seriesBreakDates(undefined)).toEqual([]);
  });

  it("lets holderDayChanges skip a break dated by `at` rather than the event date", () => {
    const rows = [{ date: "2026-10-02", combined: { holderCount: 1000 } }, { date: "2026-10-03", combined: { holderCount: 1063 } }];
    const events = [{ date: "2026-10-18", breaksSeries: { metrics: ["x"], at: "2026-10-03" } }];
    const allowDates = resolveConsistencyOptions({}, [...events.map((e) => e.date), ...seriesBreakDates(events)]).allowDates;
    expect(holderDayChanges(rows, { maxPct: 2, allowDates })).toEqual([]);
    expect(holderDayChanges(rows, { maxPct: 2 })).toHaveLength(1);
  });
});

describe("registered project feed tables", () => {
  it("holds zebec-network to a 36h limit on its staking overlay without it appearing for TEL", () => {
    const zbcn = resolveFeedHealth(resolveProject("zebec-network").config);
    expect(zbcn.find((f) => f.file === "solana-staking.json")?.thresholdMs).toBe(36 * HOUR);
    const tel = resolveFeedHealth(resolveProject("tel").config);
    expect(tel.some((f) => f.file === "solana-staking.json")).toBe(false);
  });
});

describe("placeholderLag", () => {
  const snapshot = Date.parse("2026-10-28T07:00:00Z");

  it("returns placeholders generated before the snapshot beyond the slack", () => {
    const out = placeholderLag(
      [
        { file: "a.json", doc: { generatedAt: "2026-10-27T07:00:00Z" } },
        { file: "b.json", doc: { generatedAt: "2026-10-28T06:30:00Z" } },
        { file: "c.json", doc: { generatedAt: "2026-10-28T22:00:00Z" } },
      ],
      snapshot,
      HOUR,
    );
    expect(out.map((o) => o.file)).toEqual(["a.json"]);
  });

  it("ignores placeholders with no timestamp or missing files", () => {
    expect(placeholderLag([{ file: "a.json", doc: null }, { file: "b.json", doc: {} }], snapshot, HOUR)).toEqual([]);
  });
});

describe("multi-project iteration", () => {
  let root;
  const writeJson = (rel, value) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value));
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "feed-health-"));
    writeJson("config/projects.json", {
      projects: [
        { slug: "alpha", name: "Alpha", ticker: "AAA", default: true },
        { slug: "beta", name: "Beta", ticker: "BBB" },
      ],
    });
    writeJson("config/projects/alpha.json", {
      slug: "alpha",
      data: { legacyRoot: true },
      health: { feeds: { "tier-outflows.json": { placeholder: true }, "cex-wallets.json": { disabled: true }, "funding-wallets.json": { disabled: true }, "exchange-flow-history.json": { disabled: true } } },
    });
    writeJson("config/projects/beta.json", {
      slug: "beta",
      health: { feeds: { "holders-lite.json": { maxAgeHours: 6 }, "tier-outflows.json": { disabled: true }, "cex-wallets.json": { disabled: true }, "funding-wallets.json": { disabled: true }, "exchange-flow-history.json": { disabled: true } } },
    });
    const fresh = { generatedAt: new Date(NOW - HOUR).toISOString() };
    writeJson("public/data/holders-lite.json", fresh);
    writeJson("public/data/holders-history.json", { entries: [{ date: "2026-10-27" }] });
    writeJson("public/data/beta/holders-lite.json", { generatedAt: new Date(NOW - 8 * HOUR).toISOString() });
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("reads each project from its own data dir with its own thresholds", () => {
    const alpha = evaluateProjectHealth(resolveProject("alpha", root), { root, now: NOW });
    expect(alpha.healthy).toBe(true);
    expect(alpha.results.find((r) => r.file === "tier-outflows.json").status).toBe("placeholder");

    const beta = evaluateProjectHealth(resolveProject("beta", root), { root, now: NOW });
    expect(beta.healthy).toBe(false);
    expect(beta.results.find((r) => r.file === "holders-lite.json").status).toBe("stale");
  });

  it("iterates every registered project and is unhealthy if any project is", () => {
    const all = evaluateAllProjects({ root, now: NOW });
    expect(all.projects.map((p) => p.slug)).toEqual(["alpha", "beta"]);
    expect(all.projects.map((p) => p.healthy)).toEqual([true, false]);
    expect(all.healthy).toBe(false);
  });

  it("restricts to the requested slugs", () => {
    const only = evaluateAllProjects({ root, now: NOW, slugs: ["alpha"] });
    expect(only.projects.map((p) => p.slug)).toEqual(["alpha"]);
    expect(only.healthy).toBe(true);
  });

  it("reports a project whose config is invalid as unhealthy instead of throwing", () => {
    fs.writeFileSync(path.join(root, "config/projects/beta.json"), "{ not json");
    const all = evaluateAllProjects({ root, now: NOW });
    const beta = all.projects.find((p) => p.slug === "beta");
    expect(beta.healthy).toBe(false);
    expect(beta.error).toMatch(/beta/);
    expect(all.healthy).toBe(false);
  });

  it("rejects an unknown slug", () => {
    expect(() => evaluateAllProjects({ root, now: NOW, slugs: ["nope"] })).toThrow(/unknown project/);
  });
});

describe("last-entry age (stale dated rows behind a fresh generatedAt)", () => {
  const flow = resolveFeedHealth({}).find((f) => f.file === "exchange-flow-history.json");
  const doc = (lastDate) => ({ generatedAt: hoursAgo(1), entries: [{ date: "2025-01-01" }, { date: lastDate }] });

  it("defaults exchange-flow-history to a 3 day tail limit", () => {
    expect(flow.maxLastEntryAgeDays).toBe(3);
  });

  it("flags a stale tail even though generatedAt is fresh", () => {
    const r = evaluateFeed(flow, doc("2025-10-27"), NOW);
    expect(r.status).toBe("stale-tail");
    expect(isUnhealthy(r)).toBe(true);
    expect(r.tailAgeDays).toBeGreaterThan(300);
  });

  it("passes a fresh tail, including exactly at the limit", () => {
    expect(evaluateFeed(flow, doc("2026-10-28"), NOW).status).toBe("healthy");
    expect(evaluateFeed(flow, doc("2026-10-25"), NOW).status).toBe("healthy");
    expect(evaluateFeed(flow, doc("2026-10-24"), NOW).status).toBe("stale-tail");
  });

  it("flags a feed with no dated rows", () => {
    expect(evaluateFeed(flow, { generatedAt: hoursAgo(1), entries: [] }, NOW).status).toBe("stale-tail");
  });

  describe("empty feed with an asOf date", () => {
    const empty = (asOf) => ({ generatedAt: hoursAgo(1), asOf, entries: [] });

    it("is healthy when the settled asOf date is within the limit", () => {
      const r = evaluateFeed(flow, empty({ date: "2026-10-27", settled: true }), NOW);
      expect(r.status).toBe("healthy");
    });

    it("is stale-tail when the settled asOf date is older than the limit", () => {
      expect(evaluateFeed(flow, empty({ date: "2026-10-01", settled: true }), NOW).status).toBe("stale-tail");
    });

    it("is stale-tail when asOf is not settled", () => {
      expect(evaluateFeed(flow, empty({ date: "2026-10-27", settled: false }), NOW).status).toBe("stale-tail");
      expect(evaluateFeed(flow, empty({ date: "2026-10-27" }), NOW).status).toBe("stale-tail");
    });

    it("never lets a fresh asOf override a stale last dated row", () => {
      const d = { ...doc("2025-10-27"), asOf: { date: "2026-10-27", settled: true } };
      expect(evaluateFeed(flow, d, NOW).status).toBe("stale-tail");
    });
  });

  it("reports a missing file as missing", () => {
    expect(evaluateFeed(flow, null, NOW).status).toBe("missing");
  });

  it("honours maxLastEntryAgeDays overrides and rejects bad values", () => {
    const loose = resolveFeedHealth({ health: { feeds: { "exchange-flow-history.json": { maxLastEntryAgeDays: 400 } } } }).find(
      (f) => f.file === flow.file,
    );
    expect(evaluateFeed(loose, doc("2025-10-27"), NOW).status).toBe("healthy");
    expect(() => resolveFeedHealth({ health: { feeds: { "exchange-flow-history.json": { maxLastEntryAgeDays: 0 } } } })).toThrow(
      /maxLastEntryAgeDays/,
    );
  });

  it("skips the tail check for placeholder and drops disabled feeds", () => {
    const feeds = resolveFeedHealth({
      health: { feeds: { "exchange-flow-history.json": { placeholder: true }, "tier-outflows.json": { disabled: true } } },
    });
    const ph = feeds.find((f) => f.file === "exchange-flow-history.json");
    expect(evaluateFeed(ph, doc("2025-10-27"), NOW).status).toBe("placeholder");
    expect(feeds.some((f) => f.file === "tier-outflows.json")).toBe(false);
  });

  it("does not apply a tail check to feeds without one", () => {
    const lite = resolveFeedHealth({}).find((f) => f.file === "holders-lite.json");
    expect(evaluateFeed(lite, { generatedAt: hoursAgo(1), entries: [{ date: "2020-01-01" }] }, NOW).status).toBe("healthy");
  });
});
