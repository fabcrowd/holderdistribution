/** What scripts/live/liveServer.js publishes at `<data host>/live/<slug>.json`. */
export type LiveSnapshot = {
  schema: "live/1";
  slug: string;
  price: { usd: number; asOf: string; source: string } | null;
  exchangeBalance: { total: number; asOf: string; wallets: number; byExchange: Record<string, number>; blocks: Record<string, number> } | null;
};

export type LiveNumbers = { price: { usd: number; at: string } | null; exchange: { total: number; at: string } | null };

/** A reading older than this is not shown as live: the host has stopped refreshing. */
export const LIVE_MAX_AGE_MS = 10 * 60_000;

/**
 * The live figures worth showing, or null when there is none. The exchange balance is every chain added up, so it is
 * left out while the page shows one chain.
 */
export const pickLive = (snapshot: LiveSnapshot | null | undefined, nowMs: number, allChains: boolean): LiveNumbers | null => {
  const fresh = (asOf: string | undefined) => !!asOf && nowMs - Date.parse(asOf) <= LIVE_MAX_AGE_MS;
  const price = snapshot?.price && snapshot.price.usd > 0 && fresh(snapshot.price.asOf) ? { usd: snapshot.price.usd, at: snapshot.price.asOf } : null;
  const ex = snapshot?.exchangeBalance;
  const exchange = allChains && ex && ex.total > 0 && fresh(ex.asOf) ? { total: ex.total, at: ex.asOf } : null;
  return price || exchange ? { price, exchange } : null;
};

const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
/** "11:22 AM" in the visitor's own time zone. */
export const liveClock = (iso: string): string => clock.format(new Date(iso));
