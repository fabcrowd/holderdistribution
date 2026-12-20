import { describe, expect, it } from "vitest";
import { flowScanHasTargets } from "./flowScanScope.js";

describe("flowScanHasTargets", () => {
  it("is false with no CEX and no DEX addresses", () => {
    expect(flowScanHasTargets(new Set(), new Set())).toBe(false);
  });
  it("is true with either list", () => {
    expect(flowScanHasTargets(new Set(["0xa"]), new Set())).toBe(true);
    expect(flowScanHasTargets(new Set(), new Set(["0xb"]))).toBe(true);
  });
});
