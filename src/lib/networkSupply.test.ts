import { describe, expect, it } from "vitest";
import { clipOutliers } from "./networkSupply";

const d = (date: string, out: number, inn: number) => ({ date, out, in: inn });

describe("clipOutliers", () => {
  it("cuts one huge day and keeps its full size", () => {
    const r = clipOutliers([d("a", 11, 20), d("b", 5, 5), d("c", 3066, 0)]);
    expect(r.limit).toBe(25);
    expect(r.clipped).toEqual(["c"]);
    expect(r.rows[2]).toMatchObject({ up: 25, down: -0, cut: 3066, out: 3066 });
  });
  it("leaves ordinary days alone, and survives none", () => {
    expect(clipOutliers([d("a", 10, 0), d("b", 0, 4)])).toMatchObject({ clipped: [], limit: 12.5 });
    expect(clipOutliers([]).rows).toEqual([]);
  });
});
