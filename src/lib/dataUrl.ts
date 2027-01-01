/**
 * Where the browser loads a project's feeds from (multi-token layout,
 * docs/MULTI-TOKEN.md): `<base>live-data/<slug>/<file>` in production,
 * `<base>data/<slug>/<file>` in dev or with live data off.
 *
 * Production reads `/live-data/<slug>/<file>` (netlify/functions/live-data.mjs),
 * which serves the latest copy committed by the daily data workflow without a
 * Netlify rebuild, and 302s to the deployed static `/data/<slug>/<file>`
 * whenever it cannot. Dev (`vite`) has no functions, so it reads `/data/<slug>/`
 * directly (vite.config.ts maps legacy-root projects like TEL onto
 * public/data/). Set VITE_LIVE_DATA=off at build time to force the static path.
 *
 * With VITE_DATA_ORIGIN set (an https origin running scripts/live/liveServer.js, docs/LIVE-HOST.md), production reads
 * `<origin>/data/<slug>/<file>` first, and fetchJson falls back to the site's own path when that host does not answer.
 */
import { DEFAULT_PROJECT_SLUG } from "@/lib/projects";

export const LIVE_DATA_SEGMENT = "live-data";
export const STATIC_DATA_SEGMENT = "data";

export const liveDataEnabled = (): boolean =>
  !import.meta.env.DEV && !/^(off|false|0|no)$/i.test(import.meta.env.VITE_LIVE_DATA ?? "");

/** The separate data host's origin without a trailing slash, or null: unset, not https, or a dev build. */
export const dataOrigin = (value: string | undefined = import.meta.env.VITE_DATA_ORIGIN, dev: boolean = import.meta.env.DEV): string | null => {
  const origin = (value ?? "").trim().replace(/\/+$/, "");
  return !dev && /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin) ? origin : null;
};

type UrlOpts = { base?: string; live?: boolean; origin?: string | null };

const normalizeBase = (base: string): string => {
  const lead = base.startsWith("/") || /^[a-z]+:\/\//i.test(base) ? base : `/${base}`;
  return lead.endsWith("/") ? lead : `${lead}/`;
};

/** URL of `file` for project `slug`. */
export const dataUrl = (
  slug: string,
  file: string,
  { base = import.meta.env.BASE_URL ?? "/", live = liveDataEnabled(), origin = dataOrigin() }: UrlOpts = {},
): string =>
  origin && live
    ? `${origin}/${STATIC_DATA_SEGMENT}/${encodeURIComponent(slug)}/${file}`
    : `${normalizeBase(base)}${live ? LIVE_DATA_SEGMENT : STATIC_DATA_SEGMENT}/${encodeURIComponent(slug)}/${file}`;

/** The site's own address of a feed that was asked of the data host, or null for any other URL. */
export const siteDataUrl = (url: string, { base = import.meta.env.BASE_URL ?? "/", origin = dataOrigin() }: UrlOpts = {}): string | null => {
  const prefix = `${origin}/${STATIC_DATA_SEGMENT}/`;
  return origin && url.startsWith(prefix) ? `${normalizeBase(base)}${LIVE_DATA_SEGMENT}/${url.slice(prefix.length)}` : null;
};

/** Where the numbers read in the last minute are, or null without a data host. */
export const liveUrl = (slug: string, origin: string | null = dataOrigin()): string | null => (origin ? `${origin}/live/${encodeURIComponent(slug)}.json` : null);

/**
 * Pre-multi-token helper: the default project's feed. Prefer
 * `dataUrl(slug, file)` with the slug from useProject().
 */
export const resolveDataUrl = (file: string, opts: UrlOpts = {}): string => dataUrl(DEFAULT_PROJECT_SLUG, file, opts);
