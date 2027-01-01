import { useQuery } from "@tanstack/react-query";
import { useProject } from "@/hooks/useProject";
import type { DisplaySelection } from "@/hooks/useHolderSnapshot";
import { liveUrl } from "@/lib/dataUrl";
import { fetchJson } from "@/lib/fetchJson";
import { pickLive, type LiveNumbers, type LiveSnapshot } from "@/lib/liveNumbers";

/**
 * Figures read in the last minute by the data host (docs/LIVE-HOST.md), refreshed while the page is open.
 * Null without a data host, while it does not answer, or when its reading is old: the page then shows only the
 * nightly figures, as before.
 */
export const useLiveNumbers = (selectedView: DisplaySelection): LiveNumbers | null => {
  const { slug } = useProject();
  const url = liveUrl(slug);
  const { data, dataUpdatedAt } = useQuery({
    queryKey: ["live-numbers", slug],
    queryFn: () => fetchJson<LiveSnapshot>(url!),
    enabled: !!url,
    refetchInterval: 60_000,
    staleTime: 30_000,
    retry: false,
  });
  // Judged at the time of the last answer, so a tab left open does not keep calling an old reading live.
  return pickLive(data, dataUpdatedAt || Date.now(), selectedView === "combined");
};
