// @vitest-environment jsdom
import { act, cloneElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resolvePeriod, stockSpan } from "@/lib/period";
import { StackedTimeCharts, TimeChart, baseValueFrom, measuredFromDay } from "./MiniCharts";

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
