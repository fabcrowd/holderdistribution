import { describe, expect, it } from "vitest";
import { chainScanDeadline } from "./scanBudget.js";

describe("chainScanDeadline", () => {
  it("is unbounded without a budget", () => {
    expect(chainScanDeadline({ startedMs: 0, totalMs: Infinity, nowMs: 5, chainsLeft: 3 })).toBe(Infinity);
  });

  it("gives each chain an equal share of what is left", () => {
    // 1200 s budget, three chains: the first gets 400 s.
    expect(chainScanDeadline({ startedMs: 0, totalMs: 1_200_000, nowMs: 0, chainsLeft: 3 })).toBe(400_000);
  });

  it("hands unused time to the chains after an early finish", () => {
    // Chain 1 finished after 100 s: 1100 s left for two chains, 550 s each.
    expect(chainScanDeadline({ startedMs: 0, totalMs: 1_200_000, nowMs: 100_000, chainsLeft: 2 })).toBe(650_000);
  });

  it("leaves the last chain the whole remainder, never past the total", () => {
    expect(chainScanDeadline({ startedMs: 0, totalMs: 1_200_000, nowMs: 800_000, chainsLeft: 1 })).toBe(1_200_000);
    expect(chainScanDeadline({ startedMs: 0, totalMs: 1_200_000, nowMs: 1_300_000, chainsLeft: 1 })).toBe(1_300_000);
  });

  it("simulated 2026-12-05 night: a slow first chain no longer starves the last one", () => {
    // Ethereum uses its whole share (400 s), Polygon its whole share (400 s): Base still gets 400 s.
    let now = 0;
    const d1 = chainScanDeadline({ startedMs: 0, totalMs: 1_200_000, nowMs: now, chainsLeft: 3 });
    now = d1;
    const d2 = chainScanDeadline({ startedMs: 0, totalMs: 1_200_000, nowMs: now, chainsLeft: 2 });
    now = d2;
    const d3 = chainScanDeadline({ startedMs: 0, totalMs: 1_200_000, nowMs: now, chainsLeft: 1 });
    expect(d3 - d2).toBe(400_000);
  });
});
