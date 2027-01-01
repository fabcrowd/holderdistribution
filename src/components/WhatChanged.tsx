import { useId } from "react";
import { useHeadlineSummary } from "@/hooks/useHeadlineSummary";
import type { DisplaySelection } from "@/hooks/useHolderSnapshot";
import { TONE_CLASS } from "@/lib/metricPolarity";
import type { PagePeriod } from "@/lib/period";
import type { WhatChangedLine, WhatChangedSummary } from "@/lib/whatChanged";

/** The sentence, with the tone on its leading figure only. */
const LineText = ({ text, lead, figure, tone }: WhatChangedLine) => {
  const at = figure ? text.indexOf(figure, lead?.length ?? 0) : -1;
  if (!figure || at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <span data-testid="what-changed-figure" className={TONE_CLASS[tone]}>
        {figure}
      </span>
      {text.slice(at + figure.length)}
    </>
  );
};

type Props = { summary: WhatChangedSummary | null; className?: string };

/** The "what changed" panel under the header figures; nothing when there is nothing to say. */
export const WhatChanged = ({ summary, className }: Props) => {
  const headingId = useId();
  if (!summary) return null;
  return (
    <section
      aria-labelledby={headingId}
      data-testid="what-changed"
      className={`rounded-lg border border-border bg-card px-4 py-2.5${className ? ` ${className}` : ""}`}
    >
      <h2
        id={headingId}
        data-metric={summary.price ? "price" : undefined}
        data-value={summary.price ? String(summary.price.value) : undefined}
        data-tone={summary.price?.tone}
        data-from={summary.price?.from ?? undefined}
        data-to={summary.price?.to ?? undefined}
        className="text-[13px] font-semibold text-foreground"
      >
        {summary.headline}
      </h2>
      <ul className="mt-1.5 grid grid-cols-1 gap-x-6 gap-y-1 text-[13px] leading-snug lg:grid-cols-2">
        {summary.lines.map((l) => (
          <li
            key={l.id}
            data-testid="what-changed-line"
            data-metric={l.metric}
            data-value={l.value === null ? undefined : String(l.value)}
            data-tone={l.tone}
            data-from={l.from ?? undefined}
            data-to={l.to ?? undefined}
            className="min-w-0 text-foreground"
          >
            <LineText {...l} />
            {l.note && <span className="ml-1 text-xs text-muted-foreground">({l.note})</span>}
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-xs text-muted-foreground">{summary.footnote}</p>
    </section>
  );
};

type ForPeriodProps = { period: PagePeriod; selectedView: DisplaySelection; className?: string };

/** For the stacked layout, which has no shell holding the summary already. */
export const WhatChangedForPeriod = ({ period, selectedView, className }: ForPeriodProps) => {
  const { summary } = useHeadlineSummary(period, selectedView);
  return <WhatChanged summary={summary} className={className} />;
};
