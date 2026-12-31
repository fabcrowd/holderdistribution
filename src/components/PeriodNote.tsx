import { formatDay, spanLabel, type DataSpan, type PagePeriod } from "@/lib/period";

type PeriodNoteProps = { period: PagePeriod; span?: DataSpan | null; className?: string };

/** Labels a figure whose data does not cover the picker's period; renders nothing when it does. */
export const PeriodNote = ({ period, span, className }: PeriodNoteProps) => {
  if (!span || (span.sinceMs == null && span.throughMs == null)) return null;
  const label = spanLabel(period, span);
  const oneSided = span.sinceMs == null || span.throughMs == null;
  const what = span.reason === "remeasured" ? "What is measured changed" : "Wallets were reclassified";
  const title =
    span.reason && span.breakMs != null
      ? `${what} on ${formatDay(span.breakMs, period.lastDayMs)}, so this change is measured from that day (selected period: ${period.label}).`
      : `Covers ${oneSided ? "the days " : ""}${label}: this data does not span the whole selected period (${period.label}).`;
  return (
    <span
      data-testid="period-note"
      className={`text-xs text-muted-foreground whitespace-nowrap${className ? ` ${className}` : ""}`}
      title={title}
    >
      {label}
    </span>
  );
};
