import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ChangeIndicator } from "./ChangeIndicator";
import { WithheldChange } from "./terminal/TerminalPanel";
import type { ClassificationEvent } from "@/lib/classificationChangelog";

const event = (type: ClassificationEvent["type"]): ClassificationEvent => ({
  id: type,
  date: "2000-04-09",
  type,
  summary: "Moved.",
  affects: { artifacts: [], metrics: [] },
  backfillStatus: "not-planned",
});

/** Visible copy only: titles and aria labels carry the explainer. */
const words = (html: string) => html.replace(/<[^>]*>/g, " ").match(/not comparable/gi)?.length ?? 0;
const withheld = [event("cex-relabel")];

describe("ChangeIndicator row", () => {
  it("names its row in data-row, and a total carries none", () => {
    for (const variant of ["pill", "plain"] as const) {
      expect(renderToStaticMarkup(<ChangeIndicator variant={variant} current={2} previous={1} metric="tierWallets" row="1-10" />)).toContain('data-row="1-10"');
      expect(renderToStaticMarkup(<ChangeIndicator variant={variant} current={2} previous={1} metric="tierWallets" />)).not.toContain("data-row");
    }
  });
});

describe("ChangeIndicator withheld words", () => {
  it("prints them once in the plain form", () => {
    const html = renderToStaticMarkup(<ChangeIndicator variant="plain" current={2} previous={1} changelogEvents={withheld} />);
    expect(words(html)).toBe(1);
  });

  it("is the only printer of them inside WithheldChange", () => {
    expect(words(renderToStaticMarkup(<WithheldChange events={withheld} />))).toBe(1);
  });

  it("prints them at most once in the pill form", () => {
    for (const type of ["cex-relabel", "other"] as const) {
      const html = renderToStaticMarkup(<ChangeIndicator current={2} previous={1} changelogEvents={[event(type)]} />);
      expect(words(html)).toBe(type === "other" ? 1 : 0);
    }
  });
});
