// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { WhatChanged } from "./WhatChanged";
import type { WhatChangedSummary } from "@/lib/whatChanged";

const summary: WhatChangedSummary = {
  headline: "What changed over 7D:",
  footnote: "Footnote.",
  price: { value: -0.5, tone: "negative", from: "2026-11-03", to: "2026-11-10" },
  lines: [
    { id: "retailWallets", text: "Since Nov 6: +3 wallets.", lead: "Since Nov 6: ", figure: "+3", tone: "positive", metric: "retailWallets", value: 3, from: "2026-11-03", to: "2026-11-10" },
    { id: "exchanges", text: "Exchange line.", tone: "neutral", metric: "exchangeBalance", value: null, from: "2026-11-06", to: "2026-11-10", note: "all chains" },
  ],
};

const domOf = (html: string): HTMLElement => {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host;
};

describe("WhatChanged", () => {
  it("renders nothing without a summary", () => {
    expect(renderToStaticMarkup(<WhatChanged summary={null} />)).toBe("");
  });

  it("titles the panel with the headline and lists each line with its data", () => {
    const host = domOf(renderToStaticMarkup(<WhatChanged summary={summary} />));
    const panel = host.querySelector('[data-testid="what-changed"]')!;
    expect(panel.querySelector("h2")?.textContent).toBe(summary.headline);
    expect(panel.textContent).toContain("Footnote.");
    const [wallets, exchanges] = [...panel.querySelectorAll('[data-testid="what-changed-line"]')];
    expect(["metric", "value", "tone", "from", "to"].map((k) => wallets.getAttribute(`data-${k}`))).toEqual([
      "retailWallets", "3", "positive", "2026-11-03", "2026-11-10",
    ]);
    expect(exchanges.hasAttribute("data-value")).toBe(false);
    expect(exchanges.textContent).toBe("Exchange line.(all chains)");
  });

  it("puts the price move's data on the headline, and none without a move", () => {
    const h2 = (s: WhatChangedSummary) => domOf(renderToStaticMarkup(<WhatChanged summary={s} />)).querySelector("h2")!;
    const read = (el: Element) => ["metric", "value", "tone", "from", "to"].map((k) => el.getAttribute(`data-${k}`));
    expect(read(h2(summary))).toEqual(["price", "-0.5", "negative", "2026-11-03", "2026-11-10"]);
    expect(read(h2({ ...summary, price: null }))).toEqual([null, null, null, null, null]);
  });

  it("colors only the leading figure, not the sentence", () => {
    const host = domOf(renderToStaticMarkup(<WhatChanged summary={summary} />));
    const [wallets, exchanges] = [...host.querySelectorAll('[data-testid="what-changed-line"]')];
    expect(wallets.textContent).toBe(summary.lines[0].text);
    expect(wallets.className).not.toContain("text-positive");
    const figure = wallets.querySelector('[data-testid="what-changed-figure"]')!;
    expect([figure.textContent, figure.className]).toEqual(["+3", "text-positive"]);
    expect(exchanges.querySelector('[data-testid="what-changed-figure"]')).toBeNull();
  });
});
