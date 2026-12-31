import { describe, expect, it } from "vitest";
import { basisDay, breakReasonOn, comparisonFor, seriesBreakIn } from "./periodBreaks";
import type { ClassificationEvent } from "./classificationChangelog";

const day = (d: string) => Date.parse(d);
const event = (date: string, metrics: string[], extra: Partial<ClassificationEvent> = {}): ClassificationEvent => ({
  id: date,
  date,
  type: "cex-relabel",
  summary: "Moved.",
  affects: { artifacts: [], metrics },
  backfillStatus: "not-planned",
  ...extra,
});
const log = (events: ClassificationEvent[]) => ({ schemaVersion: 1, generatedAt: "", events });
const NOW = day("2026-11-20");

describe("seriesBreakIn", () => {
  it("takes the latest of the event day and the data's break day, for the metric only", () => {
    const changelog = log([
      event("2026-11-05", ["a"], { breaksSeries: { metrics: ["a"], at: "2026-11-09" } }),
      event("2026-11-07", ["a"]),
      event("2026-11-12", ["b"]),
    ]);
    const found = seriesBreakIn(changelog, "a", day("2026-11-01"), NOW);
    expect(found.events).toHaveLength(2);
    expect(found.breakMs).toBe(day("2026-11-09"));
  });

  it("ignores backfilled events, events up to the reference day and an unknown reference", () => {
    const changelog = log([event("2026-11-05", ["a"]), event("2026-11-07", ["a"], { backfillStatus: "complete" })]);
    expect(seriesBreakIn(changelog, "a", day("2026-11-05"), NOW)).toEqual({ events: [], breakMs: undefined });
    expect(seriesBreakIn(changelog, "a", NaN, NOW)).toEqual({ events: [], breakMs: undefined });
  });
});

describe("basisDay and breakReasonOn", () => {
  it("does not let an earlier data day move a break back", () => {
    expect(basisDay(event("2026-11-05", ["a"], { breaksSeries: { metrics: ["a"], at: "2026-11-02" } }))).toBe(day("2026-11-05"));
  });
  it("says remeasured only when every event on the break day is a measurement change", () => {
    const other = event("2026-11-05", ["a"], { type: "other" });
    expect(breakReasonOn([other], day("2026-11-05"))).toBe("remeasured");
    expect(breakReasonOn([other, event("2026-11-05", ["a"])], day("2026-11-05"))).toBe("reclassified");
  });
});

describe("comparisonFor", () => {
  const events = [event("2026-11-05", ["a"])];
  it("uses the row after the break, otherwise keeps the baseline and withholds", () => {
    expect(comparisonFor({ n: 1 }, { n: 2 }, events, "n")).toEqual({ row: { n: 2 }, withheld: [] });
    expect(comparisonFor({ n: 1 }, null, events, "n")).toEqual({ row: { n: 1 }, withheld: events });
    expect(comparisonFor<{ n: number | null }>({ n: 1 }, { n: null }, events, "n").withheld).toBe(events);
    expect(comparisonFor({ n: 1 }, null, [], "n")).toEqual({ row: { n: 1 }, withheld: [] });
  });
});
