import { useQuery } from "@tanstack/react-query";
import { dataUrl } from "@/lib/dataUrl";
import { useProject } from "@/hooks/useProject";
import { FeedError, fetchFeed } from "@/lib/fetchJson";

/** USD close of one finished UTC day. */
export type PriceHistoryEntry = { date: string; usd: number };

export type PriceHistory = {
  schema?: string;
  generatedAt?: string;
  source?: string;
  coingeckoId?: string;
  currency?: string;
  /** Ascending by date. */
  entries: PriceHistoryEntry[];
};

const resolveUrl = (slug: string) => dataUrl(slug, "price-history.json");

/**
 * Daily prices (scripts/generate-price-history.js). The feed is optional, so a
 * missing file is an empty list, not an error.
 */
export const usePriceHistory = () => {
  const { slug } = useProject();
  return useQuery({
    queryKey: ["price-history", slug],
    queryFn: async (): Promise<PriceHistory> => {
      const res = await fetchFeed(resolveUrl(slug));
      if (res.status === 404) return { entries: [] };
      if (!res.ok) throw new FeedError(res.url || "feed", res.status);
      return (await res.json()) as PriceHistory;
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 24 * 60 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
};
