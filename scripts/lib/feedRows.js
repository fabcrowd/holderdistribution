/**
 * The history row to compare with the snapshot: the row dated the snapshot's day when
 * there is one. When the newest row is LATER than the snapshot (a gap fill or as-of
 * rebuild wrote a settled day the stale snapshot has not reached yet; the watchdog hit
 * this on 2026-11-24 and 2026-12-01 and refused a valid self-heal), there is no row to
 * compare and null is returned with a note. Otherwise the newest row, as before, so a
 * missing append for the snapshot's day still fails.
 */
export const rowForSnapshot = (doc, snapshotDate) => {
  const list = doc?.entries;
  const last = Array.isArray(list) && list.length > 0 ? list[list.length - 1] : null;
  if (!last || !snapshotDate) return { row: last, note: null };
  const same = list.findLast((e) => e?.date === snapshotDate);
  if (same) return { row: same, note: null };
  if (typeof last.date === "string" && last.date > snapshotDate) {
    return { row: null, note: `newest row ${last.date} is later than the snapshot (${snapshotDate}) and no row is dated the snapshot's day` };
  }
  return { row: last, note: null };
};
