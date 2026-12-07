import { describe, expect, it } from "vitest";
import { rowForSnapshot } from "./feedRows.js";

const doc = (...dates) => ({ entries: dates.map((date, i) => ({ date, v: i })) });

describe("rowForSnapshot", () => {
  it("takes the row dated the snapshot's day", () => {
    expect(rowForSnapshot(doc("2026-11-28", "2026-11-29", "2026-11-30"), "2026-11-29").row.date).toBe("2026-11-29");
  });

  it("returns no row, with a note, when the newest row is later than a stale snapshot (watchdog 2026-12-01)", () => {
    const r = rowForSnapshot(doc("2026-11-28", "2026-11-30"), "2026-11-29");
    expect(r.row).toBeNull();
    expect(r.note).toMatch(/later than the snapshot/);
  });

  it("falls back to the newest row when it is older, so a missing append still fails the comparison", () => {
    expect(rowForSnapshot(doc("2026-11-27", "2026-11-28"), "2026-11-29").row.date).toBe("2026-11-28");
  });

  it("without a snapshot date or rows behaves like the newest row", () => {
    expect(rowForSnapshot(doc("2026-11-28"), null).row.date).toBe("2026-11-28");
    expect(rowForSnapshot({ entries: [] }, "2026-11-29").row).toBeNull();
    expect(rowForSnapshot(null, "2026-11-29").row).toBeNull();
  });
});
