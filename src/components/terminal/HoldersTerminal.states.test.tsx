import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { __resetActiveSlug } from "@/lib/projectStore";
import { resolvePeriod, type RangeId } from "@/lib/period";
import { HoldersTerminal } from "./HoldersTerminal";
import type { HolderLiteSnapshot } from "@/hooks/useHolderSnapshot";

const state = vi.hoisted(() => ({
  growth: { series: [] as unknown[], balanceSeries: [] as unknown[], stakingSeries: [] as unknown[] },
  flow: [] as unknown[],
}));

vi.mock("@/hooks/useHolderGrowth", () => ({
  useHolderGrowth: () => ({ data: state.growth, isLoading: false, error: null }),
}));
vi.mock("@/hooks/useExchangeFlow", () => ({
  useExchangeFlow: () => ({ data: state.flow, isLoading: false, isError: false }),
}));
vi.mock("@/hooks/useCexBalanceHistory", () => ({
  useCexBalanceHistory: () => ({ data: [], isLoading: false, isError: false }),
}));
const changes = vi.hoisted(() => ({ events: [] as unknown[], baseline: undefined as unknown, afterBreak: undefined as unknown }));
vi.mock("@/hooks/useClassificationChangelog", async () => {
  const lib = await import("@/lib/classificationChangelog");
  return {
    getEventsAffecting: lib.getEventsAffecting,
    useClassificationChangelog: () => ({ data: { schemaVersion: 1, generatedAt: "", events: changes.events } }),
  };
});
vi.mock("@/hooks/useHolderHistoricalDelta", () => ({
  useHolderHistoricalDelta: ({ breakMs }: { breakMs?: number }) => ({ data: breakMs == null ? changes.baseline : changes.afterBreak }),
}));
const exchange = vi.hoisted(() => ({ view: null as unknown, history: undefined as unknown }));
vi.mock("@/hooks/useExchangeView", () => ({
  useExchangeView: () => ({ view: exchange.view, history: exchange.history, movedNote: null }),
}));
// Open, so the Details tables render too.
vi.mock("@/components/ui/accordion", () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return { Accordion: Pass, AccordionContent: Pass, AccordionItem: Pass, AccordionTrigger: Pass };
});
vi.mock("@/hooks/useMotion", () => ({ useIntro: () => false, useChartIntro: () => false }));

const snapshot = {
  views: {
    combined: {
      balanceStats: { gini: Number.NaN, distributionBuckets: [], average: 0, median: 0 },
      concentration: { top: { "10": 500 } },
    },
  },
} as unknown as HolderLiteSnapshot;

const render = (id: RangeId, lastDay = "2026-11-04") =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <HoldersTerminal snapshot={snapshot} snapshotError={false} selectedView="combined" period={resolvePeriod(id, Date.parse(lastDay))} onExplore={() => {}} />
    </QueryClientProvider>,
  );

/** The text a reader sees, from a real parser: stripping tags with a regex is not safe. */
const textOf = (html: string) => JSDOM.fragment(html).textContent ?? "";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-05T12:00:00Z"));
  __resetActiveSlug("ondo");
  state.growth = { series: [], balanceSeries: [], stakingSeries: [] };
  state.flow = [{ date: "2025-10-27", in: 2_190_000_000, out: 1_800_000_000, net: 390_000_000 }];
});
afterEach(() => {
  vi.useRealTimers();
  __resetActiveSlug("tel");
});

describe("HoldersTerminal exchange net flow", () => {
  it("does not total a 13-month-old feed under YTD", () => {
    const html = render("ytd");
    expect(html).toContain("No exchange-flow data in this range. Feed has data through Oct 27, 2025.");
    expect(html).not.toContain("2.19B");
  });

  it("totals the feed and notes its last date when the range reaches it", () => {
    const html = render("1y", "2026-01-31");
    expect(html).toContain("to exchanges 2.19B");
    expect(html).toContain("from exchanges 1.80B");
    expect(html).toContain("Data through Oct 27, 2025");
  });

  it("colors net flow toward exchanges as negative and says what the colors mean", () => {
    const html = render("1y", "2026-01-31");
    expect(html).toMatch(/data-metric="exchangeNetFlow" data-value="390000000" data-tone="negative"/);
    expect(html).toContain("Green: left exchanges. Red: moved to exchanges.");
  });
});

describe("HoldersTerminal growth chart empty states", () => {
  it("says no history recorded yet for an empty series, never the generic copy", () => {
    const html = render("30d");
    expect(html).toContain("No history recorded yet.");
    expect(html).not.toContain("No data for this period.");
  });

  it("says history is still building for a single snapshot, with the start date when it begins inside the range", () => {
    state.growth = {
      series: [{ timestamp: "2026-11-04T00:00:00Z", holders: 10 }],
      balanceSeries: [{ timestamp: "2026-11-04T00:00:00Z", retail: 1, cex: 1 }],
      stakingSeries: [],
    };
    const html = render("90d");
    expect(html).toContain("History is still building: 1 snapshot in this range. History tracked from Nov 4, 2026.");
  });
});

describe("HoldersTerminal concentration changes", () => {
  const delta = { referenceDate: "2026-10-28", sinceMs: Date.parse("2026-10-28"), throughMs: null, concentrationTop: { "10": 400 } };
  const relabel = {
    id: "r",
    date: "2026-10-29",
    type: "cex-relabel",
    summary: "stub",
    affects: { artifacts: [], metrics: ["retail.balance"] },
    backfillStatus: "not-planned",
  };
  afterEach(() => {
    changes.events = [];
    changes.baseline = undefined;
    changes.afterBreak = undefined;
  });

  it("puts the day note in the change column's header, not beside Gini", () => {
    changes.baseline = delta;
    const html = render("30d");
    expect(html.indexOf('data-testid="period-note"')).toBeGreaterThan(html.indexOf("<thead"));
    expect(textOf(html)).toContain("· Change · since Oct 28");
  });

  it("measures from the reclassification day and says so once, in the column header", () => {
    changes.baseline = delta;
    changes.events = [relabel];
    changes.afterBreak = {
      referenceDate: "2026-10-29",
      totalBalance: 1,
      sinceMs: Date.parse("2026-10-29"),
      throughMs: null,
      reason: "reclassified",
      breakMs: Date.parse("2026-10-29"),
      concentrationTop: { "10": 450 },
    };
    const html = render("30d");
    expect(html).toContain('data-metric="concentration" data-value="50"');
    expect(textOf(html)).toContain("· Change · since Oct 29");
    expect(html.match(/data-testid="period-note"/g)).toHaveLength(1);
    expect(html).not.toContain('data-testid="withheld-cell"');
  });

  it("explains a withheld column once and prints a dash in the cell", () => {
    changes.baseline = delta;
    changes.events = [relabel];
    const html = render("30d");
    const text = textOf(html);
    expect(text.match(/wallets were reclassified on Oct 29/g)).toHaveLength(1);
    expect(text).not.toContain("not comparable, reclassified");
    expect(html).toContain('data-testid="withheld-cell"');
    expect(html).not.toContain('data-testid="period-note"');
  });
});

describe("HoldersTerminal wallet sizes", () => {
  const sized = (inBars: number) =>
    ({
      views: {
        combined: {
          metrics: { holderCount: 10 },
          balanceStats: {
            gini: 0.5,
            average: 5,
            median: 5,
            distributionBuckets: [{ rangeLabel: "1-10", count: inBars }],
          },
          concentration: { top: {} },
        },
      },
    }) as unknown as HolderLiteSnapshot;
  const html = (inBars: number) =>
    renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <HoldersTerminal snapshot={sized(inBars)} snapshotError={false} selectedView="combined" period={resolvePeriod("7d", Date.parse("2026-11-04"))} onExplore={() => {}} />
      </QueryClientProvider>,
    );

  it("says wallets under the lowest range are in no bar only when the bars leave wallets out", () => {
    expect(html(8)).toContain('data-testid="dust-note"');
    expect(html(8)).toContain("are not shown in these bars.");
    expect(html(10)).not.toContain('data-testid="dust-note"');
  });
});

describe("HoldersTerminal exchange balances header", () => {
  afterEach(() => {
    exchange.view = null;
    exchange.history = undefined;
  });

  it("prints the total, its change and the days it covers, in a neutral tone", () => {
    exchange.view = { total: 300, exchanges: [{ name: "Venue", currentBalance: 300 }], fullyMovedExchanges: [] };
    exchange.history = [
      { date: "2026-10-28", total: 100, exchanges: { Venue: 100 } },
      { date: "2026-11-04", total: 300, exchanges: { Venue: 300 } },
    ];
    const html = render("30d");
    const header = html.slice(html.indexOf(">Exchange balances<"), html.indexOf("held per exchange"));
    expect(header).toContain(">300");
    expect(header).toMatch(/data-metric="exchangeBalance" data-value="200" data-tone="neutral"/);
    expect(header).toContain("since Oct 28");
  });
});

describe("HoldersTerminal null guards", () => {
  it("shows a dash for a non-finite Gini and an unknown retail total instead of 0%", () => {
    const html = render("30d");
    expect(html).not.toContain("NaN");
    expect(html).toMatch(/Gini <span[^>]*>—<\/span>/);
    expect(html).not.toContain("0.0%");
  });
});
