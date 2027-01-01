// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Users } from "lucide-react";
import { AnswerCards } from "./AnswerCards";
import { ANSWER_CARD_IDS, buildPriceFigure, pickAnswerTiles } from "@/lib/answerCards";
import type { EcosystemHeadlineTile, EcosystemHeadlineTileId } from "@/hooks/useEcosystemHeadlineTiles";
import { resolvePeriod } from "@/lib/period";

const tile = (id: EcosystemHeadlineTileId, over: Partial<EcosystemHeadlineTile> = {}): EcosystemHeadlineTile => ({
  id,
  icon: Users,
  label: `Label ${id}`,
  value: `V-${id}`,
  sub: `Sub ${id}`,
  ath: false,
  current: 10,
  previous: 8,
  fmt: undefined,
  scope: "chain",
  ...over,
});

const ALL = [tile("holders"), tile("retailHeld"), tile("staked"), tile("cex", { scope: "all" })];

describe("pickAnswerTiles", () => {
  it("keeps holders, retail held and exchange balance, in that order, and drops staked", () => {
    expect(pickAnswerTiles([...ALL].reverse()).map((t) => t.id)).toEqual([...ANSWER_CARD_IDS]);
    expect(pickAnswerTiles(ALL).map((t) => t.id)).not.toContain("staked");
  });
  it("skips a tile a project does not produce", () => {
    expect(pickAnswerTiles([tile("holders"), tile("cex")]).map((t) => t.id)).toEqual(["holders", "cex"]);
  });
});

const week = resolvePeriod("7d", Date.parse("2026-11-10"));
const closes = (...rows: Array<[string, number]>) => rows.map(([date, usd]) => ({ date, usd }));

describe("buildPriceFigure", () => {
  it("compares the close on the last day with the close on the baseline day", () => {
    const figure = buildPriceFigure(closes(["2026-11-03", 4], ["2026-11-10", 3], ["2026-11-11", 9]), week);
    expect(figure).toMatchObject({ usd: 3, previousUsd: 4, sinceMs: null, throughMs: null });
    expect(figure?.span).toEqual({ from: "2026-11-03", to: "2026-11-10" });
  });
  it("falls back to the latest earlier close and says through when", () => {
    const figure = buildPriceFigure(closes(["2026-11-03", 4], ["2026-11-08", 3]), week);
    expect(figure?.usd).toBe(3);
    expect(figure?.throughMs).toBe(Date.parse("2026-11-08"));
  });
  it("is null with no close on or before the last day, or no feed", () => {
    expect(buildPriceFigure(closes(["2026-11-11", 3]), week)).toBeNull();
    expect(buildPriceFigure([], week)).toBeNull();
    expect(buildPriceFigure(undefined, week)).toBeNull();
  });
});

describe("AnswerCards price figure and period labels", () => {
  const price = buildPriceFigure(closes(["2026-11-03", 4], ["2026-11-10", 3]), week);
  const render = (props: Partial<Parameters<typeof AnswerCards>[0]>) =>
    domOf(renderToStaticMarkup(<AnswerCards tiles={ALL} selectedView="combined" isError={false} period={week} {...props} />));

  it("adds a price cell that is not counted as an answer card", () => {
    const host = render({ price });
    const cell = host.querySelector('[data-testid="price-figure"]')!;
    expect(cell.textContent).toContain("$3.00");
    const change = cell.querySelector('[data-metric="price"]')!;
    expect(change.textContent).toBe("−25.0%");
    expect(change.getAttribute("data-tone")).toBe("negative");
    expect(change.getAttribute("data-value")).toBe("-1");
    expect([change.getAttribute("data-from"), change.getAttribute("data-to")]).toEqual(["2026-11-03", "2026-11-10"]);
    expect(host.querySelectorAll('[data-testid^="answer-"]:not([data-testid="answer-cards"])')).toHaveLength(3);
    expect(host.firstElementChild?.className).toContain("sm:grid-cols-4");
  });
  it("adds a live line under the exchange balance and the price, and nowhere else", () => {
    const at = "2026-11-10T16:22:00Z";
    const host = render({ price, live: { price: { usd: 3.5, at }, exchange: { total: 12, at } } });
    const lines = [...host.querySelectorAll('[data-role="live"]')];
    expect(lines.map((l) => l.parentElement?.getAttribute("data-testid"))).toEqual(["answer-cex", "price-figure"]);
    expect(lines[0].textContent).toMatch(/^Live .+: 12$/);
    expect(lines[1].textContent).toMatch(/^Live .+: \$3\.50$/);
    expect(render({ price, live: { price: null, exchange: null } }).querySelector('[data-role="live"]')).toBeNull();
    expect(render({ price }).querySelector('[data-role="live"]')).toBeNull();
  });
  it("keeps three columns without a price feed", () => {
    const host = render({ price: null });
    expect(host.querySelector('[data-testid="price-figure"]')).toBeNull();
    expect(host.firstElementChild?.className).toContain("sm:grid-cols-3");
  });
  it("labels a figure whose data starts late", () => {
    const tiles = [tile("holders", { sinceMs: Date.parse("2026-11-06") }), tile("retailHeld"), tile("cex")];
    const host = render({ tiles });
    expect(host.querySelector('[data-testid="answer-holders"] [data-testid="period-note"]')?.textContent).toBe("since Nov 6");
    expect(host.querySelector('[data-testid="answer-cex"] [data-testid="period-note"]')).toBeNull();
  });
  it("explains a withheld change in words, not with a bare symbol", () => {
    const event = { id: "e", date: "2026-11-07", type: "cex-relabel" as const, summary: "Moved.", affects: { artifacts: [], metrics: [] }, backfillStatus: "not-planned" as const };
    const host = render({ tiles: [tile("holders", { changelogEvents: [event] }), tile("retailHeld"), tile("cex")] });
    const value = host.querySelector('[data-testid="answer-holders"] [data-role="value"]')!;
    expect(value.textContent).toMatch(/†\s*not comparable, reclassified Nov 7/);
    expect(value.querySelector("[title]")?.getAttribute("title")).toContain("Moved.");
    expect(value.textContent?.match(/not comparable/g)).toHaveLength(1);
  });
  it("shows a change measured from a reclassification with its days", () => {
    const since = Date.parse("2026-11-07");
    const host = render({ tiles: [tile("holders", { sinceMs: since, reason: "reclassified", breakMs: since }), tile("retailHeld"), tile("cex")] });
    const value = host.querySelector('[data-testid="answer-holders"] [data-role="value"]')!;
    expect(value.textContent).toContain("+2");
    expect(value.textContent).not.toContain("†");
    const note = value.querySelector('[data-testid="period-note"]')!;
    expect(note.textContent).toBe("since Nov 7");
    expect(note.getAttribute("title")).toContain("Wallets were reclassified on Nov 7");
  });
});

describe("AnswerCards all-time-high note", () => {
  it("adds a keyboard-reachable note only on an ATH tile that has one", () => {
    const withNote = renderToStaticMarkup(
      <AnswerCards
        tiles={[tile("holders", { ath: true, athNote: "Based on 5 days of data" }), tile("retailHeld"), tile("cex")]}
        selectedView="combined"
        isError={false}
      />,
    );
    expect(withNote).toContain("All-time high: Based on 5 days of data");
    const without = renderToStaticMarkup(
      <AnswerCards tiles={[tile("holders", { ath: true }), tile("retailHeld"), tile("cex")]} selectedView="combined" isError={false} />,
    );
    expect(without).not.toContain("days of data");
  });
});

const domOf = (html: string): HTMLElement => {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host;
};

describe("AnswerCards cell structure", () => {
  it("gives each answer cell exactly a dt, a value dd and a sub dd, in that order", () => {
    const host = domOf(renderToStaticMarkup(<AnswerCards tiles={ALL} selectedView="combined" isError={false} />));
    const cells = Array.from(host.querySelectorAll<HTMLElement>('[data-testid^="answer-"]:not([data-testid="answer-cards"])'));
    expect(cells).toHaveLength(3);
    for (const cell of cells) {
      expect(Array.from(cell.children).map((c) => c.tagName)).toEqual(["DT", "DD", "DD"]);
      expect(cell.children[1].getAttribute("data-role")).toBe("value");
      expect(cell.children[2].getAttribute("data-role")).toBe("sub");
    }
  });
  it("keeps the sub line and its ATH note inside the sub dd, after the value", () => {
    const host = domOf(
      renderToStaticMarkup(
        <AnswerCards tiles={[tile("holders", { ath: true, athNote: "Based on 5 days" }), tile("retailHeld"), tile("cex")]} selectedView="combined" isError={false} />,
      ),
    );
    const sub = host.querySelector<HTMLElement>('[data-testid="answer-holders"] > dd[data-role="sub"]');
    expect(sub?.textContent).toContain("Sub holders");
    expect(sub?.innerHTML).toContain("All-time high: Based on 5 days");
    expect(sub?.className).toContain("text-ha-accent");
  });
});

describe("AnswerCards", () => {
  it("renders exactly three cards using the tokens, with the label, value and sub line", () => {
    const html = renderToStaticMarkup(<AnswerCards tiles={ALL} selectedView="combined" isError={false} />);
    expect(html.match(/data-testid="answer-(holders|retailHeld|staked|cex)"/g)).toHaveLength(3);
    expect(html).toContain(">V-holders<");
    expect(html).toContain("Sub cex");
    expect(html).toContain("text-foreground");
    expect(html).not.toContain("V-staked");
    expect(html).not.toContain("answer-staked");
  });
  it("tags non-splittable figures when a single chain is selected", () => {
    const html = renderToStaticMarkup(<AnswerCards tiles={ALL} selectedView={"ethereum" as never} isError={false} />);
    expect(html).toContain("All chains");
    const combined = renderToStaticMarkup(<AnswerCards tiles={ALL} selectedView="combined" isError={false} />);
    expect(combined).not.toContain("All chains");
  });
  it("shows a skeleton while loading and a message on error", () => {
    expect(renderToStaticMarkup(<AnswerCards tiles={[]} selectedView="combined" isError={false} />)).toContain("animate-pulse");
    expect(renderToStaticMarkup(<AnswerCards tiles={[]} selectedView="combined" isError />)).toContain("unavailable");
  });
  it("on error renders one full-width message card, not empty boxes", () => {
    const html = renderToStaticMarkup(<AnswerCards tiles={[]} selectedView="combined" isError />);
    expect(html.match(/rounded-lg border/g)).toHaveLength(1);
    expect(html).not.toContain("sm:grid-cols-3");
    expect(html).not.toContain("animate-pulse");
  });
});
