import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Delta, WithheldNote } from "./TerminalPanel";
import type { ClassificationEvent } from "@/lib/classificationChangelog";

const event = (date: string, type: string) => ({ date, type, summary: "stub" }) as unknown as ClassificationEvent;
const format = (n: number) => String(n);

describe("Delta", () => {
  it("colors by the metric's polarity, not by the sign", () => {
    const span = { from: "2026-01-01", to: "2026-01-31" };
    expect(renderToStaticMarkup(<Delta value={5} format={format} metric="exchangeNetFlow" span={span} />)).toContain(
      'data-tone="negative" data-from="2026-01-01" data-to="2026-01-31"',
    );
    for (const metric of ["exchangeBalance", "concentration"] as const) {
      expect(renderToStaticMarkup(<Delta value={5} format={format} metric={metric} span={span} />)).toContain('data-tone="neutral"');
    }
  });

  it("names its row in data-row, and a total carries none", () => {
    expect(renderToStaticMarkup(<Delta value={5} format={format} metric="exchangeBalance" row="top-10" />)).toContain('data-row="top-10"');
    expect(renderToStaticMarkup(<Delta value={5} format={format} metric="exchangeBalance" />)).not.toContain("data-row");
  });

  it("says in words why a change is withheld, with the latest date", () => {
    const html = renderToStaticMarkup(
      <Delta value={5} format={format} metric="retailWallets" relabel={[event("2000-03-02", "relabel"), event("2000-04-09", "relabel")]} />,
    );
    expect(html).toContain("†");
    expect(html).toContain("not comparable, reclassified Apr 9, 2000");
    expect(html).not.toContain("data-value");
  });

  it("does not call a measurement gap a reclassification", () => {
    const html = renderToStaticMarkup(<Delta value={0} format={format} relabel={[event("2000-03-02", "other")]} />);
    expect(html).toContain("not comparable, measurement changed Mar 2, 2000");
    expect(html).not.toContain(", reclassified");
  });

  it("prints the withheld words once", () => {
    const html = renderToStaticMarkup(<Delta value={5} format={format} relabel={[event("2000-03-02", "relabel")]} />);
    // Text only: the explainer in the title and aria attributes is not visible copy.
    expect(html.replace(/<[^>]*>/g, " ").match(/not comparable/g)).toHaveLength(1);
  });

  it("shows a dash in a table cell and leaves the reason to the one note", () => {
    const events = [event("2000-03-02", "relabel"), event("2000-04-09", "relabel")];
    const cell = renderToStaticMarkup(<Delta inTable value={5} format={format} relabel={events} />);
    expect(cell).toContain("—");
    expect(cell).not.toContain("reclassified");
    expect(renderToStaticMarkup(<WithheldNote events={events} />)).toContain(
      "† Changes are not comparable across these days: wallets were reclassified on Apr 9, 2000.",
    );
    expect(renderToStaticMarkup(<WithheldNote events={[]} />)).toBe("");
  });
});
