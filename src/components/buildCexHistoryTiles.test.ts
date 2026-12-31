import { describe, expect, it } from "vitest";
import { withExchangeHistory } from "./buildCexHistoryTiles";

const point = (day: string, cex: number | null) => ({ timestamp: `${day}T00:00:00.000Z`, retail: 1, cex });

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
