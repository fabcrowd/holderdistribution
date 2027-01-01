import { describe, expect, it } from "vitest";
import { cexFlowsFallbackUsable } from "./cexComparison";
import { RANGES, resolvePeriod, type RangeId } from "./period";

const at = (id: RangeId) => resolvePeriod(id, Date.UTC(2026, 0, 30));

describe("cexFlowsFallbackUsable", () => {
  it("keeps today's behavior when the feed has no comparison key", () => {
    expect(cexFlowsFallbackUsable(undefined, at("1d"))).toBe(true);
    expect(cexFlowsFallbackUsable(null, at("30d"))).toBe(true);
  });
  it("is never usable when the comparison is unavailable", () => {
    expect(cexFlowsFallbackUsable({ available: false, reason: "no prior snapshot" }, at("1d"))).toBe(false);
    expect(cexFlowsFallbackUsable({ available: false }, at("30d"))).toBe(false);
  });
  it("is usable only for the one-day period when the comparison is available", () => {
    for (const { id } of RANGES) {
      expect(cexFlowsFallbackUsable({ available: true, windowDays: 1 }, at(id)), id).toBe(id === "1d");
    }
  });
});
