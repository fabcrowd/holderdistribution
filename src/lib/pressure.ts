import type { LedgerReport, Pressure, PressureDay } from "@/lib/projectWallets";

const sum = (list: number[]) => list.reduce((s, v) => s + v, 0);
const soldOn = (d: PressureDay) => sum(Object.values(d.sold));

/** The daily brief: the last finished day, today so far, and each group over 1, 7 and 30 finished days. */
export const pressureBrief = (p: Pressure) => {
  const done = p.days.filter((d) => d.complete);
  const last = done.at(-1) ?? null;
  const today = p.days.at(-1)?.complete === false ? p.days.at(-1)! : null;
  const over = (n: number, id?: string) => sum(done.slice(-n).map((d) => (id ? d.sold[id] ?? 0 : soldOn(d))));
  const volume = (n: number) => sum(done.slice(-n).map((d) => d.volumeUsd ?? 0));
  const usd = (n: number) => sum(done.slice(-n).map((d) => d.soldUsd));
  const rows = p.groups.map((g) => ({ ...g, day: over(1, g.id), week: over(7, g.id), month: over(30, g.id), holds: p.holders.find((h) => h.id === g.id)?.amount ?? null }));
  // Where the last day's selling happened, as a share of that venue's own trading.
  const hot = last?.venueUsd
    ? Object.entries(last.soldAt)
        .map(([id, amount]) => ({ label: p.venues.find((v) => v.id === id)?.label ?? id, amount, share: last.venueUsd![id] > 0 ? (amount * last.close) / last.venueUsd![id] : null }))
        .sort((a, b) => b.amount - a.amount)[0] ?? null
    : null;
  return {
    last,
    today: today ? { date: today.date, sold: soldOn(today) } : null,
    sold: last ? soldOn(last) : 0,
    rows,
    total: { day: over(1), week: over(7), month: over(30), share30: volume(30) > 0 ? usd(30) / volume(30) : null },
    hot,
    /** Days the last day's selling would take to match the money that moves the price 2%. */
    depthShare: last && p.depth?.down ? last.soldUsd / p.depth.down : null,
  };
};

/** What this year's planned release means per day, at today's price and trading. */
export const planLoad = (report: LedgerReport) => {
  const plan = report.network?.plan;
  const p = report.pressure;
  const year = new Date(report.generated).getUTCFullYear();
  const due = plan?.schedule.find((s) => s.year === year) ?? plan?.schedule[0];
  if (!plan || !due || !p?.price) return null;
  const perDay = due.amount / 365;
  return { year: due.year, amount: due.amount, perDay, usdPerDay: perDay * p.price, share: p.avgVolumeUsd ? (perDay * p.price) / p.avgVolumeUsd : null, limit: report.limits?.days.at(-1)?.limit ?? null };
};
