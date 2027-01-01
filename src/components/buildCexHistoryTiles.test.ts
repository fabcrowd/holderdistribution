import { describe, expect, it } from "vitest";
import type { ClassificationChangelog } from "@/lib/classificationChangelog";
import { resolvePeriod } from "@/lib/period";
import { buildCexHistoryTiles, withExchangeHistory } from "./buildCexHistoryTiles";

const point = (day: string, cex: number | null) => ({ timestamp: `${day}T00:00:00.000Z`, retail: 1, cex });

describe("a tile's measured-from day", () => {
  const dayMs = (i: number) => Date.UTC(2026, 2, 1 + i);
  const entries = Array.from({ length: 31 }, (_, i) => ({
    date: new Date(dayMs(i)).toISOString().slice(0, 10),
    exchanges: { A: 5000 + i },
    total: 5000 + i,
  }));
  const period = resolvePeriod("30d", dayMs(30));
  const reclassified = (day: number): ClassificationChangelog => ({
    schemaVersion: 1,
    generatedAt: "",
    events: [
      {
        id: "e",
        date: new Date(dayMs(day)).toISOString().slice(0, 10),
        type: "cex-relabel",
        summary: "s",
        affects: { artifacts: ["cex-balance-history.json"], metrics: ["cexBalance"] },
        backfillStatus: "not-planned" as const,
      },
    ],
  });

  it("is the day the change starts when that is after the sparkline's first", () => {
    const [tile] = buildCexHistoryTiles(entries, period, 1000, reclassified(20));
    expect(tile.series[0].timestamp).toBeLessThan(dayMs(20));
    expect(tile.measuredFromMs).toBe(dayMs(20));
    expect(tile.change).toBe(10);
  });

  it("is unset when the change covers the whole sparkline", () => {
    expect(buildCexHistoryTiles(entries, period, 1000)[0].measuredFromMs).toBeNull();
  });
});

describe("withExchangeHistory", () => {
  const history = [{ date: "2026-03-02", exchanges: { A: 70 }, total: 70 }];

  const moved = ["B"];

  it("takes the exchange level from the adjusted history, by day", () => {
    expect(withExchangeHistory([point("2026-03-02", 100)], history, moved)).toEqual([point("2026-03-02", 70)]);
  });

  it("leaves a day or a series the history cannot supply unknown, never unadjusted", () => {
    expect(withExchangeHistory([point("2026-03-01", 100)], history, moved)[0].cex).toBeNull();
    expect(withExchangeHistory([point("2026-03-02", 100)], undefined, moved)[0].cex).toBeNull();
    expect(withExchangeHistory([point("2026-03-02", 100)], history, undefined)[0].cex).toBe(70);
    expect(withExchangeHistory([point("2026-03-02", null)], history, moved)[0].cex).toBeNull();
  });

  it("keeps the series, including days before the exchange history, when no exchange moved", () => {
    expect(withExchangeHistory([point("2026-03-01", 100)], history, [])).toEqual([point("2026-03-01", 100)]);
  });
});
