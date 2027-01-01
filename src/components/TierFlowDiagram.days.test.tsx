import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TierFlowDiagram, type TierMetric } from "./TierFlowDiagram";
import { resolvePeriod } from "@/lib/period";

const feeds = vi.hoisted(() => ({ outflows: null as unknown, transitions: null as unknown }));

vi.mock("@/hooks/useTierOutflows", async (importActual) => {
  const actual = await importActual<typeof import("@/hooks/useTierOutflows")>();
  return {
    ...actual,
    useTierOutflows: () => ({ data: feeds.outflows, window: actual.outflowsWindow(feeds.outflows as never, "30d"), throughMs: actual.lastCompleteDayMs(feeds.outflows as never), isPending: false, isError: false }),
  };
});
vi.mock("@/hooks/useHolderTransitions", async (importActual) => {
  const actual = await importActual<typeof import("@/hooks/useHolderTransitions")>();
  return {
    ...actual,
    useHolderTransitions: () => ({ data: feeds.transitions, window: actual.transitionsWindow(feeds.transitions as never, "30d"), isPending: false, isError: false }),
  };
});
vi.mock("@/hooks/useExchangeFlow", () => ({ useExchangeFlow: () => ({ data: [] }) }));
vi.mock("@/hooks/useClassificationChangelog", () => ({
  useClassificationChangelog: () => ({ data: undefined }),
  getEventsAffecting: () => [],
}));
vi.mock("@/hooks/useProject", () => ({ useProject: () => ({ project: { ticker: "ZBCN", chains: [] } }) }));
vi.mock("@/hooks/useProjectCopy", () => ({ useProjectCopy: () => ({ ticker: "ZBCN", t: (s: string) => s }) }));
vi.mock("@/components/tierflow/useTierGeometry", async () => {
  const geometry = await import("@/components/tierflow/geometry");
  return {
    useTierGeometry: () => ({ tiers: ["A", "B"], tierIndex: (l: string) => ["A", "B"].indexOf(l), canvasH: geometry.CANVAS_H, sideTop: () => 0, sideCenterY: () => 0 }),
  };
});
vi.mock("@/hooks/useMotion", () => ({ useChartIntro: () => false }));
vi.mock("@/hooks/useMediaQuery", () => ({ PHONE_QUERY: "(max-width: 639px)", useMediaQuery: () => false }));

const period = resolvePeriod("30d", Date.parse("2026-06-30"));
// Both the 30D and the 1D keys, so a 1D render still has a window to draw.
const range = (from: string, to: string) => ({ "30": { from, to, tiers: {}, matrix: {} }, "1": { from: to, to, tiers: {}, matrix: {} } });

const render = (metric: TierMetric, over = period) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <TierFlowDiagram period={over} rows={[]} metric={metric} onMetricChange={() => undefined} />
    </QueryClientProvider>,
  );

describe("TierFlowDiagram covered days", () => {
  beforeEach(() => {
    feeds.outflows = { complete: true, ranges: range("2026-06-01", "2026-06-30") };
    feeds.transitions = { ranges: range("2026-05-31", "2026-06-30") };
  });

  it("prints nothing extra when both feeds cover the period", () => {
    for (const metric of ["wallets", "tel"] as const) {
      const html = render(metric);
      expect(html).not.toContain('data-testid="period-note"');
      expect(html).not.toContain('data-testid="tier-flows-incomplete"');
      expect(html).toContain("Retail distribution by balance tier, 30D");
    }
  });

  it("names each mode's own days, never the picker's label, when they differ", () => {
    feeds.transitions = { ranges: range("2026-06-10", "2026-06-30") };
    const wallets = render("wallets");
    expect(wallets).toContain(">since Jun 10</span>");
    // The two kinds cover different days, so no heading label covers both.
    expect(wallets).toContain("<li>Retail distribution by balance tier</li>");
    expect(wallets).toContain("Net wallets (since Jun 10):");
    expect(wallets).toContain("Net ZBCN (30D):");
    expect(render("tel")).not.toContain('data-testid="period-note"');
  });

  it("labels token figures with the outflows feed's days and wallet figures with the crossings days", () => {
    // Token days start at Jun 5 (26 counted days), wallet days at Jun 10.
    feeds.transitions = { ranges: range("2026-06-10", "2026-06-30") };
    feeds.outflows = { complete: true, ranges: { "30": { from: "2026-06-01", to: "2026-06-30", tiers: {}, totalDays: 26 } } };
    for (const metric of ["wallets", "tel"] as const) {
      const html = render(metric);
      expect(html).toContain("Net wallets (since Jun 10):");
      expect(html).toContain("Net ZBCN (since Jun 5):");
    }
  });

  it("names the feed's last complete day, not its build time", () => {
    feeds.outflows = { complete: false, generatedAt: "2026-06-30T08:00:00Z", asOf: { date: "2026-06-18" }, ranges: range("2026-06-01", "2026-06-18") };
    const html = render("tel");
    expect(html).toContain("Flows through Jun 18");
    expect(html).not.toContain("Flows as of");
  });

  it("says once that an incomplete feed is complete through its settled day", () => {
    feeds.outflows = { complete: false, asOf: { date: "2026-06-18" }, ranges: range("2026-06-01", "2026-06-18") };
    const html = render("tel");
    expect(html.split("ZBCN flow figures are complete through Jun 18.")).toHaveLength(2);
    // The same line in wallets mode, with nothing added about wallet counts.
    expect(render("wallets").split("ZBCN flow figures are complete through Jun 18.")).toHaveLength(2);
    expect(html).toContain(">through Jun 18</span>");
  });

  it("labels ranges that run past the settled day with their own days and says which are partial", () => {
    feeds.outflows = { complete: false, asOf: { date: "2026-06-18" }, ranges: range("2026-06-01", "2026-06-30") };
    // The mocked window is always the 30D range, whose own days start on Jun 1.
    const sentence = "ZBCN flow figures are complete through Jun 18; Jun 19 to Jun 30 are partial.";
    for (const over of [period, resolvePeriod("1d", Date.parse("2026-06-30"))]) {
      const html = render("tel", over);
      expect(html.split(sentence)).toHaveLength(2);
      expect(html).toContain("Flows complete through Jun 18");
      expect(html).not.toContain('data-testid="tier-flows-empty"');
      expect(html).toContain('data-testid="tier-flow-canvas"');
    }
    expect(render("tel")).not.toContain('data-testid="period-note"');
  });

  it("keeps the backfilling notice and the diagram when the outflows feed has no ranges", () => {
    feeds.outflows = { complete: false, ranges: {} };
    const html = render("tel");
    expect(html).toContain("still backfilling");
    expect(html).toContain('data-testid="tier-flow-canvas"');
    expect(html).not.toContain('data-testid="tier-flows-empty"');
    expect(html).not.toContain("No tier flows for these days yet.");
  });

  it("shows the empty state for a published range that counts no day", () => {
    feeds.outflows = { complete: true, ranges: { "30": { from: "2026-06-01", to: "2026-06-30", tiers: {}, totalDays: 0 } } };
    const html = render("tel");
    expect(html).toContain('data-testid="tier-flows-empty"');
    expect(html).not.toContain('data-testid="tier-flow-canvas"');
  });

  it("prints no token days beside the empty state, and keeps the wallet days", () => {
    feeds.outflows = { complete: false, asOf: { date: null }, ranges: { "30": { from: "2026-06-18", to: "2026-06-18", tiers: {}, totalDays: 1 } } };
    feeds.transitions = { ranges: range("2026-06-10", "2026-06-30") };
    const oneDay = resolvePeriod("1d", Date.parse("2026-06-30"));

    const tel = render("tel", oneDay);
    expect(tel).toContain('data-testid="tier-flows-empty"');
    expect(tel).not.toContain('data-testid="period-note"');
    expect(tel).not.toContain("Jun 18 to Jun 18");
    expect(tel).toContain("Retail distribution by balance tier, 1D");

    const wallets = render("wallets", oneDay);
    expect(wallets).toContain(">since Jun 10</span>");
    expect(wallets).not.toContain("Jun 18 to Jun 18");
  });

  it("shows the empty state, not figures, for a period after the range ends", () => {
    feeds.outflows = { complete: false, asOf: { date: null }, ranges: { "30": { from: "2026-05-20", to: "2026-06-18", tiers: {}, matrix: {} } } };
    const oneDay = resolvePeriod("1d", Date.parse("2026-06-30"));
    const empty = "No tier flows for these days yet. ZBCN flow figures are complete through Jun 18.";

    const tel = render("tel", oneDay);
    expect(tel.split(empty)).toHaveLength(2);
    expect(tel).toContain('data-testid="tier-flows-empty"');
    expect(tel).not.toContain('data-testid="tier-flow-canvas"');
    expect(tel).not.toContain('data-testid="panel-tier-detail"');
    expect(tel).not.toContain("Buy − sell");
    expect(tel).toContain("Net ZBCN: —.");

    // Wallet crossings come from their own feed and stay; the outflow figures read as missing.
    const wallets = render("wallets", oneDay);
    expect(wallets.split(empty)).toHaveLength(2);
    expect(wallets).toContain('data-testid="tier-flow-canvas"');
    expect(wallets).toContain("Net ZBCN: —.");
  });
});
