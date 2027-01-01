// @vitest-environment jsdom
/**
 * Wherever the token page shows the same metric twice, both places show the
 * same value, the same days and the same tone.
 *
 * For every project shape and range, the real Holders page is rendered on the
 * Holders, Distribution and Supply views, desktop and stacked, and every element
 * carrying data-metric is collected and compared by (metric, row). The harness
 * follows projectShapes.render.test.tsx; only the clock's date is pinned, so
 * nothing here depends on the day the suite runs.
 *
 * PARITY_REPORT=1 prints the group sizes per view.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { cloneElement, createElement, isValidElement, act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ProjectConfig } from "@/lib/projects";
import type { RangeId } from "@/lib/period";
import { HOLDER_EXPLORE_PANELS } from "@/lib/terminalCopy";
import { ADDED_EXCHANGE, cexReclassifiedFeeds, consistentFeeds, eventDay, exchangeSetFeeds, reclassifiedFeeds, relabelledFeeds, withHistoryHole } from "./parityFixtures";
import { buildFeeds, EXCHANGES, SYNTHETIC_SHAPES, type Feeds } from "./shapeFixtures";

const state = vi.hoisted(() => ({ project: null as unknown as { slug: string }, listed: [] as unknown[] }));

vi.mock("@/hooks/useProject", () => ({
  useProject: () => ({ slug: state.project.slug, project: state.project, projects: [] }),
}));

vi.mock("@/lib/projects", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/projects")>();
  return {
    ...actual,
    getProject: (slug: string) => (slug === state.project?.slug ? state.project : actual.getProject(slug)),
    LISTED_PROJECTS: state.listed,
  };
});

vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("recharts")>();
  const ResponsiveContainer = ({ children }: { children: ReactElement }) =>
    isValidElement(children) ? cloneElement(children as ReactElement<{ width?: number; height?: number }>, { width: 800, height: 400 }) : null;
  return { ...actual, ResponsiveContainer };
});

const { getProject } = await import("@/lib/projects");
const { __resetActiveSlug } = await import("@/lib/projectStore");
const { default: Holders } = await import("@/pages/Holders");
const { TooltipProvider } = await import("@/components/ui/tooltip");

const SHAPES: ReadonlyArray<{ id: string; project: ProjectConfig }> = [
  ...["tel", "zebec-network", "ondo"].map((id) => ({ id, project: getProject(id) })),
  ...SYNTHETIC_SHAPES.map((project) => ({ id: project.slug, project })),
];
const RANGE_IDS: RangeId[] = ["ytd", "30d", "1d"];
/** Mid-year, so "ytd" is longer than the fixture history and "30d" is inside it. */
const NOW = Date.parse("2026-06-15T12:00:00Z");

type Layout = "desktop" | "stacked";
/** `open` clicks a button by part of its text; `tab` selects a tab by its whole label. */
type View = { layout: Layout; hash: string; open?: string; tab?: string };
const VIEWS: View[] = [
  { layout: "desktop", hash: "#holders", open: "Details: staked" },
  { layout: "desktop", hash: "#distribution" },
  { layout: "desktop", hash: "#supply/breakdown" },
  ...HOLDER_EXPLORE_PANELS.map(({ id }): View => ({ layout: "stacked", hash: `#holders/${id}` })),
  { layout: "stacked", hash: "#distribution" },
  { layout: "stacked", hash: "#supply/breakdown" },
];
const viewName = (v: View) => `${v.layout} ${v.hash}`;
const HOLDERS_DESKTOP = viewName(VIEWS[0]);
const GROWTH_BALANCE: View = { layout: "stacked", hash: "#holders/trends", tab: "Balance" };

// --- environment ------------------------------------------------------------

let layout: Layout = "desktop";

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } });
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
  window.matchMedia = ((query: string) => ({
    matches: (layout === "desktop" && /min-width:\s*1280px/.test(query)) || /prefers-reduced-motion:\s*reduce/.test(query),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
});

afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const serveFeeds = (feeds: Feeds) => {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const body = feeds[url.split("?")[0].split("/").pop() ?? ""];
    const ok = body !== undefined;
    return { ok, status: ok ? 200 : 404, statusText: ok ? "OK" : "Not Found", url, json: async () => JSON.parse(JSON.stringify(body ?? {})) };
  });
};

const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 15)); });

const settle = async (qc: QueryClient) => {
  for (let i = 0; i < 6; i++) await tick();
  for (let i = 0; i < 40 && qc.isFetching() > 0; i++) await tick();
  for (let i = 0; i < 4; i++) await tick();
};

/** Renders one view, hands the DOM to `read`, and unmounts. */
const withPage = async <T,>(project: ProjectConfig, feeds: Feeds, range: RangeId, view: View, read: (el: HTMLElement) => T): Promise<T> => {
  layout = view.layout;
  state.project = project as unknown as { slug: string };
  state.listed.splice(0, state.listed.length, { slug: project.slug, name: project.name, ticker: project.ticker });
  __resetActiveSlug(project.slug);
  window.history.replaceState(null, "", `/${project.slug}?range=${range}${view.hash}`);
  serveFeeds(feeds);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        createElement(QueryClientProvider, { client: qc }, createElement(TooltipProvider, null, createElement(MemoryRouter, { initialEntries: [`/${project.slug}`] }, createElement(Holders)))),
      );
    });
    await settle(qc);
    if (view.tab) {
      const tab = [...container.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === view.tab);
      if (!tab) throw new Error(`no "${view.tab}" tab on ${viewName(view)}`);
      // Radix tabs switch on mousedown, not click.
      await act(async () => { tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })); });
      await settle(qc);
    }
    if (view.open) {
      const trigger = [...container.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.includes(view.open!));
      if (!trigger) throw new Error(`no "${view.open}" button on ${viewName(view)}`);
      await act(async () => trigger.click());
      await settle(qc);
    }
    return read(container);
  } finally {
    await act(async () => root.unmount());
    document.body.innerHTML = "";
  }
};

// --- collecting ---------------------------------------------------------------

type Figure = {
  metric: string;
  /** "total", or the row the figure belongs to. */
  row: string;
  value: number | null;
  tone: string | null;
  from: string | null;
  to: string | null;
  view: string;
  /** Where on that view, for failure messages. */
  at: string;
  summary: boolean;
};

/** A row's change shares its total's metric id and names its row in data-row. */
const rowOf = (el: Element): string => el.getAttribute("data-row") ?? "total";

const placeOf = (el: Element): string => {
  const testId = el.closest("[data-testid]")?.getAttribute("data-testid");
  const heading = el.closest("section")?.querySelector("h2")?.textContent?.trim();
  return [testId, heading].filter(Boolean).join(" / ") || (el.closest(".premium-surface-card")?.textContent ?? "").slice(0, 40);
};

const figuresOf = (container: HTMLElement, view: View): Figure[] =>
  [...container.querySelectorAll("[data-metric]")]
    // The summary's tier line is one tier's flow to exchanges, not a tier's balance change.
    .filter((el) => !(el.getAttribute("data-testid") === "what-changed-line" && el.getAttribute("data-metric") === "tierBalance"))
    .map((el) => ({
      metric: el.getAttribute("data-metric")!,
      row: rowOf(el),
      value: el.hasAttribute("data-value") ? Number(el.getAttribute("data-value")) : null,
      tone: el.getAttribute("data-tone"),
      from: el.getAttribute("data-from"),
      to: el.getAttribute("data-to"),
      view: viewName(view),
      at: placeOf(el),
      summary: el.getAttribute("data-testid") === "what-changed-line",
    }));

type PriceTexts = { view: string; card: string; headline: string };
type Page = { figures: Figure[]; prices: PriceTexts[] };

const collect = async (project: ProjectConfig, feeds: Feeds, range: RangeId): Promise<Page> => {
  const figures: Figure[] = [];
  const prices: PriceTexts[] = [];
  for (const view of VIEWS) {
    await withPage(project, feeds, range, view, (el) => {
      figures.push(...figuresOf(el, view));
      const card = el.querySelector('[data-testid="price-figure"] [data-metric="price"]')?.textContent;
      const headline = el.querySelector('[data-testid="what-changed"] h2')?.textContent;
      if (card && headline) prices.push({ view: viewName(view), card, headline });
    });
  }
  return { figures, prices };
};

// --- comparing ----------------------------------------------------------------

const sameNumber = (a: number | null, b: number | null): boolean =>
  a === null || b === null ? a === b : Math.abs(a - b) <= Math.max(1e-6, 1e-6 * Math.max(Math.abs(a), Math.abs(b)));

const groupsOf = (figures: readonly Figure[]): Map<string, Figure[]> => {
  const groups = new Map<string, Figure[]>();
  for (const f of figures) {
    const key = `${f.metric} [${f.row}]`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  return groups;
};

const describeFigure = (f: Figure) => `${f.view} (${f.at}) value=${f.value} tone=${f.tone} ${f.from}..${f.to}`;

/** One line per distinct disagreement with the group's first figure. */
const mismatchesIn = (figures: readonly Figure[]): string[] => {
  const out: string[] = [];
  for (const [key, group] of groupsOf(figures)) {
    const [first, ...rest] = group;
    const seen = new Set<string>();
    for (const f of rest) {
      if (sameNumber(first.value, f.value) && first.tone === f.tone && first.from === f.from && first.to === f.to) continue;
      const signature = `${f.value}|${f.tone}|${f.from}|${f.to}`;
      if (seen.has(signature)) continue;
      seen.add(signature);
      out.push(`${key}: ${describeFigure(first)}  !=  ${describeFigure(f)}`);
    }
  }
  return out;
};

/** The tone a change must have; a change that prints as zero may be neutral. */
const toneProblems = (figures: readonly Figure[]): string[] =>
  figures
    .filter((f) => {
      if (f.value === null) return f.tone !== "neutral";
      if (f.metric === "exchangeBalance" || f.metric === "concentration") return f.tone !== "neutral";
      if (f.tone === "neutral") return Math.abs(f.value) >= 0.5;
      const up = f.metric === "exchangeNetFlow" ? f.value < 0 : f.value > 0;
      return f.value === 0 || f.tone !== (up ? "positive" : "negative");
    })
    .map((f) => `${f.metric} [${f.row}]: ${describeFigure(f)}`);

const report = (label: string, figures: readonly Figure[]) => {
  if (!process.env.PARITY_REPORT) return;
  const lines = VIEWS.map((v) => {
    const sizes = [...groupsOf(figures.filter((f) => f.view === viewName(v)))].map(([key, g]) => `${key}=${g.length}`);
    return `  ${viewName(v)}: ${sizes.join(", ") || "none"}`;
  });
  const totals = [...groupsOf(figures)].map(([key, g]) => `${key}=${g.length}`).join(", ");
  process.stdout.write(`\nPARITY ${label}\n${lines.join("\n")}\n  all views: ${totals}\n`);
};

// --- the matrix -----------------------------------------------------------------

describe.each(SHAPES)("same metric, same figure: $id", ({ id, project }) => {
  describe.each(RANGE_IDS)("%s", (range) => {
    let page: Page;
    beforeAll(async () => {
      page = await collect(project, consistentFeeds(project), range);
      report(`${id} ${range}`, page.figures);
    }, 300_000);

    it("shows one value, one span and one tone for each metric and row", () => {
      expect(page.figures.length).toBeGreaterThan(0);
      expect(mismatchesIn(page.figures)).toEqual([]);
    });

    it("tones each change by its metric's polarity", () => {
      expect(toneProblems(page.figures)).toEqual([]);
    });

    it("shows each header metric at least twice on the Holders view", () => {
      const totals = page.figures.filter((f) => f.view === HOLDERS_DESKTOP && f.row === "total");
      const staked = (project.staking?.length ?? 0) > 0 ? ["staked"] : [];
      for (const metric of ["retailWallets", "retailHeld", "exchangeBalance", "price", ...staked]) {
        expect(totals.filter((f) => f.metric === metric).length, metric).toBeGreaterThanOrEqual(2);
      }
    });

    it("prints the same price move in the header card and the summary headline", () => {
      expect(page.prices.length).toBeGreaterThan(0);
      for (const { view, card, headline } of page.prices) {
        const move = /Price (rose|fell) ([\d.]+)%/.exec(headline);
        expect(move, `${view}: ${headline}`).not.toBeNull();
        expect(card, view).toBe(`${move![1] === "rose" ? "+" : "−"}${move![2]}%`);
      }
    });
  });
});

it("carries data-metric=price on the summary headline as well as the price card", async () => {
  const project = getProject("tel");
  const count = await withPage(project, consistentFeeds(project), "30d", VIEWS[0], (el) => el.querySelectorAll('[data-metric="price"]').length);
  expect(count).toBeGreaterThanOrEqual(2);
}, 90_000);

// --- a reclassification inside the period ----------------------------------------

describe.each(SHAPES)("reclassified inside the period: $id", ({ project }) => {
  describe.each(["ytd", "30d"] as RangeId[])("%s", (range) => {
    it("measures the header card, the Retail wallets panel and the summary from the break day", async () => {
      await withPage(project, reclassifiedFeeds(project), range, VIEWS[0], (el) => {
        const panel = [...el.querySelectorAll('[data-testid="holders-primary"] > section')].find((s) => s.querySelector("h2")?.textContent === "Retail wallets");
        const places = {
          header: el.querySelector('[data-testid="answer-holders"]'),
          panel,
          summary: el.querySelector('[data-testid="what-changed-line"][data-metric="retailWallets"]'),
        };
        const read = Object.entries(places).map(([name, place]) => {
          expect(place, name).toBeTruthy();
          expect(place!.textContent, name).not.toMatch(/not comparable across|Relabeled|†/);
          const figure = place!.matches("[data-metric]") ? place! : place!.querySelector('[data-metric="retailWallets"]');
          expect(figure, `${name} figure`).not.toBeNull();
          return { name, from: figure!.getAttribute("data-from"), value: figure!.getAttribute("data-value") };
        });
        for (const r of read) {
          expect(r.from, r.name).toBe(eventDay());
          expect(r.value, r.name).toBe(read[0].value);
        }
      });
    }, 90_000);
  });
});

describe.each(SHAPES)("exchange wallets reclassified inside the period: $id", ({ id, project }) => {
  it.each(["ytd", "30d"] as RangeId[])("measures every exchange balance change from the break day (%s)", async (range) => {
    const { figures } = await collect(project, cexReclassifiedFeeds(project), range);
    report(`${id} ${range} exchange reclassified`, figures);
    const balance = figures.filter((f) => f.metric === "exchangeBalance");
    expect(mismatchesIn(balance)).toEqual([]);
    for (const f of balance) {
      expect(f.value, describeFigure(f)).not.toBeNull();
      expect(f.from, describeFigure(f)).toBe(eventDay());
    }
    const totals = balance.filter((f) => f.row === "total");
    expect(totals.some((f) => f.summary)).toBe(true);
    // The header card, the Exchange balances panel, the netflow comparison and the snapshot tile.
    for (const place of [/answer-cards|answer-cex/, /Exchange balances/, /exchange-net-diff/, /^Exchange Balance.*% of/]) {
      expect(totals.some((f) => place.test(f.at)), `${place} in ${totals.map((f) => f.at).join(" ; ")}`).toBe(true);
    }

    // The growth Balance chart states the same change and marks the day it is measured from.
    await withPage(project, cexReclassifiedFeeds(project), range, GROWTH_BALANCE, (el) => {
      const chart = el.querySelector('[aria-label^="Balance by holder type"]')!;
      const shown = figuresOf(chart.closest<HTMLElement>('[role="tabpanel"]')!, GROWTH_BALANCE).filter((f) => f.metric === "exchangeBalance");
      expect(shown).toHaveLength(1);
      expect(mismatchesIn([totals[0], ...shown])).toEqual([]);
      expect(chart.getAttribute("data-measured-from")).toBe(`cex:${shown[0].from}`);
    });
  }, 300_000);

  it("prints no withheld words and says why in the summary", async () => {
    await withPage(project, cexReclassifiedFeeds(project), "30d", VIEWS[0], (el) => {
      const header = el.querySelector('[data-testid="answer-cex"]')!;
      const panel = [...el.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === "Exchange balances")!;
      for (const place of [header, panel.querySelector("header")!]) {
        expect(place.textContent).not.toMatch(/not comparable|†/);
        expect(place.textContent).toContain("since ");
      }
      expect(el.querySelector('[data-testid="what-changed-line"][data-metric="exchangeBalance"]')?.textContent).toMatch(
        /^Since .*Earlier days are not comparable: wallets were reclassified on /,
      );
    });
  }, 90_000);

  it("names no days after the withheld note when no row follows the break", async () => {
    await withPage(project, cexReclassifiedFeeds(project, 0), "30d", VIEWS[0], (el) => {
      const header = el.querySelector('[data-testid="answer-cex"]')!;
      expect(header.textContent).toContain("not comparable, reclassified");
      expect(header.querySelector('[data-testid="period-note"]')).toBeNull();
    });
  }, 90_000);
});

describe.each(SHAPES)("exchanges added to and dropped from tracking: $id", ({ id, project }) => {
  const feeds = () => exchangeSetFeeds(project);
  /** The box that holds a change and the mark that qualifies it. */
  const BOX = '[data-testid="answer-cex"], section > header, [data-testid="exchange-net-diff"], .premium-surface-card';

  it.each(["ytd", "30d"] as RangeId[])("shows one marked change everywhere (%s)", async (range) => {
    const figures: Figure[] = [];
    const unmarked: string[] = [];
    for (const view of VIEWS) {
      await withPage(project, feeds(), range, view, (el) => {
        figures.push(...figuresOf(el, view));
        for (const change of el.querySelectorAll('[data-metric="exchangeBalance"]:not([data-row]):not([data-testid="what-changed-line"])')) {
          // The mobile headline has no box of its own class, so its parent stands in.
          const box = change.closest(BOX) ?? change.parentElement!.parentElement!;
          if (!box.textContent?.includes("same exchanges")) unmarked.push(`${viewName(view)}: ${box.textContent?.slice(0, 120)}`);
        }
      });
    }
    report(`${id} ${range} exchange set`, figures);
    const balance = figures.filter((f) => f.metric === "exchangeBalance");
    expect(mismatchesIn(balance)).toEqual([]);
    expect(balance.filter((f) => f.value === null).map(describeFigure)).toEqual([]);
    expect(balance.filter((f) => f.row === ADDED_EXCHANGE).map(describeFigure)).toEqual([]);
    expect(balance.some((f) => f.summary)).toBe(true);
    expect(unmarked).toEqual([]);
  }, 300_000);

  it("says what is left out in the panel, under the chart and in the summary", async () => {
    await withPage(project, feeds(), "30d", VIEWS[0], (el) => {
      const panel = [...el.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === "Exchange balances")!;
      expect(panel.querySelector('[data-testid="same-exchanges-note"]')?.textContent).toMatch(
        /^The change counts the 2 exchanges tracked on both days\. 1 exchange added to tracking since .* \(.*\) is left out\. 1 exchange no longer tracked \(.* on .*\) is left out\.$/,
      );
      const row = [...panel.querySelectorAll("tbody tr")].find((r) => r.textContent?.includes(ADDED_EXCHANGE))!;
      expect(row.querySelector('[data-testid="withheld-cell"]')?.getAttribute("title")).toMatch(/^added to tracking after /);
      expect(row.querySelector("[data-metric]")).toBeNull();
      const line = "The line includes exchanges added to or dropped from tracking; the change above counts the 2 tracked on both days.";
      expect(el.querySelector('[data-testid="holders-primary"]')?.textContent).toContain(line);
      expect(el.querySelector(`[role="group"][aria-label*="${line}"]`)).not.toBeNull();
      const summary = el.querySelector('[data-testid="what-changed-line"][data-metric="exchangeBalance"]')!.textContent!;
      expect(summary).toContain("at the 2 exchanges tracked on both days.");
      expect(summary).toContain("is not counted.");
      expect(summary).not.toContain(", to ");
      expect(summary).not.toContain(`Largest move: ${ADDED_EXCHANGE}`);
    });
  }, 90_000);
});

it("says under the growth Balance chart that the line is the feed's total", async () => {
  const project = getProject("ondo");
  await withPage(project, exchangeSetFeeds(project), "30d", GROWTH_BALANCE, (el) => {
    const line = "The line includes exchanges added to or dropped from tracking; the exchange change above counts the 2 tracked on both days.";
    expect(el.querySelector('[aria-label^="Balance by holder type"]')?.getAttribute("aria-label")).toContain(line);
    expect(el.querySelector('[data-testid="same-exchanges-note"]')?.textContent).toBe(line);
    const change = el.querySelector('[data-metric="exchangeBalance"]');
    expect(change?.parentElement?.textContent).toContain("same exchanges");
  });
}, 90_000);

// --- a reclassification after the newest data ------------------------------------

/** What each view says and shows; style rules carry per-mount chart ids. */
const pageContents = async (project: ProjectConfig, feeds: Feeds) => {
  const out: Array<{ view: string; text: string; figures: Figure[] }> = [];
  for (const view of VIEWS) {
    await withPage(project, feeds, "30d", view, (el) => {
      const figures = figuresOf(el, view);
      el.querySelectorAll("style").forEach((s) => s.remove());
      out.push({ view: viewName(view), text: el.textContent ?? "", figures });
    });
  }
  return out;
};

describe("a reclassification dated around the newest data", () => {
  const project = getProject("tel");

  it("changes nothing on any view when it is dated the day after the last history row", async () => {
    const plain = consistentFeeds(project);
    const dated = reclassifiedFeeds(project, -1);
    // The clock moves past the event; the data does not.
    vi.setSystemTime(NOW + 2 * 86_400_000);
    try {
      const without = await pageContents(project, plain);
      const after = await pageContents(project, dated);
      expect(without.some((p) => p.figures.length > 0)).toBe(true);
      expect(after).toEqual(without);
    } finally {
      vi.setSystemTime(NOW);
    }
  }, 300_000);

  it("withholds the header, the panel and the summary when it is dated on that row's day", async () => {
    await withPage(project, reclassifiedFeeds(project, 0), "30d", VIEWS[0], (el) => {
      const panel = [...el.querySelectorAll('[data-testid="holders-primary"] > section')].find((s) => s.querySelector("h2")?.textContent === "Retail wallets");
      expect(el.querySelector('[data-testid="answer-holders"]')?.textContent).toContain("not comparable, reclassified");
      expect(panel?.querySelector("header")?.textContent).toContain("†");
      expect(el.querySelector('[data-testid="what-changed-line"][data-metric="retailWallets"]')?.textContent).toContain("not comparable across");
    });
  }, 90_000);
});

// --- every view, under the two fixtures that move a figure ------------------------

const RETAIL_METRICS = ["retailWallets", "retailHeld"];
/** The Growth panel's "Net Active Wallets" / "Net New Wallets" card. */
const isMomentum = (f: Figure) => f.view === "stacked #holders/growth" && /Net (Active|New) Wallets/.test(f.at);

it("measures the Growth panel's net wallets from the break day too", async () => {
  const project = getProject("tel");
  const figures: Figure[] = [];
  for (const view of [VIEWS[0], VIEWS.find((v) => v.hash === "#holders/growth")!]) {
    await withPage(project, reclassifiedFeeds(project), "30d", view, (el) => figures.push(...figuresOf(el, view)));
  }
  expect(figures.some(isMomentum)).toBe(true);
  expect(mismatchesIn(figures.filter((f) => f.metric === "retailWallets"))).toEqual([]);
}, 90_000);

describe.each(SHAPES)("all views with a moved figure: $id", ({ id, project }) => {
  it("agrees on retail figures after a reclassification", async () => {
    const { figures } = await collect(project, reclassifiedFeeds(project), "30d");
    report(`${id} 30d reclassified`, figures);
    expect(mismatchesIn(figures.filter((f) => RETAIL_METRICS.includes(f.metric) && !isMomentum(f)))).toEqual([]);
  }, 300_000);

  it("agrees on every figure with a relabelled exchange wallet", async () => {
    const { figures } = await collect(project, relabelledFeeds(project), "30d");
    report(`${id} 30d relabelled`, figures);
    expect(mismatchesIn(figures)).toEqual([]);
  }, 300_000);
});

// --- the relabelled wallet's total -----------------------------------------------

const UNITS: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };
/** The number a compact figure such as "30.00M" stands for. */
const parseCompact = (text: string): number => {
  const match = /([\d,]+(?:\.\d+)?)\s*([KMBT])?/.exec(text);
  return match ? Number(match[1].replace(/,/g, "")) * (UNITS[match[2]] ?? 1) : NaN;
};

describe.each(SHAPES)("exchange total with a relabelled wallet: $id", ({ project }) => {
  it("is one number in the header, the Exchange balances panel and the Supply category", async () => {
    const feeds = relabelledFeeds(project);
    const expected = (feeds["supply-reconciliation.json"] as { categories: { cex: number } }).categories.cex;
    const [header, panel] = await withPage(project, feeds, "30d", VIEWS[0], (el) => {
      const stat = [...el.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === "Exchange balances");
      return [
        el.querySelector('[data-testid="answer-cex"] dd[data-role="value"] .ha-num')?.textContent ?? "",
        stat?.querySelector("header .ha-num > span")?.textContent ?? "",
      ];
    });
    const supply = await withPage(project, feeds, "30d", VIEWS[2], (el) =>
      el.querySelector('[data-testid="supply-bucket"][data-bucket-key="cex"] > span:last-child')?.firstChild?.textContent ?? "",
    );
    const shown = { header: parseCompact(header), panel: parseCompact(panel), supply: parseCompact(supply) };
    for (const [name, value] of Object.entries(shown)) {
      expect(Math.abs(value - expected) / expected, `${name} shows ${JSON.stringify({ header, panel, supply })}, expected ${expected}`).toBeLessThan(0.005);
    }
  }, 90_000);
});

// With a wallet relabelled, the growth chart's exchange line reads the exchange history.
describe.each(SHAPES)("a hole in the exchange history at the start of the period: $id", ({ project }) => {
  it("starts the growth chart's exchange line on the day the stated change starts", async () => {
    await withPage(project, withHistoryHole(relabelledFeeds(project), 30), "30d", GROWTH_BALANCE, (el) => {
      const chart = el.querySelector('[aria-label^="Balance by holder type"]')!;
      const shown = figuresOf(chart.closest<HTMLElement>('[role="tabpanel"]')!, GROWTH_BALANCE).filter((f) => f.metric === "exchangeBalance");
      expect(shown).toHaveLength(1);
      expect(chart.getAttribute("data-exchange-from")).toBe(shown[0].from);
    });
  }, 90_000);
});

// --- history and snapshot that end on different totals ----------------------------

// buildFeeds draws the history and the snapshot apart, so their last totals differ.
it("shows one exchange change when the history ends on another total than the snapshot", async () => {
  const project = getProject("zebec-network");
  const figures = await withPage(project, buildFeeds(project), "30d", VIEWS[0], (el) => figuresOf(el, VIEWS[0]));
  expect(mismatchesIn(figures.filter((f) => f.metric === "exchangeBalance" && f.row === "total"))).toEqual([]);
}, 90_000);

// --- one place builds period windows ----------------------------------------------

const SRC = resolve(__dirname, "..");
const NOW_CALL = String.raw`(?:Date\.now\(\)|new Date\(\))`;
/** Ways of building a window edge from the clock. Deliberately narrow. */
const WINDOW_FROM_CLOCK = [
  new RegExp(String.raw`resolvePeriod\([^;]*${NOW_CALL}`),
  new RegExp(String.raw`\b(?:const|let)\s+(?:start|end|from|since|until|cutoff|baseline|lastDay|windowStart|windowEnd|periodStart|periodEnd)\w*\s*=[^;\n]*${NOW_CALL}`),
  new RegExp(String.raw`(?:Date\.now\(\)|new Date\(\)\.getTime\(\))\s*-`),
];
const OWNERS = ["lib/period.ts"];
/** [file, the one line allowed there, why it is not a period window]. */
const ALLOWED: ReadonlyArray<readonly [string, string, string]> = [
  ["hooks/usePagePeriod.ts", "export const lastDayOf = (entries: readonly HolderHistoryEntry[] | undefined, now: number = Date.now()): number => {", "yesterday as the period's last day only while the history is loading or empty"],
  ["hooks/useHolderGrowth.ts","Date.now() - latestEntryDate > 2 * 24 * 60 * 60 * 1000;", "staleness test on the newest row, not a window"],
];

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "test" ? [] : sources(path);
    return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });

describe("period windows come from lib/period", () => {
  const hits = sources(SRC).flatMap((path) => {
    const file = relative(SRC, path).replace(/\\/g, "/");
    if (OWNERS.includes(file)) return [];
    return readFileSync(path, "utf8")
      .split(/\r?\n/)
      .filter((line) => WINDOW_FROM_CLOCK.some((pattern) => pattern.test(line)))
      .map((line) => ({ file, line: line.trim() }));
  });

  it("recognises a window built from the clock", () => {
    for (const sample of ["resolvePeriod(id, Date.now())", "const startMs = Date.now() - days * DAY_MS;", "const cutoff = new Date();", "x > Date.now() - 30 * DAY_MS"]) {
      expect(WINDOW_FROM_CLOCK.some((p) => p.test(sample)), sample).toBe(true);
    }
  });

  it("finds none outside the allowed lines, and every allowed line still exists", () => {
    const allowed = (h: { file: string; line: string }) => ALLOWED.some(([file, line]) => h.file === file && h.line === line);
    expect(hits.filter((h) => !allowed(h))).toEqual([]);
    expect(ALLOWED.filter(([file, line]) => !hits.some((h) => h.file === file && h.line === line))).toEqual([]);
  });
});
