import { describe, expect, it } from "vitest";
import { buildPriceFigure } from "./answerCards";
import type { ClassificationEvent } from "./classificationChangelog";
import { resolvePeriod } from "./period";
import { buildWhatChanged, type WhatChangedInput } from "./whatChanged";

const period = resolvePeriod("7d", Date.parse("2026-11-10"));
const BASE = "2026-11-03";
const LAST = "2026-11-10";

const iso = (day: number) => `2026-11-${String(day).padStart(2, "0")}`;

const exchangeRows = (start: Record<string, number>, end: Record<string, number>, startDate = BASE) =>
  [
    [startDate, start],
    [LAST, end],
  ].map(([date, exchanges]) => ({
    date: date as string,
    exchanges: exchanges as Record<string, number>,
    total: Object.values(exchanges as Record<string, number>).reduce((a, b) => a + b, 0),
  }));

/** A settled flow feed for Nov 1 to 10 whose period rows (Nov 4 to 10) net to `net`. */
const flowOf = (net: number, firstDay = 1, lastDay = 10): WhatChangedInput["flow"] => ({
  settledEnd: Date.parse("2026-11-11"),
  rows: Array.from({ length: lastDay - firstDay + 1 }, (_, i) => {
    const day = firstDay + i;
    const value = day === 7 ? net : 0;
    return { date: iso(day), in: Math.max(value, 0), out: Math.max(-value, 0) };
  }),
});

const event = (date: string, type: ClassificationEvent["type"] = "cex-relabel"): ClassificationEvent => ({
  id: date,
  date,
  type,
  summary: "Moved.",
  affects: { artifacts: [], metrics: [] },
  backfillStatus: "not-planned",
});

const figure = (current: number, previous: number | null, events?: ClassificationEvent[]) => ({
  current,
  previous,
  span: { from: BASE, to: LAST },
  sinceMs: null,
  throughMs: null,
  events,
});

const priceOf = (from: number, to: number, fromDate = BASE) =>
  buildPriceFigure([{ date: fromDate, usd: from }, { date: LAST, usd: to }], period);

const tiersOf = (over: Partial<NonNullable<WhatChangedInput["tierOutflows"]>> = {}, from = "2026-11-04", to = LAST) => ({
  complete: true,
  latestDate: LAST,
  ranges: {
    "7": {
      from,
      to,
      tiers: {
        "1K-10K": { dex: 0, cex: 1_000_000, moved: 0 },
        "10K-100K": { dex: 0, cex: 5_000_000, moved: 0 },
      },
    },
  },
  ...over,
});

const input = (over: Partial<WhatChangedInput> = {}): WhatChangedInput => ({
  ticker: "TKN",
  period,
  chainSelected: false,
  price: priceOf(0.004, 0.003),
  exchange: { total: 3_000_000_000, history: exchangeRows({ Alpha: 4e9, Beta: 1e9 }, { Alpha: 2e9, Beta: 1e9 }) },
  flow: flowOf(-2e9),
  retailWallets: figure(5_000, 4_000),
  retailHeld: figure(110e6, 100e6),
  staked: figure(30e6, 20e6),
  tierOutflows: tiersOf(),
  ...over,
});

const textOf = (over: Partial<WhatChangedInput>, id: string) =>
  buildWhatChanged(input(over))?.lines.find((l) => l.id === id)?.text;

describe("buildWhatChanged: price down, flow reconciles", () => {
  const summary = buildWhatChanged(input())!;

  it("writes the headline, lines in order and footnote", () => {
    expect(summary.headline).toBe("Price fell 25.0% over 7D ($0.004000 to $0.003000). Over the same days:");
    expect(summary.lines.map((l) => l.text)).toEqual([
      "Exchange balances fell 2.00B TKN (−40.0%), to 3.00B. Largest move: Alpha −2.0B. Tracked transfers over the same days show the same: 2.00B net left exchanges.",
      "+1,000 wallets hold TKN outside exchanges (5,000 now).",
      "+10.00M TKN held in wallets outside exchanges (+10.0%, 110.00M now).",
      "+10.00M TKN staked (30.00M now).",
      "The 10K-100K wallet tier sent the most to exchanges: 5.00M TKN.",
    ]);
    expect(summary.footnote).toBe("On-chain measurements through Nov 10. They describe what holders did, not why the price moved.");
  });

  it("carries metric, signed value, tone and days on every line", () => {
    expect(summary.lines.map((l) => [l.metric, l.value, l.tone, l.from, l.to])).toEqual([
      ["exchangeBalance", -2e9, "neutral", BASE, LAST],
      ["retailWallets", 1_000, "positive", BASE, LAST],
      ["retailHeld", 10e6, "positive", BASE, LAST],
      ["staked", 10e6, "positive", BASE, LAST],
      ["tierBalance", -5e6, "negative", "2026-11-04", LAST],
    ]);
  });
});

describe("buildWhatChanged: price down, flow does not reconcile, wallets reclassified", () => {
  it("writes the summary", () => {
    const events = [event("2026-11-07")];
    const summary = buildWhatChanged(
      input({ flow: flowOf(-5.2e9), retailWallets: figure(5_000, 4_000, events), retailHeld: figure(110e6, 100e6, events) }),
    )!;
    expect([summary.headline, ...summary.lines.map((l) => l.text), summary.footnote]).toEqual([
      "Price fell 25.0% over 7D ($0.004000 to $0.003000). Over the same days:",
      "Exchange balances fell 2.00B TKN (−40.0%), to 3.00B. Largest move: Alpha −2.0B. Tracked transfers over the same days show 5.20B net leaving exchanges; the two measures do not reconcile for these days.",
      "Retail wallet counts are not comparable across these days (wallets were reclassified on Nov 7).",
      "Retail holdings are not comparable across these days (wallets were reclassified on Nov 7).",
      "+10.00M TKN staked (30.00M now).",
      "The 10K-100K wallet tier sent the most to exchanges: 5.00M TKN.",
      "On-chain measurements through Nov 10. They describe what holders did, not why the price moved.",
    ]);
  });
});

describe("headline", () => {
  const headline = (price: WhatChangedInput["price"]) => buildWhatChanged(input({ price }))!.headline;
  it("says rose, flat (under 0.05%) or fell", () => {
    expect(headline(priceOf(2, 3))).toBe("Price rose 50.0% over 7D ($2.00 to $3.00). Over the same days:");
    expect(headline(priceOf(10_000, 10_004))).toContain("Price was flat over 7D");
    expect(headline(priceOf(10_000, 10_006))).toContain("Price rose 0.1%");
  });
  it("works without a price feed or a price baseline", () => {
    expect(headline(null)).toBe("What changed over 7D:");
    expect(headline(buildPriceFigure([{ date: LAST, usd: 2 }], period))).toBe("What changed over 7D:");
  });
  it("names the real days when the price covers only part of the period", () => {
    expect(headline(priceOf(4, 3, "2026-11-06"))).toBe("Price fell 25.0% from Nov 6 to Nov 10 ($4.00 to $3.00). What holders did:");
  });
});

describe("exchange line and the flow tolerance (D8)", () => {
  // Balance falls 2B from 5B: tolerance is max(12.5M, 100M) = 100M.
  it("agrees up to the tolerance and not beyond it", () => {
    expect(textOf({ flow: flowOf(-2.1e9) }, "exchanges")).toContain("Tracked transfers over the same days show the same: 2.10B net left exchanges.");
    expect(textOf({ flow: flowOf(-2.11e9) }, "exchanges")).toContain(
      "Tracked transfers over the same days show 2.11B net leaving exchanges; the two measures do not reconcile for these days.",
    );
  });
  it("uses the share of the starting balance when the change is small", () => {
    const exchange = { total: 999e6, history: exchangeRows({ Alpha: 1000e6 }, { Alpha: 999e6 }) };
    // Tolerance max(2.5M, 50K) = 2.5M.
    expect(textOf({ exchange, flow: flowOf(-3.5e6) }, "exchanges")).toContain("show the same");
    expect(textOf({ exchange, flow: flowOf(-3.6e6) }, "exchanges")).toContain("do not reconcile");
  });
  it("never agrees across opposite signs", () => {
    const exchange = { total: 999e6, history: exchangeRows({ Alpha: 1000e6 }, { Alpha: 999e6 }) };
    expect(textOf({ exchange, flow: flowOf(1e5) }, "exchanges")).toContain("show 100.00K net moving to exchanges; the two measures do not reconcile");
  });
  it("leaves the flow out when the feed does not cover the balance days", () => {
    expect(textOf({ flow: flowOf(-2e9, 6, 10) }, "exchanges")).not.toContain("Tracked transfers");
    expect(textOf({ flow: flowOf(-2e9, 1, 9) }, "exchanges")).not.toContain("Tracked transfers");
    expect(textOf({ flow: null }, "exchanges")).not.toContain("Tracked transfers");
  });
  it("measures the flow over a short balance span and starts the line with its days", () => {
    const exchange = { total: 3e9, history: exchangeRows({ Alpha: 5e9 }, { Alpha: 3e9 }, "2026-11-06") };
    const line = buildWhatChanged(input({ exchange, flow: flowOf(-2e9, 7, 10) }))!.lines[0];
    expect(line.text).toContain("show the same");
    expect(line.text.startsWith("Since Nov 6: Exchange balances fell")).toBe(true);
    expect([line.note, line.from, line.to]).toEqual([undefined, "2026-11-06", LAST]);
  });
  it("names no largest move when none reaches a third of the change", () => {
    const start = { A: 100e6, B: 100e6, C: 100e6, D: 100e6 };
    const end = { A: 75e6, B: 75e6, C: 75e6, D: 75e6 };
    expect(textOf({ exchange: { total: 300e6, history: exchangeRows(start, end) } }, "exchanges")).not.toContain("Largest move");
  });
  it("says unchanged and rose", () => {
    const flat = { total: 5e6, history: exchangeRows({ A: 5e6 }, { A: 5e6 }) };
    expect(textOf({ exchange: flat, flow: flowOf(0) }, "exchanges")).toBe(
      "Exchange balances were unchanged at 5.00M TKN. Tracked transfers over the same days show the same: no net movement.",
    );
    const up = { total: 6e6, history: exchangeRows({ A: 5e6 }, { A: 6e6 }) };
    expect(textOf({ exchange: up, flow: flowOf(1e6) }, "exchanges")).toContain("rose 1.00M TKN (+20.0%), to 6.00M.");
  });
  it("withholds the change across a reclassification", () => {
    const exchange = { ...input().exchange!, events: [event("2026-11-06")] };
    const line = buildWhatChanged(input({ exchange }))!.lines[0];
    expect(line.text).toBe("Exchange balances are not comparable across these days (wallets were reclassified on Nov 6).");
    expect([line.value, line.tone]).toEqual([null, "neutral"]);
  });
});

describe("retail and staked lines", () => {
  it("states falls with a true minus sign", () => {
    expect(textOf({ retailWallets: figure(4_000, 5_000) }, "retailWallets")).toBe("−1,000 wallets hold TKN outside exchanges (4,000 now).");
    expect(textOf({ retailHeld: figure(90e6, 100e6) }, "retailHeld")).toBe(
      "−10.00M TKN held in wallets outside exchanges (−10.0%, 90.00M now).",
    );
  });
  it("states no change", () => {
    expect(textOf({ retailWallets: figure(4_000, 4_000) }, "retailWallets")).toContain("is unchanged (4,000 now)");
    expect(textOf({ staked: figure(5e6, 5e6) }, "staked")).toBe("Staked TKN is unchanged (5.00M now).");
  });
  it("says why retail figures are not comparable, and leaves staked out", () => {
    const blocked = figure(1, 2, [event("2026-11-05"), event("2026-11-07")]);
    expect(textOf({ retailWallets: blocked }, "retailWallets")).toBe(
      "Retail wallet counts are not comparable across these days (wallets were reclassified on Nov 7).",
    );
    expect(textOf({ retailHeld: blocked }, "retailHeld")).toBe(
      "Retail holdings are not comparable across these days (wallets were reclassified on Nov 7).",
    );
    expect(textOf({ retailHeld: figure(1, 2, [event("2026-11-07", "other")]) }, "retailHeld")).toContain("what is measured changed on Nov 7");
    expect(textOf({ staked: blocked }, "staked")).toBeUndefined();
  });
  it("omits lines whose data is missing", () => {
    const summary = buildWhatChanged(
      input({ exchange: null, retailWallets: figure(1, null), retailHeld: null, staked: figure(1, null), tierOutflows: null }),
    );
    expect(summary).toBeNull();
    const only = buildWhatChanged(input({ exchange: null, retailHeld: null, staked: null, tierOutflows: null }))!;
    expect(only.lines.map((l) => l.id)).toEqual(["retailWallets"]);
  });
});

describe("lines that cover other days than the period", () => {
  const SINCE = Date.parse("2026-11-06");
  const late = (current: number, previous: number) => ({
    ...figure(current, previous),
    span: { from: "2026-11-06", to: LAST },
    sinceMs: SINCE,
  });
  const priceRows = [
    { date: BASE, usd: 4 },
    { date: "2026-11-06", usd: 4 },
    { date: LAST, usd: 3 },
  ];
  const lateExchange = { total: 3e9, history: exchangeRows({ Alpha: 5e9 }, { Alpha: 3e9 }, "2026-11-06") };
  const onlyRetail = { exchange: null, staked: null, tierOutflows: null };

  it("says 'Over the same days' only when every line covers the period", () => {
    expect(buildWhatChanged(input())!.headline).toContain("Over the same days:");
    const mixed = buildWhatChanged(input({ retailWallets: late(5_000, 4_000) }))!;
    expect(mixed.headline).toContain("What holders did:");
    expect(mixed.headline).not.toContain("same days");
  });

  it("starts every late line with its days and the price change over them", () => {
    const summary = buildWhatChanged(
      input({
        priceRows,
        exchange: lateExchange,
        flow: flowOf(-2e9),
        retailWallets: late(5_000, 4_000),
        retailHeld: late(110e6, 100e6),
        staked: late(30e6, 20e6),
        tierOutflows: null,
      }),
    )!;
    expect([summary.headline, ...summary.lines.map((l) => l.text), summary.footnote]).toEqual([
      "Price fell 25.0% over 7D ($0.004000 to $0.003000). What holders did:",
      "Since Nov 6 (price −25.0%): Exchange balances fell 2.00B TKN (−40.0%), to 3.00B. Largest move: Alpha −2.0B. Tracked transfers over the same days show the same: 2.00B net left exchanges.",
      "Since Nov 6 (price −25.0%): +1,000 wallets hold TKN outside exchanges (5,000 now).",
      "Since Nov 6 (price −25.0%): +10.00M TKN held in wallets outside exchanges (+10.0%, 110.00M now).",
      "Since Nov 6 (price −25.0%): +10.00M TKN staked (30.00M now).",
      "On-chain measurements through Nov 10. They describe what holders did, not why the price moved.",
    ]);
    expect(summary.lines.every((l) => l.note === undefined && !l.text.includes("(since"))).toBe(true);
  });

  it("says 'Through' or both days, and leaves the price out without a close on both ends", () => {
    const through = { ...figure(5_000, 4_000), throughMs: Date.parse("2026-11-08") };
    expect(textOf({ ...onlyRetail, priceRows, retailWallets: through }, "retailWallets")).toMatch(/^Through Nov 8: \+1,000 /);
    const both = { ...through, sinceMs: SINCE };
    expect(textOf({ ...onlyRetail, retailWallets: both }, "retailWallets")).toMatch(/^Nov 6 to Nov 8: /);
  });

  it("says after the numbers why earlier days are left out", () => {
    const measured = { ...late(5_000, 4_000), reason: "reclassified" as const, breakMs: SINCE };
    const summary = buildWhatChanged(input({ ...onlyRetail, priceRows, retailWallets: measured, retailHeld: null }))!;
    expect(summary.lines[0].text).toBe(
      "Since Nov 6 (price −25.0%): +1,000 wallets hold TKN outside exchanges (5,000 now). Earlier days are not comparable: wallets were reclassified on Nov 6.",
    );
    expect([summary.lines[0].value, summary.lines[0].figure]).toEqual([1_000, "+1,000"]);
    const remeasured = { ...measured, reason: "remeasured" as const };
    expect(textOf({ ...onlyRetail, retailWallets: remeasured }, "retailWallets")).toContain("what is measured changed on Nov 6.");
  });
});

describe("tier line", () => {
  const has = (tierOutflows: WhatChangedInput["tierOutflows"]) => textOf({ tierOutflows }, "tier") !== undefined;
  it("needs a complete feed covering exactly the period's days", () => {
    expect(has(tiersOf())).toBe(true);
    expect(has(tiersOf({ complete: false }))).toBe(false);
    expect(has(tiersOf({ complete: undefined }))).toBe(false);
    expect(has(tiersOf({}, "2026-11-03"))).toBe(false);
    expect(has(tiersOf({}, "2026-11-04", "2026-11-09"))).toBe(false);
    expect(has({ complete: true, ranges: {} })).toBe(false);
  });
});

describe("chain selection", () => {
  it("says which figures cover all chains", () => {
    expect(buildWhatChanged(input({ chainSelected: true }))!.footnote).toMatch(/Price and exchange figures are for all chains\.$/);
    expect(buildWhatChanged(input({ chainSelected: true, price: null }))!.footnote).toMatch(/ Exchange figures are for all chains\.$/);
    expect(buildWhatChanged(input())!.footnote).not.toContain("all chains");
  });
});

describe("no cause is ever stated or implied", () => {
  const CAUSAL = /because|due to|driven by|caused|led to|as a result|sell-off|dumped|panic/i;
  const blocked = figure(1, 2, [event("2026-11-07")]);
  const fixtures: Array<Partial<WhatChangedInput>> = [
    {},
    { price: null },
    { price: priceOf(2, 3), flow: flowOf(5e9), chainSelected: true },
    { price: priceOf(10_000, 10_000) },
    { price: priceOf(4, 3, "2026-11-06"), flow: flowOf(0) },
    { exchange: { ...input().exchange!, events: [event("2026-11-06", "other")] }, retailWallets: blocked, retailHeld: blocked },
    { retailWallets: figure(1, 1), retailHeld: figure(1, 1), staked: figure(1, 1) },
    { retailWallets: figure(1, 2), retailHeld: figure(1e6, 2e6), staked: figure(1e6, 2e6) },
  ];
  it.each(fixtures)("fixture %#", (over) => {
    const s = buildWhatChanged(input(over))!;
    const every = [s.headline, s.footnote, ...s.lines.flatMap((l) => [l.text, l.note ?? ""])].join(" ");
    expect(every).not.toMatch(CAUSAL);
  });
});
