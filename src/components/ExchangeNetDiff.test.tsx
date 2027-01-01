import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ExchangeNetDiff } from "./ExchangeNetDiff";
import { resolvePeriod } from "@/lib/period";

const feeds = vi.hoisted(() => ({ flow: [] as unknown[], history: [] as unknown[], total: 0 }));

vi.mock("@/hooks/useExchangeFlow", () => ({ useExchangeFlow: () => ({ data: feeds.flow }) }));
vi.mock("@/hooks/useExchangeView", () => ({ useExchangeView: () => ({ view: { total: feeds.total }, history: feeds.history }) }));
vi.mock("@/hooks/useClassificationChangelog", () => ({
  useClassificationChangelog: () => ({ data: undefined }),
  getEventsAffecting: () => [],
}));
vi.mock("@/hooks/useProjectCopy", () => ({ useProjectCopy: () => ({ ticker: "TKN" }) }));

const period = resolvePeriod("30d", Date.parse("2026-06-30"));
const day = (n: number) => `2026-06-${String(n).padStart(2, "0")}`;
/** One flow row per day; 10 in, 0 out. */
const flowRows = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ date: day(from + i), in: 10, out: 0 }));
/** A balance history that starts on Jun 20, later than the flow feed. */
const history = [
  { date: day(20), total: 1000, exchanges: {} },
  { date: day(30), total: 1070, exchanges: {} },
];
const render = () => renderToStaticMarkup(<ExchangeNetDiff period={period} />);

describe("ExchangeNetDiff window", () => {
  beforeEach(() => {
    feeds.history = history;
    feeds.total = 1070;
    feeds.flow = flowRows(1, 30);
  });

  it("sums the flow over exactly the days of the balance change and says which", () => {
    const html = render();
    // Jun 21 to Jun 30 is 10 days of 10, not the period's 30 days.
    expect(html).toContain('data-value="100" data-tone="negative" data-from="2026-06-21" data-to="2026-06-30"');
    expect(html).toContain("Balance at the end of Jun 20 against Jun 30; netflow counts Jun 21 to Jun 30.");
    // Difference: the balance change (+70) less the netflow of the same days (+100).
    expect(html).toContain("−30 TKN");
  });

  it("does not count an unfinished day as covered", () => {
    feeds.flow = [...flowRows(1, 29), { date: day(30), in: 10, out: 0, partial: true }];
    const html = render();
    expect(html).toContain("The flow data runs from Jun 1 to Jun 29 and does not cover Jun 21 to Jun 30");
    expect(html).not.toContain('data-metric="exchangeNetFlow"');
  });

  it("says in words that the flow data does not cover the days, with no difference", () => {
    feeds.flow = flowRows(25, 30);
    const html = render();
    expect(html).toContain("The flow data runs from Jun 25 to Jun 30 and does not cover Jun 21 to Jun 30, so there is no netflow or difference to compare.");
    expect(html).not.toContain('data-metric="exchangeNetFlow"');
    expect(html).not.toContain("−30 TKN");
  });
});
