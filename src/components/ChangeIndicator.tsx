import { cn } from "@/lib/utils";
import { isZeroText } from "@/lib/format";
import { InfoTooltip } from "@/components/InfoTooltip";
import { InfoTip } from "@/components/InfoTip";
import type { ClassificationEvent } from "@/lib/classificationChangelog";
import { TONE_CLASS, toneFor, type MetricId, type Tone } from "@/lib/metricPolarity";
import { dayMsOf, formatDay, type DaySpan } from "@/lib/period";

const integerFormatter = new Intl.NumberFormat();

export type ChangeIndicatorProps = {
  current: number;
  previous?: number | null;
  className?: string;
  size?: "sm" | "md";
  mode?: "absolute" | "percentage";
  precision?: number;
  formatter?: (value: number) => string;
  /** Force the neutral gray palette regardless of sign — use for metrics
   *  where up/down isn't inherently good/bad (e.g. a change in SHARE of a
   *  pool, where a smaller share can coexist with a larger absolute holding
   *  and coloring it red/green would misleadingly read as a loss/gain). */
  tone?: "auto" | "neutral";
  /** Classification-changelog events (see `useClassificationChangelog`,
   *  `getEventsAffecting`) whose reclassification happened between the
   *  compared dates and affects this metric. When non-empty, the raw diff
   *  is NOT computed or shown — a number that conflates real movement with
   *  a bookkeeping relabel is worse than no number, since a caveat next to
   *  a still-visible figure gets skimmed past. Renders a neutral
   *  "methodology changed" badge with a tooltip explaining what happened
   *  instead. */
  changelogEvents?: ClassificationEvent[];
  /** "pill" (default) is the bordered chip used in cards. "plain" is the
   *  dense header form: a coloured signed number, and a "†" marker (with the
   *  same explainer) in place of the "Relabeled" chip. */
  variant?: "pill" | "plain";
  /** Colors the change by the metric's polarity (lib/metricPolarity) and puts
   *  data-metric / data-value / data-tone on the root element. */
  metric?: MetricId;
  /** Baseline and end day of the change, as data-from / data-to. */
  span?: DaySpan | null;
  /** Names the row of a change that is one row's and not a total, as data-row. */
  row?: string;
};

const PILL_TONE: Record<Tone, string> = {
  positive: `border-positive/40 ${TONE_CLASS.positive} bg-positive-tint`,
  negative: `border-negative/40 ${TONE_CLASS.negative} bg-negative-tint`,
  neutral: `border-border/60 ${TONE_CLASS.neutral} bg-muted/10`,
};

// "other" events aren't reclassifications (e.g. the v3 StakingModule's
// unrecorded history, lib/staking.ts), so they get neutral wording.
const isMeasurementOnly = (events: ClassificationEvent[]) => events.every((e) => e.type === "other");
const relabelText = (events: ClassificationEvent[]) =>
  `${
    isMeasurementOnly(events)
      ? "What this figure measures changed since this comparison's start date"
      : "Some wallets were reclassified since this comparison's start date (e.g. later identified as an exchange)"
  }, so the change can't be shown as a plain gain or loss:\n\n${events
    .map((e) => `${e.date}: ${e.summary}`)
    .join("\n\n")}`;

/** The visible words beside the "†", dated by the latest event. */
const relabelWords = (events: ClassificationEvent[]) => {
  const latest = events.map((e) => e.date).sort()[events.length - 1];
  const day = formatDay(dayMsOf(latest), Date.now());
  return `not comparable, ${isMeasurementOnly(events) ? "measurement changed" : "reclassified"} ${day}`;
};

export const ChangeIndicator = ({
  current,
  previous,
  className,
  size = "sm",
  mode = "absolute",
  precision,
  formatter,
  tone = "auto",
  changelogEvents,
  variant = "pill",
  metric,
  span,
  row,
}: ChangeIndicatorProps) => {
  if (previous === null || previous === undefined) {
    return null;
  }

  if (variant === "plain" && changelogEvents && changelogEvents.length > 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-xs text-muted-foreground" title={relabelText(changelogEvents)}>
        <InfoTip
          content={relabelText(changelogEvents)}
          label={
            isMeasurementOnly(changelogEvents)
              ? "Change not shown: no comparable baseline. Details"
              : "Change not shown: some wallets were reclassified. Details"
          }
          className={cn("-my-1 -ml-1 text-sm font-semibold text-muted-foreground", className)}
        >
          <span aria-hidden="true">†</span>
        </InfoTip>
        <span>{relabelWords(changelogEvents)}</span>
      </span>
    );
  }

  if (changelogEvents && changelogEvents.length > 0) {
    const baseClasses = size === "md" ? "px-2.5 py-0.5 text-sm" : "px-2 py-0.5 text-xs";
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1 font-semibold rounded-full border bg-background/50",
          "border-border/60 text-muted-foreground bg-muted/10",
          baseClasses,
          className,
        )}
      >
        {isMeasurementOnly(changelogEvents) ? "Not comparable" : "Relabeled"}
        <InfoTooltip text={relabelText(changelogEvents)} />
      </span>
    );
  }

  if (mode === "percentage" && previous === 0) {
    return null;
  }

  const diff =
    mode === "percentage"
      ? ((current - previous) / previous) * 100
      : current - previous;
  const baseClasses = size === "md" ? "px-2.5 py-0.5 text-sm" : "px-2 py-0.5 text-xs";

  let palette = "border-border/60 text-muted-foreground bg-muted/10";
  if (tone !== "neutral") {
    if (diff > 0) {
      palette = "border-positive/40 text-positive bg-positive-tint";
    } else if (diff < 0) {
      palette = "border-negative/40 text-negative bg-negative-tint";
    }
  }

  const resolvedFormatter = formatter
    ? formatter
    : mode === "percentage"
      ? (value: number) => `${value.toFixed(precision ?? 1)}%`
      : (value: number) => integerFormatter.format(Math.round(value));

  const magnitude = resolvedFormatter(Math.abs(diff));
  // Rounds to zero → "0" (never "−0"), and no up/down colouring.
  const formattedValue = diff === 0 || isZeroText(magnitude)
    ? diff === 0 ? "0" : magnitude
    : `${diff > 0 ? "+" : "-"}${magnitude}`;
  const flat = diff === 0 || isZeroText(magnitude);
  if (flat) palette = "border-border/60 text-muted-foreground bg-muted/10";

  // A change that reads as zero is neutral, whatever its raw sign.
  const metricTone = metric ? toneFor(metric, flat ? 0 : current - previous) : null;
  if (metricTone) palette = PILL_TONE[metricTone];
  const data = metricTone
    ? {
        "data-metric": metric,
        "data-value": String(current - previous),
        "data-tone": metricTone,
        "data-from": span?.from,
        "data-to": span?.to,
        "data-row": row,
      }
    : {};

  if (variant === "plain") {
    const plainTone = metricTone
      ? TONE_CLASS[metricTone]
      : tone === "neutral" || flat ? "text-muted-foreground" : diff > 0 ? "text-positive" : "text-negative";
    return (
      <span {...data} className={cn("text-xs font-semibold tabular-nums", plainTone, className)}>
        {formattedValue.replace(/^-/, "−")}
      </span>
    );
  }

  return (
    <span {...data} className={cn(
      "inline-flex items-center font-semibold rounded-full border bg-background/50",
      baseClasses,
      palette,
      className,
    )}
    >
      {formattedValue}
    </span>
  );
};
