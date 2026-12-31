import { useQuery } from "@tanstack/react-query";
import { dataUrl } from "@/lib/dataUrl";
import { useProject } from "@/hooks/useProject";
import { FeedError } from "@/lib/fetchJson";
import type { FeedAsOf } from "@/hooks/useFeedAsOf";
import type { RangeId } from "@/lib/period";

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

export const useHolderTransitions = () => {
  const { slug } = useProject();
  return useQuery({
    queryKey: ["holder-transitions", slug],
    queryFn: async (): Promise<HolderTransitions | null> => {
      const res = await fetch(resolveUrl(slug));
      if (!res.ok) throw new FeedError(res.url || "feed", res.status);
      return (await res.json()) as HolderTransitions;
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 24 * 60 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
};
