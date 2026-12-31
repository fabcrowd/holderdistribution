import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import DistributionAnalysisWidget from "./DistributionAnalysisWidget";
import type { HolderLiteSnapshot } from "@/hooks/useHolderSnapshot";
import { resolvePeriod, type PagePeriod } from "@/lib/period";

const env = vi.hoisted(() => ({ phone: false, dust: "1" as string | null }));

vi.mock("@/hooks/useMediaQuery", () => ({
  PHONE_QUERY: "(max-width: 639px)",
  useMediaQuery: () => env.phone,
}));
vi.mock("@/hooks/useProject", () => ({
  useProject: () => ({ project: { ticker: "ZBCN", chains: [{ key: "ethereum", label: "Ethereum" }] } }),
}));
vi.mock("@/hooks/useProjectCopy", () => ({
  useProjectCopy: () => ({ ticker: "ZBCN", tiers: [] }),
}));
const history = vi.hoisted(() => ({
  baseline: undefined as unknown,
  afterBreak: undefined as unknown,
  events: [] as unknown[],
}));
vi.mock("@/hooks/useHolderHistoricalDelta", () => ({
  useHolderHistoricalDelta: ({ breakMs }: { breakMs?: number }) => ({ data: breakMs == null ? history.baseline : history.afterBreak }),
}));
vi.mock("@/hooks/useExchangeView", () => ({ useExchangeView: () => ({ history: undefined, view: null }) }));
vi.mock("@/hooks/useClassificationChangelog", async () => {
  const lib = await import("@/lib/classificationChangelog");
  return {
    getEventsAffecting: lib.getEventsAffecting,
    useClassificationChangelog: () => ({ data: { schemaVersion: 1, generatedAt: "", events: history.events } }),
  };
});
vi.mock("@/components/TierFlowDiagram", () => ({
  TierFlowDiagram: ({ infoPrefix }: { infoPrefix?: string }) => <div data-testid="tier-flow" data-prefix={infoPrefix} />,
}));
vi.mock("@/components/DexSwaps", () => ({ DexSwaps: () => <div data-testid="dex-swaps" /> }));
vi.mock("@/components/MethodologyInfo", () => ({ MethodologyInfo: () => null }));
vi.mock("@/lib/holderTiers", () => ({ dustFloorText: () => env.dust }));

const distribution = [
  { label: "1-10", count: 5, totalBalance: 10, percent: 40 },
  { label: "10+", count: 2, totalBalance: 20, percent: 60 },
];
const snapshot = {
  views: { combined: { distribution }, ethereum: { distribution } },
} as unknown as HolderLiteSnapshot;

const WEEK = resolvePeriod("7d", Date.parse("2026-11-04"));
const render = (selectedView: "combined" | "ethereum", period: PagePeriod | null = WEEK) =>
  renderToStaticMarkup(
    <DistributionAnalysisWidget snapshot={snapshot} selectedView={selectedView} period={period ?? undefined} />,
  );

const STACKED_CHART = "% of retail by balance range";

describe("DistributionAnalysisWidget layout", () => {
  beforeEach(() => {
    env.phone = false;
    env.dust = "1";
  });

  it("says sub-floor dust is counted in the lowest tier when the floor is above 0", () => {
    expect(render("combined")).toContain(
      "Retail only, excluding exchange &amp; hot wallets. Sub-1-ZBCN dust wallets are counted in the lowest tier.",
    );
  });

  it("drops the dust sentence when tiers start at 0", () => {
    env.dust = null;
    const html = render("combined");
    expect(html).toContain('data-prefix="Retail only, excluding exchange &amp; hot wallets."');
    expect(html).not.toContain("dust");
  });

  it("phone, All chains: uses the same stacked chart and table as the Ethereum view", () => {
    env.phone = true;
    const allChains = render("combined");
    const ethereum = render("ethereum");
    expect(allChains).toContain(STACKED_CHART);
    expect(ethereum).toContain(STACKED_CHART);
    expect(allChains).toContain("<table");
    expect(ethereum).toContain("<table");
  });

  it("phone, All chains: keeps the tier-flow diagram below the table", () => {
    env.phone = true;
    const html = render("combined");
    expect(html).toContain('data-testid="tier-flow"');
    expect(html.indexOf("<table")).toBeLessThan(html.indexOf('data-testid="tier-flow"'));
    expect(html).not.toContain('data-testid="dex-swaps"');
  });

  it("phone, Ethereum: no tier-flow diagram and no DEX fallback", () => {
    env.phone = true;
    const html = render("ethereum");
    expect(html).not.toContain('data-testid="tier-flow"');
    expect(html).not.toContain('data-testid="dex-swaps"');
  });

  it("desktop, All chains: the tier-flow diagram replaces the stacked chart", () => {
    const html = render("combined");
    expect(html).toContain('data-testid="tier-flow"');
    expect(html).not.toContain(STACKED_CHART);
  });

  it("measures tier changes from a reclassification day and notes it in the column headers", () => {
    env.phone = true;
    history.baseline = { referenceDate: "2026-10-28", distribution };
    history.afterBreak = {
      referenceDate: "2026-10-29",
      holderCount: 1,
      totalBalance: 1,
      sinceMs: Date.parse("2026-10-29"),
      throughMs: null,
      reason: "reclassified",
      breakMs: Date.parse("2026-10-29"),
      distribution: [{ label: "1-10", count: 3, totalBalance: 8 }, { label: "10+", count: 2, totalBalance: 20 }],
    };
    history.events = [
      {
        id: "r",
        date: "2026-10-29",
        type: "cex-relabel",
        summary: "stub",
        affects: { artifacts: [], metrics: ["retail.count", "retail.balance"] },
        backfillStatus: "not-planned",
      },
    ];
    const html = render("combined");
    history.baseline = undefined;
    history.afterBreak = undefined;
    history.events = [];
    const table = html.slice(html.indexOf("<table"));
    expect(table).toContain('data-metric="tierWallets" data-value="2"');
    expect(table.match(/>since Oct 29</g)).toHaveLength(2);
    expect(table).not.toContain('data-testid="withheld-cell"');
    expect(html).toContain("(since Oct 29)");
    expect(html).toContain("Change = end minus start.");
  });

  it("phone, All chains with no range: stacked chart plus DEX fallback, no diagram", () => {
    env.phone = true;
    const html = render("combined", null);
    expect(html).toContain(STACKED_CHART);
    expect(html).toContain('data-testid="dex-swaps"');
    expect(html).not.toContain('data-testid="tier-flow"');
  });
});
