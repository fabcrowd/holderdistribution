import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { LedgerReport } from "@/lib/projectWallets";
import { planLoad, pressureBrief } from "@/lib/pressure";

vi.mock("@/hooks/useProject", () => ({ useProject: () => ({ slug: "x", project: { chains: [] } }) }));
const { DailyPressure } = await import("./DailyPressure");
const { SupplyPlan } = await import("./SupplyPlan");

const M = 1e6;
const day = (date: string, inc: number, complete = true) => ({ date, complete, close: 0.001, change: -0.04, benchmarkChange: -0.01, volumeUsd: complete ? 1 * M : null, sold: { dao: 0, inc, watched: 0 }, soldUsd: inc * 0.001, share: complete ? (inc * 0.001) / (1 * M) : null, soldAt: inc ? { polygon: inc } : {}, venueUsd: complete ? { polygon: 200_000, exchanges: 800_000 } : null, toExchanges: complete ? -5 * M : null });
const report = {
  ticker: "TKN", generated: "2027-01-01T12:00:00Z",
  market: { focusEntity: "inc", benchmarkLabel: "Bitcoin" },
  limits: { days: [{ limit: 50 * M }] },
  pressure: {
    asOf: "2027-01-01T12:00:00Z", price: 0.001, avgVolumeUsd: 1 * M,
    groups: [{ id: "dao", label: "The DAO" }, { id: "inc", label: "Inc" }, { id: "watched", label: "Lenders" }],
    days: [day("2026-12-30", 0), day("2026-12-31", 20 * M), day("2027-01-01", 5 * M, false)],
    venues: [{ id: "polygon", label: "Polygon DEX", kind: "dex", liquidityUsd: 600_000, pools: [], latestUsd: 200_000, avg30Usd: 300_000, sold30: 20 * M, soldShare30: 0.05 }, { id: "exchanges", label: "Exchanges", kind: "cex", liquidityUsd: null, pools: [], latestUsd: 800_000, avg30Usd: 900_000, sold30: 0, soldShare30: 0 }],
    exchanges: [{ exchange: "Big", pair: "TKN/USDT", volumeUsd: 250_000, spread: 0.008, depthUp: 2000, depthDown: 3000, flagged: true }],
    depth: { down: 25_000, up: 18_000 }, liquidityUsd: 600_000,
    holders: [{ id: "dao", label: "The DAO", amount: 900 * M }, { id: "inc", label: "Inc", amount: 2800 * M }],
  },
  network: { label: "Net", plan: { title: "The plan", url: "https://example.org/p", original: 100e9, issued: 5e9, total: 105e9, planned: 15e9, totalAfter: 120e9, parts: [], schedule: [{ year: 2027, amount: 7.3e9 }], upgrade: { done: 46e9, limit: 80e9, room: 34e9, left: 54e9, perDay: 1e9, settles: "2028-09" }, price: { plan: 0.002, now: 0.001, change: -0.5 }, budget: { year: 2027, label: "2027 costs", usd: 6 * M, token: 3e9, tokenNow: 6e9 } } },
} as unknown as LedgerReport;
const text = (el: React.ReactElement) => new JSDOM(renderToStaticMarkup(el)).window.document.body.textContent ?? "";

describe("DailyPressure", () => {
  it("leads with the last finished day and where the selling landed", () => {
    const t = text(<DailyPressure report={report} />);
    expect(t).toContain("Dec 31: tracked wallets sold 20.0M TKN ($20.0K), 2.0% of all trading.");
    expect(t).toContain("Price −4.0% that day, Bitcoin −1.0%. The selling was 10.0% of Polygon DEX trading. Today so far: 5.0M TKN sold.");
    expect(t).toMatch(/Inc20\.0M20\.0M20\.0M2\.80B/);
    expect(t).toContain("Moves the price 2%$25.0K");
    expect(t).toContain("20.0M TKN a day, about $20.0K at today's price, 2.0% of average daily trading");
    expect(t).toContain("flagged as unusual by CoinGecko");
  });
  it("works out the brief from finished days only", () => {
    const b = pressureBrief(report.pressure!);
    expect(b).toMatchObject({ sold: 20 * M, today: { sold: 5 * M }, total: { day: 20 * M, week: 20 * M, month: 20 * M, share30: 0.01 }, depthShare: 0.8 });
    expect(planLoad(report)).toMatchObject({ year: 2027, perDay: 20 * M });
  });
});

describe("SupplyPlan", () => {
  it("states the private total and holds the plan's assumptions against today", () => {
    const t = text(<SupplyPlan report={report} />);
    expect(t).toContain("105.00B TKN exists today: the original 100.00B plus 5.00B issued on Net.");
    expect(t).toContain("15.00B more is planned, which would make 120.00B.");
    expect(t).toContain("46.00B has been upgraded so far, and the plan holds up to 80.00B: 34.00B of room is left. At the last week's pace (1.00B a day) the room lasts 34 days. Final count: September 2028.");
    expect(t).toContain("Today it is $0.00100, 50% lower. The $6.0M budgeted for 2027 costs was planned as 3.00B TKN; at today's price it costs 6.00B.");
  });
});
