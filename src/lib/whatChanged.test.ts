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
      totalDays: 7,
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
      "1,000 more wallets hold TKN outside exchanges (5,000 now).",
      "10.00M more TKN is held in wallets outside exchanges (+10.0%, 110.00M now).",
      "10.00M more TKN is staked (30.00M now).",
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
      "10.00M more TKN is staked (30.00M now).",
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
  it("states falls in words, keeping the signed value and tone", () => {
    expect(textOf({ retailWallets: figure(4_000, 5_000) }, "retailWallets")).toBe("1,000 fewer wallets hold TKN outside exchanges (4,000 now).");
    expect(textOf({ retailHeld: figure(90e6, 100e6) }, "retailHeld")).toBe(
      "10.00M less TKN is held in wallets outside exchanges (−10.0%, 90.00M now).",
    );
    expect(textOf({ staked: figure(20e6, 30e6) }, "staked")).toBe("10.00M less TKN is staked (20.00M now).");
    expect(textOf({ retailWallets: figure(5_001, 5_000) }, "retailWallets")).toBe("1 more wallet holds TKN outside exchanges (5,001 now).");
    const lines = buildWhatChanged(input({ retailWallets: figure(4_000, 5_000) }))!.lines;
    const wallets = lines.find((l) => l.id === "retailWallets")!;
    expect([wallets.figure, wallets.value, wallets.tone]).toEqual(["1,000", -1_000, "negative"]);
  });
  it("leaves out a percent that would print as 0.0%", () => {
    expect(textOf({ retailHeld: figure(1_000e6 - 0.2e6, 1_000e6) }, "retailHeld")).toBe(
      "200.00K less TKN is held in wallets outside exchanges (999.80M now).",
    );
    const exchange = { total: 999.8e6, history: exchangeRows({ A: 1_000e6 }, { A: 999.8e6 }) };
    expect(textOf({ exchange, flow: null }, "exchanges")).toBe(
      "Exchange balances fell 200.00K TKN, to 999.80M. Largest move: A −200.0K.",
    );
  });
  it("states no change", () => {
    expect(textOf({ retailWallets: figure(4_000, 4_000) }, "retailWallets")).toBe(
      "The number of wallets holding TKN outside exchanges did not change (4,000).",
    );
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
      "Since Nov 6 (price −25.0%): 1,000 more wallets hold TKN outside exchanges (5,000 now).",
      "Since Nov 6 (price −25.0%): 10.00M more TKN is held in wallets outside exchanges (+10.0%, 110.00M now).",
      "Since Nov 6 (price −25.0%): 10.00M more TKN is staked (30.00M now).",
      "On-chain measurements through Nov 10. They describe what holders did, not why the price moved.",
    ]);
    expect(summary.lines.every((l) => l.note === undefined && !l.text.includes("(since"))).toBe(true);
  });

  it("says 'Through' or both days, and leaves the price out without a close on both ends", () => {
    const through = { ...figure(5_000, 4_000), throughMs: Date.parse("2026-11-08") };
    expect(textOf({ ...onlyRetail, priceRows, retailWallets: through }, "retailWallets")).toMatch(/^Through Nov 8: 1,000 more /);
    const both = { ...through, sinceMs: SINCE };
    expect(textOf({ ...onlyRetail, retailWallets: both }, "retailWallets")).toMatch(/^Nov 6 to Nov 8: /);
  });

  it("says after the numbers why earlier days are left out", () => {
    const measured = { ...late(5_000, 4_000), reason: "reclassified" as const, breakMs: SINCE };
    const summary = buildWhatChanged(input({ ...onlyRetail, priceRows, retailWallets: measured, retailHeld: null }))!;
    expect(summary.lines[0].text).toBe(
      "Since Nov 6 (price −25.0%): 1,000 more wallets hold TKN outside exchanges (5,000 now). Earlier days are not comparable: wallets were reclassified on Nov 6.",
    );
    expect([summary.lines[0].value, summary.lines[0].figure]).toEqual([1_000, "1,000"]);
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
  it("needs the feed to have counted every day of the window", () => {
    const counted = (totalDays: number | undefined) => {
      const feed = tiersOf();
      return has({ ...feed, ranges: { "7": { ...feed.ranges["7"], totalDays } } });
    };
    expect(counted(7)).toBe(true);
    expect(counted(6)).toBe(false);
    expect(counted(undefined)).toBe(false);
  });
});

describe("the exchange total belongs to the day the change ends on", () => {
  it("uses the end row when the change ends before the last day", () => {
    const history = exchangeRows({ A: 5e9 }, { A: 3e9 }).map((r) => (r.date === LAST ? { ...r, date: "2026-11-09" } : r));
    const text = textOf({ exchange: { total: 7e9, history }, flow: null }, "exchanges")!;
    expect(text.startsWith("Through Nov 9: ")).toBe(true);
    expect(text).toContain("to 3.00B.");
    expect(text).not.toContain("7.00B");
  });
});

describe("largest move agrees with its sentence", () => {
  const textWith = (start: Record<string, number>, end: Record<string, number>) =>
    textOf({ exchange: { total: 1e9, history: exchangeRows(start, end) } }, "exchanges")!;

  it("skips a move against the total's direction, however large", () => {
    const text = textWith({ Alpha: 5e9, Beta: 5e9 }, { Alpha: 3e9, Beta: 9e9 });
    expect(text).toContain("rose 2.00B");
    expect(text).toContain("Largest move: Beta +4.0B.");
    const fallingSecond = textWith({ Alpha: 5e9, Beta: 5e9, Gamma: 5e9 }, { Alpha: 1e9, Beta: 8e9, Gamma: 7e9 });
    expect(fallingSecond).toContain("rose 1.00B");
    expect(fallingSecond).toContain("Largest move: Beta +3.0B.");
  });

  it("leaves the clause out when the moves in its direction are under a third", () => {
    const text = textWith({ A: 5e9, B: 1e9, C: 1e9, D: 1e9, E: 1e9 }, { A: 4e9, B: 2e9, C: 2e9, D: 2e9, E: 2e9 });
    expect(text).toContain("rose 3.00B");
    expect(text).toContain("Largest move: ");
    const spread = textWith(
      { A: 5e9, B: 1e9, C: 1e9, D: 1e9, E: 1e9, F: 1e9 },
      { A: 1e9, B: 2e9, C: 2e9, D: 2e9, E: 2e9, F: 2e9 },
    );
    expect(spread).toContain("rose 1.00B");
    const small = textWith({ A: 5e9, B: 1e9, C: 1e9, D: 1e9, E: 1e9 }, { A: 5e9, B: 1.25e9, C: 1.25e9, D: 1.25e9, E: 1.25e9 });
    expect(small).not.toContain("Largest move");
  });
});

describe("exchange line measured from a reclassification day", () => {
  const changelog = {
    schemaVersion: 1,
    generatedAt: "",
    events: [{ ...event("2026-11-06"), affects: { artifacts: [], metrics: ["cexBalance"] } }],
  };
  const history = [
    { date: BASE, exchanges: { Alpha: 9e9 }, total: 9e9 },
    { date: "2026-11-06", exchanges: { Alpha: 5e9 }, total: 5e9 },
    { date: LAST, exchanges: { Alpha: 3e9 }, total: 3e9 },
  ];

  it("counts the change and the tracked flow from that day and says why", () => {
    const summary = buildWhatChanged(
      input({ exchange: { total: 3e9, history, changelog }, flow: flowOf(-2e9) }),
    )!;
    const line = summary.lines.find((l) => l.id === "exchanges")!;
    expect(line.text).toBe(
      "Since Nov 6: Exchange balances fell 2.00B TKN (−40.0%), to 3.00B. Largest move: Alpha −2.0B. Tracked transfers over the same days show the same: 2.00B net left exchanges. Earlier days are not comparable: wallets were reclassified on Nov 6.",
    );
    expect([line.value, line.from, line.to]).toEqual([-2e9, "2026-11-06", LAST]);
  });

  it("reads the same with an empty changelog as with none", () => {
    const withEmpty = input({ exchange: { ...input().exchange!, changelog: { schemaVersion: 1, generatedAt: "", events: [] } } });
    expect(buildWhatChanged(withEmpty)).toStrictEqual(buildWhatChanged(input()));
  });
});

describe("exchange line over the exchanges tracked on both days", () => {
  const textWith = (start: Record<string, number>, end: Record<string, number>, flow: WhatChangedInput["flow"] = null) =>
    textOf({ exchange: { total: Object.values(end).reduce((a, b) => a + b, 0), history: exchangeRows(start, end) }, flow }, "exchanges")!;

  it("says what was added, without a total, and never names it", () => {
    const text = textWith({ Alpha: 4e9 }, { Alpha: 5e9, Huge: 3e9 }, flowOf(1e9));
    expect(text).toBe(
      "Exchange balances rose 1.00B TKN (+25.0%) at the 1 exchange tracked on both days. 1 exchange added to tracking since Nov 3 (3.00B) is not counted. Largest move: Alpha +1.0B. Tracked transfers over the same days show the same: 1.00B net moved to exchanges.",
    );
    expect(text).not.toContain("Huge");
  });

  it("says what was dropped, in the plural, and never names it", () => {
    const text = textWith({ Alpha: 4e9, Beta: 4e9, Old: 6e9, Older: 1e9 }, { Alpha: 3e9, Beta: 3e9 });
    expect(text).toBe(
      "Exchange balances fell 2.00B TKN (−25.0%) at the 2 exchanges tracked on both days. 2 exchanges no longer tracked (7.00B on Nov 3) are not counted. Largest move: Alpha −1.0B.",
    );
    expect(text).not.toContain("Old");
  });

  it("says since then behind the line's own days", () => {
    const history = exchangeRows({ Alpha: 4e9 }, { Alpha: 5e9, New: 1e9, Newer: 1e9 }, "2026-11-05");
    const text = textOf({ exchange: { total: 7e9, history }, flow: null }, "exchanges")!;
    expect(text).toContain("Since Nov 5: Exchange balances rose");
    expect(text).toContain("2 exchanges added to tracking since then (2.00B) are not counted.");
    expect(text).not.toContain(", to ");
  });

  it("prints the plain sentence, with the end row's total, when the leftover is immaterial", () => {
    expect(textWith({ Alpha: 4e9 }, { Alpha: 5e9, Dust: 0.04 })).toBe(
      "Exchange balances rose 1.00B TKN (+25.0%), to 5.00B. Largest move: Alpha +1.0B.",
    );
  });

  it("says unchanged at the compared exchanges", () => {
    expect(textWith({ Alpha: 4e9 }, { Alpha: 4e9, New: 1e9 })).toBe(
      "Exchange balances were unchanged at the 1 exchange tracked on both days. 1 exchange added to tracking since Nov 3 (1.00B) is not counted.",
    );
  });
});

describe("largest move and wallet set changes", () => {
  const changelog = (...names: string[]) => ({
    schemaVersion: 1,
    generatedAt: "",
    events: [
      { ...event("2026-11-06"), summary: `${names.join(" and ")} wallet added.`, affects: { artifacts: [], metrics: ["cexBalance"] } },
    ],
  });
  const textWith = (start: Record<string, number>, end: Record<string, number>, ...names: string[]) =>
    textOf({ exchange: { total: 1e9, history: exchangeRows(start, end), changelog: changelog(...names) } }, "exchanges")!;

  it("names the largest unflagged exchange when it is a third of the change", () => {
    const text = textWith({ Alpha: 5e9, Beta: 3e9 }, { Alpha: 2e9, Beta: 1e9 }, "Alpha");
    expect(text).toContain("Largest move: Beta −2.0B.");
  });
  it("leaves the clause out when the unflagged ones are under a third", () => {
    expect(textWith({ Alpha: 5e9, Beta: 3e9 }, { Alpha: 2e9, Beta: 2.5e9 }, "Alpha")).not.toContain("Largest move");
    expect(textWith({ Alpha: 5e9, Beta: 3e9 }, { Alpha: 2e9, Beta: 1e9 }, "Alpha", "Beta")).not.toContain("Largest move");
  });
});

describe("a 1D change whose baseline row is missing", () => {
  const one = resolvePeriod("1d", Date.parse(LAST));
  it("says since on the line and no longer claims the same days", () => {
    const summary = buildWhatChanged(
      input({
        period: one,
        price: buildPriceFigure([{ date: "2026-11-09", usd: 4 }, { date: LAST, usd: 3 }], one),
        exchange: { total: 3e9, history: exchangeRows({ Alpha: 5e9 }, { Alpha: 3e9 }, "2026-11-08") },
        flow: null,
        retailWallets: null,
        retailHeld: null,
        staked: null,
        tierOutflows: null,
      }),
    )!;
    expect(summary.headline).toBe("Price fell 25.0% over 1D ($4.00 to $3.00). What holders did:");
    expect(summary.lines[0].text.startsWith("Since Nov 8: ")).toBe(true);
    expect(summary.lines[0].from).toBe("2026-11-08");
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
