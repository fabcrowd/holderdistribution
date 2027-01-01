// @vitest-environment jsdom
import { act, cloneElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { exchangeBalanceChange } from "@/lib/exchangeView";
import { resolvePeriod, stockSpan } from "@/lib/period";
import { StackedTimeCharts, TimeChart, baseValueFrom, measuredFromDay, withStartRow } from "./MiniCharts";

vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("recharts")>();
  const ResponsiveContainer = ({ children }: { children: ReactElement<{ width?: number; height?: number }> }) =>
    cloneElement(children, { width: 800, height: 300 });
  return { ...actual, ResponsiveContainer };
});

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  window.matchMedia = ((query: string) => ({
    matches: /reduce/.test(query), media: query, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterAll(() => vi.unstubAllGlobals());

const period = resolvePeriod("30d", Date.parse("2026-06-30"));
const rows = Array.from({ length: 30 }, (_, i) => ({ t: Date.UTC(2026, 5, 1 + i), v: 100 + i, w: 50 + i }));
const series = (measuredFromMs: number | null) => [{ key: "v", label: "Value", color: "red", measuredFromMs }];

const render = async (node: ReactElement) => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(node));
  const out = {
    markedAt: container.querySelector("[data-measured-from]")?.getAttribute("data-measured-from") ?? null,
    // The zoom frame is a group too; the chart's own description is the one inside it.
    description: [...container.querySelectorAll('[role="group"][aria-label]')].pop()?.getAttribute("aria-label") ?? "",
    text: container.textContent ?? "",
    mutedLines: container.querySelectorAll('.recharts-line-curve[stroke="hsl(var(--muted-foreground))"]').length,
  };
  await act(async () => root.unmount());
  container.remove();
  return out;
};

describe("measured-from marker", () => {
  const later = Date.UTC(2026, 5, 20);

  it("is set only for a change that starts after the series' first point", () => {
    expect(measuredFromDay(later, rows, "v")).toBe(later);
    expect(measuredFromDay(rows[0].t, rows, "v")).toBeNull();
    expect(measuredFromDay(period.baselineMs, rows, "v")).toBeNull();
    expect(measuredFromDay(null, rows, "v")).toBeNull();
    // A series that itself starts on that day has nothing before it to mute.
    expect(measuredFromDay(later, [{ t: rows[0].t, v: null }, { t: later, v: 1 }], "v")).toBeNull();
  });

  it("rebases each series at its own day, so its last value is its stated change", () => {
    const own = Date.UTC(2026, 5, 10);
    const last = rows[rows.length - 1];
    const at = (ms: number) => rows.find((r) => r.t === ms)!;
    expect(last.v - baseValueFrom(rows, "v", later)!).toBe(last.v - at(later).v);
    expect(last.w - baseValueFrom(rows, "w", own)!).toBe(last.w - at(own).w);
    expect(baseValueFrom(rows, "v", null)).toBe(rows[0].v);
    expect(baseValueFrom([{ t: 1, v: null }, { t: 2, v: 7 }], "v", null)).toBe(7);
    expect(baseValueFrom(rows, "missing", later)).toBeNull();
  });

  it("keeps the change's start row on the line when the history has a hole right after it", () => {
    const day = (i: number) => Date.UTC(2026, 5, 1) + i * 86_400_000;
    const iso = (i: number) => new Date(day(i)).toISOString().slice(0, 10);
    // The baseline is day 5 of 35; the history has day 4, then nothing until day 8.
    const history = Array.from({ length: 36 }, (_, i) => i)
      .filter((i) => i < 5 || i > 7)
      .map((i) => ({ date: iso(i), exchanges: { A: 900 - i * 10 + (i > 7 ? 300 : 0) }, total: 900 - i * 10 + (i > 7 ? 300 : 0) }));
    const change = exchangeBalanceChange(history, resolvePeriod("30d", day(35)))!;
    expect(change.startDayMs).toBe(day(4));
    const total = new Map(history.map((e) => [e.date, e.total]));
    const chart = Array.from({ length: 31 }, (_, i) => ({ t: day(5 + i), cex: total.get(iso(5 + i)) ?? null, other: 1 as number | null }));

    const line = withStartRow(chart, "cex", { ms: change.startDayMs, value: change.start.total });
    const base = baseValueFrom(line, "cex", change.startDayMs)!;
    const plotted = line.filter((r) => r.cex != null);
    expect(plotted[0].t).toBe(change.startDayMs);
    expect(plotted[plotted.length - 1].cex! - base).toBe(change.change);
    // One point added, the hole left as a hole, and nothing set for the other series there.
    expect(line).toHaveLength(chart.length + 1);
    expect(line.slice(1, 4).map((r) => r.cex)).toEqual([null, null, null]);
    expect(line[0].other).toBeNull();
    // A value already plotted on the start day stays; a missing one there is filled.
    expect(withStartRow(chart, "cex", { ms: day(8), value: -1 })).toBe(chart);
    expect(withStartRow(chart, "cex", { ms: day(5), value: 7 })[0].cex).toBe(7);
  });

  it("draws the marker on the change's data-from day, mutes the line before it and says so", async () => {
    const span = stockSpan(period, { sinceMs: later });
    const shown = await render(<TimeChart data={rows} series={series(later)} label="Trend." />);
    expect(shown.markedAt).toBe(span?.from);
    expect(shown.text).toContain("measured from Jun 20");
    expect(shown.description).toBe("Trend. The change shown is measured from Jun 20, 2026; the line before that day is muted.");
    expect(shown.mutedLines).toBe(1);
  });

  it("draws nothing extra when the change covers the whole chart", async () => {
    const shown = await render(<TimeChart data={rows} series={series(null)} label="Trend." />);
    expect(shown.markedAt).toBeNull();
    expect(shown.text).not.toContain("measured from");
    expect(shown.description).toBe("Trend.");
    expect(shown.mutedLines).toBe(0);
  });

  it("marks only the stacked plot whose change starts late", async () => {
    const shown = await render(
      <StackedTimeCharts
        data={rows}
        series={[{ key: "v", label: "Retail", color: "red", measuredFromMs: later }, { key: "w", label: "Exchanges", color: "blue" }]}
        label="Balances."
      />,
    );
    expect(shown.markedAt).toBe("v:2026-06-20");
    expect(shown.description).toContain("The Retail change shown is measured from Jun 20, 2026");
    expect(shown.mutedLines).toBe(1);
  });
});
