import { historyStartsAfterRange } from "@/lib/historyStart";
import type { PagePeriod } from "@/lib/period";

const fmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });

/**
 * Note for ZoomFrame's header row when a project's history begins inside the
 * selected range, so a short line reads as "tracked since", not as missing data.
 */
export const HistoryStartNote = ({ firstTimestamp, period }: { firstTimestamp: number | undefined; period: PagePeriod }) => {
  const start = historyStartsAfterRange(firstTimestamp, period);
  if (start == null) return null;
  return (
    <p className="text-xs text-muted-foreground" data-testid="history-start-note">
      History tracked from {fmt.format(start)}
    </p>
  );
};
