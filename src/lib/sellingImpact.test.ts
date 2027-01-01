import { describe, expect, it } from "vitest";
import { impactVerdict, sellingImpact, sellingRuns, type MarketDay } from "@/lib/sellingImpact";

const D0 = Date.parse("2026-10-01T00:00:00Z");
/** One day: share of volume sold by "x", and the price move. */
const md = (i: number, share: number, change: number, complete = true): MarketDay => ({
  date: new Date(D0 + i * 86400_000).toISOString().slice(0, 10), open: 1, close: 1 + change, change, benchmarkChange: complete ? 0 : null,
  volume: complete ? 1000 : null, complete, limit: 50, sold: { x: share * 1000 }, share: complete ? { x: share } : null,
});

describe("sellingImpact", () => {
  const worse = [...Array.from({ length: 10 }, (_, i) => md(i, 0.1, i === 0 ? 0.01 : -0.04)), ...Array.from({ length: 20 }, (_, i) => md(10 + i, 0, i % 2 ? 0.02 : -0.01))];

  it("says over-limit days are worse only when both the size and the frequency of drops differ", () => {
    const i = sellingImpact(worse, "x");
    expect(i.groups.map((g) => [g.key, g.days, g.downDays])).toEqual([["over", 10, 9], ["within", 0, 0], ["none", 20, 10]]);
    const v = impactVerdict(i, "Org X");
    expect(v.headline).toBe("The price usually fell when Org X sold more than the limit.");
    expect(v.caveat).toContain("1 of the 10 biggest drops came on days with little or no selling");

    const same = worse.map((d) => (d.share!.x ? { ...d, change: d.date.endsWith("1") ? 0.02 : 0.005, close: 1.005 } : d));
    expect(impactVerdict(sellingImpact(same, "x"), "Org X").headline).toMatch(/no worse/);
  });

  it("refuses to judge on a handful of over-limit days", () => {
    expect(impactVerdict(sellingImpact(worse.slice(7), "x"), "Org X").headline).toMatch(/Too few/);
  });

  it("leaves today's unfinished day out of every number", () => {
    expect(sellingImpact([...worse, md(30, 0.9, -0.5, false)], "x")).toEqual(sellingImpact(worse, "x"));
  });

  it("joins a stretch over one quiet day, not two", () => {
    const s = [0.1, 0, 0.1, 0, 0, 0.1].map((x, i) => md(i, x, 0));
    expect(sellingRuns(s, "x").map((r) => [r.from, r.to])).toEqual([["2026-10-01", "2026-10-03"], ["2026-10-06", "2026-10-06"]]);
  });
});
