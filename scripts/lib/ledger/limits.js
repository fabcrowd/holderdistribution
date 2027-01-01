/**
 * Daily selling limit and its permanent record (ledger config `market.limit`, optional).
 *
 * limit = the lower of `share` of the reference volume and `maxToken`. Reference volume = average daily volume in
 * tokens over the `days` days BEFORE the day, so the limit is known before anyone sells and a day's own selling
 * cannot raise it. data/<slug>/ledger/limit-log.json keeps every day for good (the ledger itself keeps 90 days).
 */
const DAY_MS = 86400_000;
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const startMs = (date) => Date.parse(`${date}T00:00:00Z`);

/** { reference, limit, volatility } for `date` from the full days before it; null with fewer than `minDays` of them. */
export function limitOn(date, marketDays, rule) {
  const from = startMs(date) - rule.days * DAY_MS;
  const prior = marketDays.filter((d) => d.complete && d.volume > 0 && startMs(d.date) >= from && d.date < date);
  if (prior.length < rule.minDays) return null;
  const reference = mean(prior.map((d) => d.volume / ((d.open + d.close) / 2)));
  const avg = mean(prior.map((d) => d.change));
  return {
    reference: Math.round(reference),
    limit: Math.round(Math.min(rule.share * reference, rule.maxToken)),
    volatility: Number(Math.sqrt(mean(prior.map((d) => (d.change - avg) ** 2))).toFixed(5)),
  };
}

/**
 * Merge this run's days into the record. A finished day's limit is frozen the first time it is written, so a later
 * rule change or revised volume never rewrites history. Its sold amounts follow the ledger while the whole day is
 * still inside the ledger's history. `checked` = every chain was read past the end of the day.
 *
 * @param {object|null} prev     limit-log.json
 * @param {object[]} days        sellingDays() rows
 * @param {object} p
 * @param {object} p.rule        cfg.market.limit
 * @param {object[]} p.marketDays  every market day, including the ones before selling is tracked
 * @param {number} p.since       first second of the ledger's history
 * @param {number|null} p.readThrough  epoch seconds every configured chain has been read to
 */
export function updateLimitLog(prev, days, { rule, marketDays, since, readThrough }) {
  const log = new Map((prev?.days ?? []).map((d) => [d.date, d]));
  for (const d of days) {
    const old = log.get(d.date);
    const checked = !!d.complete && readThrough !== null && (startMs(d.date) + DAY_MS) / 1000 <= readThrough;
    if (old?.checked && (!checked || startMs(d.date) / 1000 < since)) continue;
    const kept = old?.complete ? old : limitOn(d.date, marketDays, rule);
    if (!kept) continue;
    log.set(d.date, {
      date: d.date, reference: kept.reference, limit: kept.limit, volatility: kept.volatility,
      open: d.open, close: d.close, change: d.change, volume: d.volume, sold: d.sold, complete: d.complete, checked,
    });
  }
  return { version: 1, rule, days: [...log.values()].sort((a, b) => (a.date < b.date ? -1 : 1)) };
}

/** Epoch seconds every chain in `chains` has been read to, for every wallet; null when one was never read or an added wallet's history is still open. */
export function readThroughSec(chains, cursors) {
  const heads = chains.map((c) => (cursors?.[c]?.backfill ? NaN : Date.parse(cursors?.[c]?.headTime ?? "")));
  return heads.some(Number.isNaN) ? null : Math.floor(Math.min(...heads) / 1000);
}
