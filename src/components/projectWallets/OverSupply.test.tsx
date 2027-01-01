import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { LedgerReport } from "@/lib/projectWallets";

vi.mock("@/hooks/useProject", () => ({ useProject: () => ({ slug: "x", project: { chains: [] } }) }));
const { OverSupply } = await import("./OverSupply");

const B = 1e9;
const row = (kind: string, address: string, amount: number, sold: number | null) => ({ kind, address, label: address, amount, sold, holds: amount, date: kind === "source" ? null : "2026-12-31" });
const report = {
  ticker: "TKN",
  entities: [{ id: "dao", label: "The DAO" }, { id: "inc", label: "Inc" }],
  holdings: { asOf: "", entities: [{ id: "dao", total: 1 * B, wallets: [] }] },
  limits: { rule: { appliesTo: "dao" }, days: [{ complete: true, reference: 1 * B, limit: 0.05 * B, close: 0.001 }] },
  network: {
    label: "Net", onNetwork: 2 * B, reserve: 45 * B, daily: [{ date: "2026-12-31", out: 3 * B, in: 0 }],
    over: { supply: 100 * B, amount: 3 * B, rows: [row("source", "0xa", 2 * B, null), row("recipient", "0xb", 1.1 * B, 0.1 * B)], sold: 0, small: 0, others: -0.1 * B, onNetwork: [{ label: "Inc wallet", entity: "inc", amount: 1.9 * B }] },
  },
} as unknown as LedgerReport;

describe("OverSupply", () => {
  const text = new JSDOM(renderToStaticMarkup(<OverSupply report={report} />)).window.document.body.textContent ?? "";
  it("says how big it is for the market", () => {
    expect(text).toContain("3.00B TKN is out on other networks on top of the 100B supply");
    expect(text).toMatch(/Worth\$3\.0M.*Trading days3\.0.*Days to sell at the limit60/);
  });
  it("lists who has it and what could follow", () => {
    expect(text).toContain("2.00B has not moved since it was bridged. 1.10B was passed on to other wallets, which have sold 100.0M since.");
    expect(text).toContain("5.00B would be above 100B");
    expect(text).toMatch(/Inc wallet1\.90B.*All other wallets on Net100\.0M/);
    expect(text).toContain("When The DAO spends TKN");
  });
});
