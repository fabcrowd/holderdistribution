import { describe, expect, it } from "vitest";
import { historyStartsAfterRange } from "./historyStart";
import { resolvePeriod } from "./period";

const DAY = 86_400_000;
const last = Date.parse("2026-10-29T00:00:00Z");
const quarter = resolvePeriod("90d", last);

describe("historyStartsAfterRange", () => {
  it("returns the first timestamp when the data starts well after the range start", () => {
    const first = Date.parse("2026-10-25T00:00:00Z");
    expect(historyStartsAfterRange(first, quarter)).toBe(first);
  });

  it("returns null when the data covers the range (within the slack)", () => {
    expect(historyStartsAfterRange(last - 89 * DAY, quarter)).toBeNull();
    expect(historyStartsAfterRange(last - 400 * DAY, quarter)).toBeNull();
  });

  it("returns null for missing input", () => {
    expect(historyStartsAfterRange(undefined, quarter)).toBeNull();
  });
});
