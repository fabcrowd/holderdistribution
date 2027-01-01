import { describe, expect, it } from "vitest";
import { ALL, estimatedPush, limitCsv, limitReport, statusOf, summarizeLimit, type LimitDay, type LimitLog } from "@/lib/sellingLimit";

const d = (date: string, a: number, b: number, extra: Partial<LimitDay> = {}): LimitDay => ({ date, reference: 1e9, limit: 50e6, volatility: 0.1, open: 0.001, close: 0.001, change: -0.02, volume: 1e6, sold: { a, b }, complete: true, checked: true, ...extra });
const log: LimitLog = { version: 1, rule: { share: 0.1, maxToken: 50e6, days: 30, minDays: 14, label: "Rule X", appliesTo: "a" }, days: [d("2026-11-30", 0, 90e6), d("2026-12-01", 20e6, 40e6), d("2026-12-02", 0, 60e6), d("2026-12-03", 0, 50e6), d("2026-12-04", 0, 99e6, { complete: false, checked: false })] };
const orgs = [{ id: "a", label: "Org A" }, { id: "b", label: "Org B" }];

describe("selling limit", () => {
  it("exactly the limit is not over; over is certain even when unchecked, within is not", () => {
    expect(log.days.map((x) => statusOf(x, "b"))).toEqual(["over", "near", "over", "near", "over"]);
    expect(statusOf(log.days[1], ALL)).toBe("over");
    expect(statusOf(d("2026-12-05", 1, 0, { checked: false }), "a")).toBe("unchecked");
  });

  it("leaves today's unfinished day out of the totals", () => {
    const s = summarizeLimit(log.days, "b");
    expect([s.days, s.over.length, s.excess]).toEqual([4, 2, 50e6]);
  });

  it("writes a month's report with a verdict per organization", () => {
    const text = limitReport(log, orgs, "2026-12", "TEL");
    expect(text).toContain("Covers Dec 1 to Dec 3 (3 days, UTC)");
    expect(text).toContain("Org A: WITHIN LIMIT");
    expect(text).toContain("Org B: LIMIT EXCEEDED on 1 day\n");
    expect(text).toContain("- Over on Dec 2: sold 60.0M TEL ($60,000), 10.0M over the limit");
    expect(text).toContain("not bound by it");
    const unread = { ...log, days: log.days.map((x) => ({ ...x, checked: false })) };
    expect(limitReport(unread, orgs, "2026-12", "TEL")).toContain("Org A: NOT FULLY CHECKED");
  });

  it("exports every finished day and estimates the push from the square root of size", () => {
    expect(limitCsv(log, orgs).trim().split("\n")).toHaveLength(5);
    expect(estimatedPush(40e6, log.days[0])).toBeCloseTo(0.02);
  });
});
