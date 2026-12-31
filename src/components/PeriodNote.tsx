import { spanLabel, type DataSpan, type PagePeriod } from "@/lib/period";

type PeriodNoteProps = { period: PagePeriod; span?: DataSpan | null; className?: string };

/** Labels a figure whose data does not cover the picker's period; renders nothing when it does. */
export const PeriodNote = ({ period, span, className }: PeriodNoteProps) => {
  if (!span || (span.sinceMs == null && span.throughMs == null)) return null;
  const label = spanLabel(period, span);
  return (
    <span
      data-testid="period-note"
      className={`text-xs text-muted-foreground whitespace-nowrap${className ? ` ${className}` : ""}`}
      title={`This figure covers ${label} because its data does not span the whole selected period (${period.label}).`}
    >
      {label}
    </span>
  );
};
