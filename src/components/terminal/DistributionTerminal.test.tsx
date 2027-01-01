import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DistributionTerminal } from "./DistributionTerminal";
import type { HolderLiteSnapshot } from "@/hooks/useHolderSnapshot";
import { resolvePeriod } from "@/lib/period";

const proj = vi.hoisted(() => ({ holders: undefined as unknown }));
vi.mock("@/hooks/useProject", () => ({ useProject: () => ({ project: { ticker: "ZBCN", holders: proj.holders } }) }));
vi.mock("@/hooks/useProjectCopy", () => ({ useProjectCopy: () => ({ t: (s: string) => s.replace(/\{ticker\}/g, "ZBCN") }) }));
const baseline = vi.hoisted(() => ({ data: undefined as unknown, afterBreak: undefined as unknown }));
vi.mock("@/hooks/useHolderHistoricalDelta", () => ({
  useHolderHistoricalDelta: ({ breakMs }: { breakMs?: number }) => ({ data: breakMs == null ? baseline.data : baseline.afterBreak }),
}));
vi.mock("@/hooks/useExchangeView", () => ({ useExchangeView: () => ({ history: undefined, view: null }) }));
const changes = vi.hoisted(() => ({ events: [] as unknown[] }));
vi.mock("@/hooks/useClassificationChangelog", async () => {
  const lib = await import("@/lib/classificationChangelog");
  return {
    getEventsAffecting: lib.getEventsAffecting,
    useClassificationChangelog: () => ({ data: { schemaVersion: 1, generatedAt: "", events: changes.events } }),
  };
});
const RELABEL = {
  id: "r",
  date: "2026-10-29",
  type: "cex-relabel",
  summary: "stub",
  affects: { artifacts: [], metrics: ["retail.count", "retail.balance"] },
  backfillStatus: "not-planned",
};
vi.mock("@/components/tierflow/useTierGeometry", () => ({ useTierGeometry: () => ({ tiers: ["1-10", "10+"] }) }));
vi.mock("@/hooks/useMotion", () => ({ useIntro: () => false, useChartIntro: () => false }));
const flow = vi.hoisted(() => ({ ready: true, fields: [] as unknown[], avail: { hasTransitions: true, hasOutflows: true }, days: null as unknown }));
vi.mock("@/components/tierflow/useFlowField", () => ({ useFlowField: () => ({ fields: flow.fields, ready: flow.ready, avail: flow.avail, crossingsDays: flow.days }) }));
vi.mock("@/components/InfoTip", () => ({
  InfoTip: ({ content, label }: { content: unknown; label: string }) => <span data-info={label}>{typeof content === "string" ? content : null}</span>,
}));
vi.mock("@/components/TierFlowDiagram", () => ({ TierFlowDiagram: () => <div data-testid="tier-flow" /> }));

const snapshot = {
  views: {
    combined: {
      distribution: [
        { label: "1-10", count: 5, previousCount: 3, totalBalance: 10, percent: 40 },
        { label: "10+", count: 2, totalBalance: 20, percent: 60 },
      ],
    },
  },
} as unknown as HolderLiteSnapshot;

baseline.data = { distribution: [{ label: "1-10", count: 3, totalBalance: 8 }, { label: "10+", count: 2, totalBalance: 20 }] };

const noCause = { inTotal: 0, total: 0 };
flow.fields = [
  { label: "1-10", index: 0, addedCount: 20, removedCount: 25, cause: noCause },
  { label: "10+", index: 1, addedCount: 4, removedCount: 1, cause: noCause },
];

const WEEK = resolvePeriod("7d", Date.parse("2026-11-04"));

const render = () =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <DistributionTerminal snapshot={snapshot} snapshotError={false} selectedView="combined" period={WEEK} />
    </QueryClientProvider>,
  );

describe("DistributionTerminal dust note", () => {
  const DUST = "sub-1-ZBCN dust wallets are counted in the lowest tier.";
  it("keeps the exact sentence for tiers whose floor is 1", () => {
    proj.holders = undefined;
    const html = render();
    expect(html).toContain(`Retail only; ${DUST}`);
  });
  it("omits the sentence when the lowest tier starts at 0", () => {
    proj.holders = {
      distributionTiers: [
        { label: "1+", min: 1, max: null },
        { label: "<1", min: 0, max: 1 },
      ],
      balanceRanges: [{ label: "<1", min: 0, max: 1 }, { label: "1+", min: 1, max: null }],
    };
    const html = render();
    expect(html).not.toContain("dust wallets");
    expect(html).toContain("Retail only.");
    proj.holders = undefined;
  });
});

describe("DistributionTerminal", () => {
  it("keeps the net-change chart behind a collapsed Details accordion", () => {
    const html = render();
    expect(html).toContain('data-testid="distribution-details"');
    expect(html).toContain("Details: net wallets by tier");
    expect(html).not.toContain('data-testid="panel-net-change"');
  });
  it("drops the always-visible explainer paragraph and uses the project ticker", () => {
    const html = render();
    expect(html).not.toContain('data-testid="tier-flows-explainer"');
    expect(html).not.toContain("TEL");
    expect(html).toContain("ZBCN");
  });
  it("panel header shows only the range: a total net across tiers is always 0, so none is printed", () => {
    const html = render();
    expect(html).toContain("7D");
    expect(html).not.toContain("tiers gained");
    expect(html).not.toContain("net over");
    expect(html).not.toContain("†");
  });
  it("labels the flows panel with the feed's days, not the picker, when they differ", () => {
    const panel = (html: string) => html.slice(html.indexOf('data-testid="panel-tier-flows"'), html.indexOf('data-testid="tier-flow"'));
    expect(panel(render())).toContain(">7D</span>");
    flow.days = { fromMs: Date.parse("2026-10-30"), toMs: Date.parse("2026-11-02") };
    const html = panel(render());
    flow.days = null;
    expect(html).toContain(">Oct 30 to Nov 2</span>");
    expect(html).not.toContain(">7D</span>");
  });
  it("explains withheld tier changes once, with a dash in each cell", () => {
    const before = baseline.data;
    baseline.data = { ...(before as object), referenceDate: "2026-10-28" };
    changes.events = [RELABEL];
    const html = render();
    baseline.data = before;
    changes.events = [];
    const text = html.replace(/<[^>]*>/g, " ");
    expect(text.match(/Changes are not comparable across these days: wallets were reclassified on Oct 29/g)).toHaveLength(1);
    expect(text).not.toContain("not comparable, reclassified");
    expect(html.match(/data-testid="withheld-cell"/g)).toHaveLength(4);
  });
  it("measures tier changes from the reclassification day, noted in the column headers only", () => {
    const before = baseline.data;
    baseline.data = { ...(before as object), referenceDate: "2026-10-28" };
    baseline.afterBreak = {
      referenceDate: "2026-10-29",
      holderCount: 1,
      totalBalance: 1,
      sinceMs: Date.parse("2026-10-29"),
      throughMs: null,
      reason: "reclassified",
      breakMs: Date.parse("2026-10-29"),
      distribution: [{ label: "1-10", count: 4, totalBalance: 9 }, { label: "10+", count: 2, totalBalance: 20 }],
    };
    changes.events = [RELABEL];
    const html = render();
    baseline.data = before;
    baseline.afterBreak = undefined;
    changes.events = [];
    const table = html.slice(html.indexOf('data-testid="panel-tiers"'));
    expect(table).toContain('data-metric="tierWallets" data-value="1"');
    expect(table).not.toContain('data-testid="withheld-cell"');
    expect(table.match(/>since Oct 29</g)).toHaveLength(2);
    expect(table.slice(table.indexOf("<tbody"))).not.toContain("since Oct 29");
  });
  it("says what Change and Net each measure", () => {
    const html = render();
    expect(html).toContain("Change = end minus start");
    expect(html).toContain("Net = in minus out");
    expect(html).toContain('data-metric="tierWallets"');
  });
  it("omits the Details accordion until the flows are ready", () => {
    flow.ready = false;
    const bare = { views: { combined: { distribution: [{ label: "1-10", count: 5, totalBalance: 10, percent: 100 }] } } } as unknown as HolderLiteSnapshot;
    baseline.data = undefined;
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <DistributionTerminal snapshot={bare} snapshotError={false} selectedView="combined" period={WEEK} />
      </QueryClientProvider>,
    );
    expect(html).not.toContain('data-testid="distribution-details"');
    flow.ready = true;
    baseline.data = { distribution: [{ label: "1-10", count: 3, totalBalance: 8 }, { label: "10+", count: 2, totalBalance: 20 }] };
  });
  it("renders a dash, not NaN or 0, for a tier whose count and percent are unknown", () => {
    const holes = { views: { combined: { distribution: [{ label: "1-10", totalBalance: 10 }] } } } as unknown as HolderLiteSnapshot;
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <DistributionTerminal snapshot={holes} snapshotError={false} selectedView="combined" period={WEEK} />
      </QueryClientProvider>,
    );
    expect(html).not.toContain("NaN");
    const row = html.slice(html.indexOf('data-tier="1-10"'));
    expect(row.slice(0, row.indexOf("</tr>"))).toContain("—");
    expect(row.slice(0, row.indexOf("</tr>"))).not.toContain("%</td>");
  });
  it("gives the Tiers table the full row when nothing is selected", () => {
    expect(render()).toContain("grid-cols-1");
  });
  it("omits the Details accordion when the wallet-crossings feed is missing (no zero-length bars)", () => {
    flow.avail = { hasTransitions: false, hasOutflows: true };
    const html = render();
    flow.avail = { hasTransitions: true, hasOutflows: true };
    expect(html).not.toContain('data-testid="distribution-details"');
  });
});
