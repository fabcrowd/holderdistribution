/**
 * Fetch a JSON feed and THROW on a non-2xx response, so React Query marks the
 * query as errored (panel shows "Couldn't load" + Retry) instead of caching an
 * empty result that renders as real-looking zeros.
 */
import { siteDataUrl } from "@/lib/dataUrl";

export class FeedError extends Error {
  constructor(
    readonly url: string,
    readonly status: number,
  ) {
    super(`Couldn't load ${url.split("/").pop() ?? url} (HTTP ${status})`);
    this.name = "FeedError";
  }
}

/** How long a data host gets to answer, and how long it is left alone after it failed. */
export const HOST_TIMEOUT_MS = 8_000;
export const HOST_REST_MS = 60_000;
let hostRestsUntil = 0;
/** For tests: forget that the data host failed. */
export const forgetHostFailure = (): void => {
  hostRestsUntil = 0;
};

/**
 * `fetch` for a feed. A feed asked of the separate data host (dataUrl.ts) is asked of the site itself when that host
 * fails in any way (unreachable, slow, not a 2xx): the host is an extra, and the page must load without it. After a
 * failure the host is left alone for a minute, so a stopped host costs one wait and not one per feed.
 */
export const fetchFeed = async (url: string, init?: RequestInit, fetchImpl: typeof fetch = fetch, fallback: string | null = siteDataUrl(url), now: () => number = Date.now): Promise<Response> => {
  if (!fallback) return fetchImpl(url, init);
  if (now() >= hostRestsUntil) {
    try {
      const res = await fetchImpl(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(HOST_TIMEOUT_MS) });
      if (res.ok) return res;
    } catch {
      // Fall through to the site's own copy.
    }
    hostRestsUntil = now() + HOST_REST_MS;
  }
  return fetchImpl(fallback, init);
};

export const fetchJson = async <T>(url: string, init?: RequestInit, fetchImpl: typeof fetch = fetch, fallback: string | null = siteDataUrl(url)): Promise<T> => {
  const res = await fetchFeed(url, init, fetchImpl, fallback);
  if (!res.ok) throw new FeedError(url, res.status);
  return (await res.json()) as T;
};
