import { useQuery } from "@tanstack/react-query";
import { dataUrl } from "@/lib/dataUrl";
import { useProject } from "@/hooks/useProject";
import { FeedError, fetchFeed } from "@/lib/fetchJson";
import type { FeedAsOf } from "@/hooks/useFeedAsOf";
import { dayMsOf, type RangeId } from "@/lib/period";
import type { FeedWindow } from "@/hooks/useTierOutflows";

export type TransitionCell = { count: number; tel: number };
export type TransitionMatrix = Record<string, Record<string, TransitionCell>>;
export type TransitionRange = { from: string; to: string; matrix: TransitionMatrix };

export type HolderTransitions = {
  generatedAt?: string;
  latestDate?: string;
  asOf?: FeedAsOf;
  ranges: Record<string, TransitionRange>;
};

const resolveUrl = (slug: string) => dataUrl(slug, "holder-transitions.json");

// Must mirror outflowsKeyFor exactly (src/hooks/useTierOutflows.ts) —
// TierFlowDiagram hovers one tier using BOTH this window (for the tier-to-tier
// arcs) and outflowsKeyFor's window (for the sold/moved/split cause breakdown)
// at the same time.
const TRANSITIONS_KEYS: Record<RangeId, string> = { "1d": "1", "7d": "7", "30d": "30", "90d": "90", ytd: "ytd", "1y": "365" };

// Map the page range to the transitions key (matches the generator).
export const transitionsKeyFor = (rangeId: RangeId): string => TRANSITIONS_KEYS[rangeId];

/** The two snapshot days one range key compares. This feed has no completeness flag. */
export const transitionsWindow = (transitions: HolderTransitions | null | undefined, rangeId: RangeId): FeedWindow | null => {
  const range = transitions?.ranges?.[transitionsKeyFor(rangeId)];
  const fromMs = dayMsOf(range?.from ?? "");
  const toMs = dayMsOf(range?.to ?? "");
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return null;
  return { fromMs, toMs, complete: null, completeThroughMs: null };
};

export const useHolderTransitions = (rangeId?: RangeId) => {
  const { slug } = useProject();
  const query = useQuery({
    queryKey: ["holder-transitions", slug],
    queryFn: async (): Promise<HolderTransitions | null> => {
      const res = await fetchFeed(resolveUrl(slug));
      if (!res.ok) throw new FeedError(res.url || "feed", res.status);
      return (await res.json()) as HolderTransitions;
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 24 * 60 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
  return { ...query, window: rangeId ? transitionsWindow(query.data, rangeId) : null };
};
