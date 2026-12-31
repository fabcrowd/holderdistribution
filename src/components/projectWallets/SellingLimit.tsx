import { useState } from "react";
import { Check, CircleAlert, CircleHelp, Download, TriangleAlert } from "lucide-react";
import { fmtTel } from "@/components/tierflow/format";
import { COMPACT_CLAIM, formatCompact } from "@/lib/format";
import type { LedgerReport } from "@/lib/projectWallets";
import { ALL, limitCsv, limitHeadline, limitMonths, limitReport, monthLabel, ruleText, soldBy, statusOf, summarizeLimit, usedOf, type LimitStatus } from "@/lib/sellingLimit";
import { LimitCalendar } from "./LimitCalendar";

/** Is anyone selling more than the daily limit? The answer, each organization, a calendar, and a report to send. */
const money = (v: number) => `$${formatCompact(v, COMPACT_CLAIM)}`;
const pct = (v: number) => `${Math.round(v * 100)}%`;

const STATUS: Record<LimitStatus, { label: string; bar: string; text: string; box: string; Icon: typeof Check }> = {
  over: { label: "Over the limit", bar: "bg-negative", text: "text-negative", box: "border-negative/40 bg-negative-tint", Icon: CircleAlert },
  near: { label: "Close to the limit", bar: "bg-warning", text: "text-warning", box: "border-warning/40 bg-warning-tint", Icon: TriangleAlert },
  within: { label: "Within the limit", bar: "bg-positive", text: "text-positive", box: "border-positive/40 bg-positive-tint", Icon: Check },
  unchecked: { label: "Not final yet", bar: "bg-muted-foreground", text: "text-muted-foreground", box: "border-border bg-muted/50", Icon: CircleHelp },
};

const download = (name: string, text: string) => {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
};

const BUTTON = "inline-flex h-9 items-center gap-1.5 rounded-md border border-border px-3 text-sm font-medium hover:bg-muted max-xl:h-11";

export const SellingLimit = ({ report }: { report: LedgerReport }) => {
  const log = report.limits!;
  const t = report.ticker;
  const orgs = report.entities!;
  // The organization that sells most comes first everywhere on this tab.
  const ordered = [...orgs].sort((a, b) => Number(b.id === report.market!.focusEntity) - Number(a.id === report.market!.focusEntity));
  const choices = [...ordered, { id: ALL, label: "Both together" }];
  const months = limitMonths(log.days);
  const [org, setOrg] = useState(ordered[0].id);
  const [month, setMonth] = useState(months[0]);
  const [copied, setCopied] = useState(false);
  const last = log.days.filter((d) => d.complete).at(-1);
  if (!last || !month) return null;
  const now = log.days.at(-1)!;
  const head = limitHeadline(last, ordered);
  const HeadIcon = STATUS[head.status].Icon;
  const text = limitReport(log, ordered, month, t);
  const owner = orgs.find((o) => o.id === log.rule.appliesTo);
  const totals = report.byWindow["30d"]?.entities;

  return (
    <div className="space-y-6" data-testid="pw-limit">
      <div className={`flex gap-3 rounded-lg border p-3 sm:p-4 ${STATUS[head.status].box}`}>
        <HeadIcon className={`mt-0.5 h-6 w-6 shrink-0 ${STATUS[head.status].text}`} aria-hidden="true" />
        <div><p className="text-lg font-bold leading-snug" data-testid="pw-limit-headline">{head.text}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">The limit is {fmtTel(now.limit)} {t} a day, about {money(now.limit * now.close)}.</p></div>
      </div>

      <ul className="grid gap-3 sm:grid-cols-2" data-testid="pw-limit-status">
        {ordered.map((o) => {
          const s = summarizeLimit(log.days, o.id);
          const st = STATUS[statusOf(now, o.id) === "unchecked" ? "within" : statusOf(now, o.id)];
          const shown = now.complete ? last : now;
          // Only the organization whose wallets are all tracked: the Association also keeps TEL in a shared network safe.
          const held = o.id === report.market!.focusEntity ? report.holdings?.entities.find((e) => e.id === o.id)?.total : undefined;
          const total = totals?.find((e) => e.id === o.id)?.sold;
          return (
            <li key={o.id} className="rounded-lg border border-border/60 p-3 sm:p-4">
              <p className="text-sm font-semibold">{o.label}</p>
              <p className="mt-1 flex items-baseline gap-2"><span className={`text-3xl font-bold leading-none tabular-nums ${s.over.length ? "text-negative" : "text-positive"}`}>{s.over.length}</span><span className="text-sm">{s.over.length === 1 ? "day" : "days"} over the limit, out of {s.days}</span></p>
              <p className="mt-3 flex justify-between text-xs text-muted-foreground"><span>{now.complete ? "Latest day" : "Today so far"}: {fmtTel(soldBy(shown, o.id))} {t}</span><span>{pct(usedOf(shown, o.id))} of the limit</span></p>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true"><div className={`h-full rounded-full ${st.bar}`} style={{ width: `${Math.min(100, usedOf(shown, o.id) * 100)}%` }} /></div>
              {total && <p className="mt-3 text-xs text-muted-foreground">Sold in the last 30 days: <span className="font-semibold text-foreground">{fmtTel(total.total)} {t}</span>{total.usd ? ` (${money(total.usd)})` : ""}</p>}
              {!!held && <p className="mt-1 text-xs text-muted-foreground" data-testid="pw-held">Still holds: <span className="font-semibold text-foreground">{fmtTel(held)} {t}</span> ({money(held * now.close)}), {Math.ceil(held / now.limit).toLocaleString("en-US")} days of selling at the limit. Not all of it may be for sale.</p>}
            </li>
          );
        })}
      </ul>

      <section aria-labelledby="pw-cal-h">
        <h4 id="pw-cal-h" className="text-base font-semibold">Which days went over?</h4>
        <div className="my-2 flex flex-wrap items-center gap-1" role="radiogroup" aria-label="Organization">
          {choices.map((o) => <button key={o.id} type="button" role="radio" aria-checked={o.id === org} onClick={() => setOrg(o.id)} className={`h-8 rounded px-2.5 text-xs font-semibold max-xl:h-10 ${o.id === org ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"}`}>{o.label}</button>)}
        </div>
        <LimitCalendar key={org} days={log.days} org={org} orgLabel={org === ALL ? "Both together" : choices.find((o) => o.id === org)!.label} ticker={t} money={money} />
      </section>

      <section aria-labelledby="pw-report-h" className="space-y-2">
        <h4 id="pw-report-h" className="text-base font-semibold">Report to send</h4>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Report month" value={month} onChange={(e) => { setMonth(e.target.value); setCopied(false); }} className="h-9 rounded-md border border-border bg-background px-2 text-sm max-xl:h-11">{months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}</select>
          <button type="button" className={BUTTON} onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => undefined)}><span role="status">{copied ? "Copied" : "Copy report"}</span></button>
          <button type="button" className={BUTTON} onClick={() => download(`${report.slug}-selling-limit.csv`, limitCsv(log, ordered))}><Download className="h-4 w-4" aria-hidden="true" />All days (CSV)</button>
        </div>
        <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">Preview the report</summary><pre className="mt-2 whitespace-pre-wrap rounded-md bg-muted/50 p-3 font-sans text-xs" data-testid="pw-limit-report">{text}</pre></details>
      </section>

      <details className="text-sm" data-testid="pw-limit-how">
        <summary className="cursor-pointer font-semibold">How the limit is worked out</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>Average the {t} traded per day over the last {log.rule.days} days: {fmtTel(now.reference)} {t}.</li>
          <li>Take {pct(log.rule.share)} of that: {fmtTel(log.rule.share * now.reference)} {t}.</li>
          <li>Never go above {fmtTel(log.rule.maxToken)} {t}. The lower number is the limit: {fmtTel(now.limit)} {t}.</li>
        </ol>
        <p className="mt-2 text-xs text-muted-foreground">{ruleText(log.rule, t)}{log.rule.url && <> <a className="underline" href={log.rule.url} target="_blank" rel="noreferrer">Read the proposal</a>.</>}{owner && ` It was written for ${owner.label}; others are measured against it for comparison and are not bound by it.`} Each day&apos;s limit is saved when the day ends and never changed. Days are UTC.</p>
      </details>
    </div>
  );
};
