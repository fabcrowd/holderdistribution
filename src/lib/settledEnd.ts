/**
 * Where a flow feed stops being settled, so no partial day is ever summed.
 *
 * `end` is EXCLUSIVE. Feed contract: `asOf.date = D` means D is the last
 * settled day (state is end-of-D), so end = D + 1 day 00:00 UTC. Without an
 * asOf, end = today 00:00 UTC: the in-progress UTC day is never part of a window.
 */
import { type ClassificationChangelog, type ClassificationEvent } from "./classificationChangelog";

export const DAY_MS = 86_400_000;

export const utcMidnightMs = (now: Date): number => Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());

/**
 * asOf.settled === false: asOf.date is the in-progress run day, so it is excluded (end = asOf.date 00:00Z).
 * asOf.settled === false with no date: the feed has no settled day; end = the day after
 * `fallbackLastRowMs` (the feed's last settled row, 00:00Z of its date), or today 00:00Z if none.
 */
export const settledEndMs = (
  feed: { asOf?: { date?: string | null; settled?: boolean } | null } | null | undefined,
  now: Date = new Date(),
  fallbackLastRowMs?: number | null,
): number => {
  const declared = feed?.asOf?.date ? Date.parse(feed.asOf.date) : NaN;
  if (!Number.isFinite(declared)) {
    const unsettled = feed?.asOf?.settled === false;
    if (unsettled && fallbackLastRowMs != null && Number.isFinite(fallbackLastRowMs)) {
      return Math.min(Math.floor(fallbackLastRowMs / DAY_MS) * DAY_MS + DAY_MS, utcMidnightMs(now));
    }
    return utcMidnightMs(now);
  }
  return feed?.asOf?.settled === false ? declared : declared + DAY_MS;
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * cexBalance reclassifications dated inside (fromMs, toMs] whose summary names
 * this exchange (whole word; the changelog has no structured exchange field):
 * its wallet set changed, so its balance change mixes real movement with a
 * bookkeeping move. Unlike getEventsAffecting, backfillStatus is ignored: a
 * backfilled history still moved wallets in or out of the set mid-window.
 */
export const walletSetChangesFor = (
  changelog: ClassificationChangelog | null | undefined,
  exchange: string,
  fromMs: number,
  toMs: number,
): ClassificationEvent[] => {
  if (!changelog?.events?.length || !exchange) return [];
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs >= toMs) return [];
  const re = new RegExp(`(^|[^A-Za-z0-9])${escapeRe(exchange)}([^A-Za-z0-9]|$)`, "i");
  return changelog.events.filter((e) => {
    if (!e.affects?.metrics?.includes("cexBalance")) return false;
    const ms = Date.parse(e.date);
    return Number.isFinite(ms) && ms > fromMs && ms <= toMs && re.test(e.summary);
  });
};
