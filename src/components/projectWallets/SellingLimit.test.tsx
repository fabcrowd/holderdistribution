import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { LedgerReport } from "@/lib/projectWallets";
import { limitHeadline, monthGrid, type LimitDay } from "@/lib/sellingLimit";

vi.mock("@/hooks/useProject", () => ({ useProject: () => ({ slug: "tel", project: { chains: [] } }) }));
const { SellingLimit } = await import("./SellingLimit");
const { OrgPayments, SellingImpact } = await import("./SellingImpact");

const day = (n: number, inc: number, extra: Partial<LimitDay> = {}): LimitDay & { benchmarkChange: number; share: Record<string, number> } => ({
  date: `2026-12-${String(n).padStart(2, "0")}`, reference: 1e9, limit: 50e6, volatility: 0.1, open: 0.001, close: 0.001, change: inc > 50e6 ? -0.04 : 0.01, benchmarkChange: 0,
  volume: 1e6, sold: { a: 0, b: inc }, share: { a: 0, b: (inc * 0.001) / 1e6 }, complete: true, checked: true, ...extra,
});
const orgs = [{ id: "a", label: "Org A" }, { id: "b", label: "Org B" }];
const make = (days: ReturnType<typeof day>[]) => ({
  slug: "tel", ticker: "TEL", historyDays: 90, entities: orgs, market: { benchmarkLabel: "Bitcoin", focusEntity: "b", days },
  limits: { version: 1, rule: { share: 0.1, maxToken: 50e6, days: 30, minDays: 14, label: "Rule X" }, days },
  holdings: { asOf: "2026-12-31T00:00:00Z", entities: [{ id: "b", total: 1e9, wallets: [] }] },
  deals: [{ date: "2026-12-30", from: "a", to: "b", amount: 5e9, symbol: "TEL", usd: 9e6, title: "Share purchase" }],
  byWindow: { "90d": { entities: [{ id: "b", label: "Org B", sold: { total: 400e6 } }] } },
  payments: [{ date: "2026-12-01", time: 1, from: "a", to: "b", asset: "token", symbol: "TEL", amount: 100e6, usd: 100_000, chain: "x", hash: "0x1" }, { date: "2026-12-01", time: 1, from: "a", to: "b", asset: "stable", symbol: "USDC", amount: 50_000, usd: 50_000, chain: "x", hash: "0x2" }],
}) as unknown as LedgerReport;
const textOf = (el: JSX.Element) => new JSDOM(renderToStaticMarkup(el)).window.document.body.textContent ?? "";

describe("selling limit view", () => {
  it("opens with the answer for the latest full day and counts days over per organization", () => {
    const text = textOf(<SellingLimit report={make([day(1, 60e6), day(2, 10e6), day(3, 5e6, { complete: false, checked: false })])} />);
    expect(text).toContain("Nobody sold more than the limit on Dec 2.");
    expect(text).toMatch(/Org B1day over the limit, out of 2/);
    expect(text).toMatch(/Org A0days over the limit, out of 2/);
    expect(text).toContain("1 day over");
    expect(text).toContain("Still holds: 1.00B TEL ($1.0M), 20 days of selling at the limit");
    expect(textOf(<SellingLimit report={make([day(1, 60e6)])} />)).toContain("Org B sold more than the limit on Dec 1.");
  });

  it("never says nobody went over when the day was not fully read", () => {
    expect(limitHeadline(day(4, 0, { checked: false }), orgs)).toMatchObject({ status: "unchecked" });
  });

  it("lays a month out in weeks from Sunday", () => {
    const g = monthGrid("2026-12"); // Dec 1, 2026 is a Tuesday
    expect(g.slice(0, 3)).toEqual([null, null, "2026-12-01"]);
    expect(g).toHaveLength(33);
  });

  it("shows price moves per kind of day, and payments split by token against what was sold", () => {
    const report = make([...Array.from({ length: 6 }, (_, i) => day(i + 1, 60e6)), ...Array.from({ length: 8 }, (_, i) => day(i + 7, 0))]);
    const price = textOf(<SellingImpact report={report} />);
    expect(price).toContain("The price usually fell when Org B sold more than the limit.");
    expect(price).toContain("Price fell on 6 of 6");
    expect(price).toContain("not proof of cause");
    const paid = textOf(<OrgPayments report={report} />);
    expect(paid).toContain("Org A paid Org B $150.0K");
    expect(paid).toContain("Stablecoins: $50.0K");
    expect(paid).toContain("Share purchase: 5.00B TEL ($9.0M at the agreed price)");
    expect(paid).toContain("at most 25% of what it sold");
  });
});
