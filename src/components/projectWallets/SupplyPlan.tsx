import { fmtTel } from "@/components/tierflow/format";
import { COMPACT_CLAIM, formatCompact } from "@/lib/format";
import type { LedgerReport } from "@/lib/projectWallets";

/**
 * The private count of the supply: what exists on top of the original supply, what the plan still adds, and the two
 * assumptions the plan rests on (how much old token is never upgraded, and the price), each next to today's number.
 * Data: supplyPlan() in scripts/lib/ledger/pressure.js. Gated with the ledger.
 */
const money = (v: number) => `$${formatCompact(v, COMPACT_CLAIM)}`;
const THEME = "[--sp-original:#6b7280] [--sp-issued:#C2570C] [--sp-planned:#f2a600] dark:[--sp-original:#9ca3af] dark:[--sp-issued:#E0701F] dark:[--sp-planned:#d28e05]";
const monthYear = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}-01T00:00:00Z`));

export const SupplyPlan = ({ report }: { report: LedgerReport }) => {
  const n = report.network!;
  const plan = n.plan!;
  const t = report.ticker;
  const parts = [
    { key: "original", label: `Original ${t}`, amount: plan.original, color: "var(--sp-original)" },
    { key: "issued", label: `Issued on ${n.label}`, amount: plan.issued, color: "var(--sp-issued)" },
    { key: "planned", label: "Planned, not issued yet", amount: plan.planned, color: "var(--sp-planned)" },
  ].filter((x) => x.amount > 0);
  const up = plan.upgrade;
  const daysLeft = up?.perDay && up.perDay > 0 ? up.room / up.perDay : null;

  return (
    <div className={`space-y-6 ${THEME}`} data-testid="pw-supply-plan">
      <div className="rounded-lg border border-border/60 bg-muted/40 p-3 sm:p-4">
        <p className="text-lg font-bold leading-snug" data-testid="pw-supply-total">{fmtTel(plan.total)} {t} exists today: the original {fmtTel(plan.original)} plus {fmtTel(plan.issued)} issued on {n.label}.</p>
        {plan.planned > 0 && <p className="mt-0.5 text-sm text-muted-foreground">{fmtTel(plan.planned)} more is planned, which would make {fmtTel(plan.totalAfter)}. Source: {plan.url ? <a className="underline" href={plan.url} target="_blank" rel="noreferrer">{plan.title}</a> : plan.title}.</p>}
      </div>

      <section aria-labelledby="pw-sp-parts">
        <h4 id="pw-sp-parts" className="sr-only">Supply by part</h4>
        <div className="flex h-5 gap-0.5 overflow-hidden rounded" role="img" aria-label={parts.map((x) => `${x.label} ${fmtTel(x.amount)}`).join(", ")}>
          {parts.map((x) => <span key={x.key} style={{ width: `${(100 * x.amount) / plan.totalAfter}%`, background: x.color }} />)}
        </div>
        <ul className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
          {parts.map((x) => <li key={x.key} className="flex items-center justify-between gap-2"><span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: x.color }} aria-hidden="true" />{x.label}</span><strong className="tabular-nums">{fmtTel(x.amount)}</strong></li>)}
        </ul>
      </section>

      {up && (
        <section aria-labelledby="pw-sp-up" data-testid="pw-supply-upgrade">
          <h4 id="pw-sp-up" className="text-base font-semibold">Does the count come back to {fmtTel(plan.original)}?</h4>
          <p className="mt-1 text-sm">
            Only if {fmtTel(plan.original - up.limit)} of old {t} is never upgraded. {fmtTel(up.done)} has been upgraded so far, and the plan holds up to {fmtTel(up.limit)}: {up.room >= 0 ? `${fmtTel(up.room)} of room is left` : `${fmtTel(-up.room)} over`}.
            {up.perDay === null ? " The daily pace shows after a week of readings." : daysLeft ? ` At the last week's pace (${fmtTel(up.perDay)} a day) the room lasts ${Math.round(daysLeft).toLocaleString("en-US")} days.` : " Nothing was upgraded in the last week."}
            {up.settles && ` Final count: ${monthYear(up.settles)}.`}
          </p>
          <div className="relative mt-2 h-3 max-w-2xl rounded-full bg-muted" role="img" aria-label={`${fmtTel(up.done)} upgraded of ${fmtTel(plan.original)}, limit ${fmtTel(up.limit)}`}>
            <span className="block h-full rounded-full bg-primary" style={{ width: `${(100 * up.done) / plan.original}%` }} />
            <span className="absolute -top-1 h-5 w-0.5 bg-foreground" style={{ left: `${(100 * up.limit) / plan.original}%` }} />
          </div>
          <p className="mt-1 flex max-w-2xl justify-between text-xs text-muted-foreground"><span>Upgraded {fmtTel(up.done)}</span><span>Line: {fmtTel(up.limit)} limit</span><span>Not upgraded {fmtTel(up.left)}</span></p>
        </section>
      )}

      {plan.price && (
        <section aria-labelledby="pw-sp-price" data-testid="pw-supply-price">
          <h4 id="pw-sp-price" className="text-base font-semibold">Is the plan&apos;s price holding?</h4>
          <p className="mt-1 text-sm">
            The plan assumed ${plan.price.plan} per {t}. Today it is ${plan.price.now.toPrecision(3)}, {Math.abs(plan.price.change * 100).toFixed(0)}% {plan.price.change < 0 ? "lower" : "higher"}.
            {plan.budget?.tokenNow && ` The ${money(plan.budget.usd)} budgeted for ${plan.budget.label} was planned as ${fmtTel(plan.budget.token)} ${t}; at today's price it costs ${fmtTel(plan.budget.tokenNow)}.`}
          </p>
          {plan.schedule.length > 0 && (
            <table className="mt-2 w-full max-w-md text-sm">
              <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1">Year</th><th className="text-right">Planned release</th><th className="text-right">At today&apos;s price</th></tr></thead>
              <tbody>{plan.schedule.map((s) => <tr key={s.year} className="border-t border-border/40"><td className="py-1.5">{s.year}</td><td className="text-right tabular-nums">{fmtTel(s.amount)}</td><td className="text-right tabular-nums">{money(s.amount * plan.price!.now)}</td></tr>)}</tbody>
            </table>
          )}
        </section>
      )}
    </div>
  );
};
