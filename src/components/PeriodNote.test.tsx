import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PeriodNote } from "./PeriodNote";
import { resolvePeriod } from "@/lib/period";

const period = resolvePeriod("ytd", Date.UTC(2026, 11, 20));
const jan18 = Date.UTC(2026, 0, 18);
const dec18 = Date.UTC(2026, 11, 18);

describe("PeriodNote", () => {
  it("renders nothing when the data covers the period", () => {
    for (const span of [undefined, null, {}, { sinceMs: null, throughMs: null }]) {
      expect(renderToStaticMarkup(<PeriodNote period={period} span={span} />)).toBe("");
    }
  });

  it.each([
    [{ sinceMs: jan18 }, "since Jan 18"],
    [{ throughMs: dec18 }, "through Dec 18"],
    [{ sinceMs: jan18, throughMs: dec18 }, "Jan 18 to Dec 18"],
  ])("labels %o", (span, label) => {
    const html = renderToStaticMarkup(<PeriodNote period={period} span={span} />);
    expect(html).toContain('data-testid="period-note"');
    expect(html).toContain(`>${label}</span>`);
  });

  it.each([
    ["reclassified" as const, "Wallets were reclassified on Jan 18"],
    ["remeasured" as const, "What is measured changed on Jan 18"],
  ])("says why a %s change starts later", (reason, start) => {
    const html = renderToStaticMarkup(<PeriodNote period={period} span={{ sinceMs: jan18, reason, breakMs: jan18 }} />);
    expect(html).toContain(">since Jan 18</span>");
    expect(html).toContain(`title="${start}, so this change is measured from that day (selected period: YTD)."`);
  });

  it("marks a change that leaves exchanges out, with or without days", () => {
    const sameExchanges = "The change counts the 2 exchanges tracked on both days.";
    const onBaseline = renderToStaticMarkup(<PeriodNote period={period} span={{ sameExchanges }} />);
    expect(onBaseline).toContain(">same exchanges</span>");
    expect(onBaseline).toContain(`title="${sameExchanges}"`);
    const dated = renderToStaticMarkup(<PeriodNote period={period} span={{ sinceMs: jan18, sameExchanges }} />);
    expect(dated).toContain(">since Jan 18 · same exchanges</span>");
  });

  it("explains the label in a full sentence and keeps extra classes", () => {
    const html = renderToStaticMarkup(<PeriodNote period={period} span={{ sinceMs: jan18 }} className="ml-1" />);
    expect(html).toContain('class="text-xs text-muted-foreground whitespace-nowrap ml-1"');
  });

  it.each([
    [{ sinceMs: jan18 }, "Covers the days since Jan 18"],
    [{ throughMs: dec18 }, "Covers the days through Dec 18"],
    [{ sinceMs: jan18, throughMs: dec18 }, "Covers Jan 18 to Dec 18"],
  ])("titles %o as a sentence", (span, start) => {
    const html = renderToStaticMarkup(<PeriodNote period={period} span={span} />);
    expect(html).toContain(`title="${start}: this data does not span the whole selected period (YTD)."`);
  });
});
