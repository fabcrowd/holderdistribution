import { describe, expect, it } from "vitest";
import { limitOn, readThroughSec, updateLimitLog } from "./limits.js";

const rule = { share: 0.1, maxToken: 50, days: 3, minDays: 2, label: "test" };
const iso = (i) => new Date(Date.parse("2026-10-01T00:00:00Z") + i * 86400_000).toISOString().slice(0, 10);
const sec = (i) => Date.parse(`${iso(i)}T00:00:00Z`) / 1000;
/** Price 2, so token volume = usd / 2. */
const day = (i, usd, sold = 0, complete = true) => ({ date: iso(i), open: 2, close: 2, change: 0, volume: complete ? usd : null, complete, sold: { a: sold } });

describe("daily selling limit", () => {
  it("uses only the full days before, in tokens, and the lower of the share and the maximum", () => {
    const days = [day(0, 9999), day(1, 200), day(2, 400), day(3, 600), day(4, 99999)];
    expect(limitOn(iso(4), days, rule)).toMatchObject({ reference: 200, limit: 20 });
    expect(limitOn(iso(5), days, rule).limit).toBe(50);
    expect(limitOn(iso(1), days, rule)).toBeNull();
  });

  it("freezes a finished day's limit but follows late sales while the day is in the ledger's history", () => {
    const market = [day(0, 200), day(1, 200), day(2, 200, 5)];
    const p = { rule, marketDays: market, since: sec(0), readThrough: sec(3) };
    const first = updateLimitLog(null, market, p);
    expect(first.days).toMatchObject([{ date: iso(2), limit: 10, sold: { a: 5 }, checked: true }]);
    const later = [day(0, 900), day(1, 900), day(2, 900, 12)];
    const second = updateLimitLog(first, later, { ...p, marketDays: later, rule: { ...rule, share: 0.5 } });
    expect(second.days[0]).toMatchObject({ limit: 10, sold: { a: 12 } });
    // Partly out of the history window: the stored day stands, and days that left the ledger stay in the record.
    expect(updateLimitLog(second, [day(2, 900, 1)], { ...p, since: sec(2) + 60 }).days).toEqual(second.days);
    expect(updateLimitLog(second, [], p).days).toEqual(second.days);
  });

  it("does not call a day checked until every chain was read past its end", () => {
    const market = [day(0, 200), day(1, 200), day(2, 200), day(3, 0, 1, false)];
    const run = (readThrough) => updateLimitLog(null, market, { rule, marketDays: market, since: sec(0), readThrough }).days.map((d) => d.checked);
    expect(run(sec(3) - 1)).toEqual([false, false]);
    expect(run(sec(3))).toEqual([true, false]);
    expect(run(null)).toEqual([false, false]);
    expect(readThroughSec(["x", "y"], { x: { headTime: `${iso(3)}T00:00:00Z` }, y: { headTime: `${iso(1)}T00:00:00Z` } })).toBe(sec(1));
    expect(readThroughSec(["x", "y"], { x: { headTime: `${iso(3)}T00:00:00Z` } })).toBeNull();
  });
});
