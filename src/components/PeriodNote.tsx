import { SAME_EXCHANGES_MARK } from "@/lib/exchangeView";
import { formatDay, spanLabel, type DataSpan, type PagePeriod } from "@/lib/period";

/** `sameExchanges` is the full sentence for a change that leaves exchanges out. */
type NoteSpan = DataSpan & { sameExchanges?: string | null };

type PeriodNoteProps = { period: PagePeriod; span?: NoteSpan | null; className?: string };

/** Labels a figure that does not cover the picker's period, or not every exchange; renders nothing when it does. */
export const PeriodNote = ({ period, span, className }: PeriodNoteProps) => {
  if (!span) return null;
  const dated = span.sinceMs != null || span.throughMs != null;
  if (!dated && !span.sameExchanges) return null;
  const label = dated ? spanLabel(period, span) : "";
  const oneSided = span.sinceMs == null || span.throughMs == null;
  const what = span.reason === "remeasured" ? "What is measured changed" : "Wallets were reclassified";
  const days = !dated
    ? ""
    : span.reason && span.breakMs != null
      ? `${what} on ${formatDay(span.breakMs, period.lastDayMs)}, so this change is measured from that day (selected period: ${period.label}).`
      : `Covers ${oneSided ? "the days " : ""}${label}: this data does not span the whole selected period (${period.label}).`;
  return (
    <span
      data-testid="period-note"
      className={`text-xs text-muted-foreground whitespace-nowrap${className ? ` ${className}` : ""}`}
      title={[days, span.sameExchanges].filter(Boolean).join(" ")}
    >
      {[label, span.sameExchanges ? SAME_EXCHANGES_MARK : ""].filter(Boolean).join(" · ")}
    </span>
  );
};

/** A panel's one visible line saying what its change leaves out. */
export const SameExchangesNote = ({ note, className = "" }: { note?: string | null; className?: string }) =>
  note ? (
    <p className={`text-xs text-muted-foreground ${className}`} data-testid="same-exchanges-note">
      {note}
    </p>
  ) : null;
