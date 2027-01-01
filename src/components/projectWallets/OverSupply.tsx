import { fmtTel } from "@/components/tierflow/format";
import { COMPACT_CLAIM, formatCompact } from "@/lib/format";
import { overSupplyModel } from "@/lib/overSupply";
import type { LedgerReport } from "@/lib/projectWallets";
import { AddressLink } from "./AddressLink";

/**
 * For whoever advises on spending the token: how much is above the fixed supply, what that means for the market, who
 * has it, and what would add to it. Data: overSupply() in scripts/lib/ledger/network.js. Gated with the ledger.
 */
const money = (v: number) => `$${formatCompact(v, COMPACT_CLAIM)}`;
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

const Figure = ({ label, value, note }: { label: string; value: string; note: string }) => (
  <div className="rounded-lg border border-border/60 p-3">
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className="text-xl font-bold tabular-nums">{value}</p>
    <p className="text-xs text-muted-foreground">{note}</p>
  </div>
);

export const OverSupply = ({ report }: { report: LedgerReport }) => {
  const m = overSupplyModel(report);
  const { over } = m;
  const n = report.network!;
  const t = report.ticker;
  const cap = fmtTel(over.supply).replace(/\.0+(?=\D*$)/, "");
  const top = Math.max(...over.rows.map((r) => r.amount), 1);
  const extra = [
    { key: "sold", label: "Sold directly after bridging", amount: over.sold },
    { key: "small", label: "Small test transfers", amount: over.small },
    { key: "others", label: over.others < 0 ? `Everyone else: more went back to ${n.label} than left` : "Everyone else who bridged out, net", amount: over.others },
  ].filter((x) => x.amount !== 0);

  return (
    <div className="space-y-6" data-testid="pw-over">
      <div className="rounded-lg border border-border/60 bg-muted/40 p-3 sm:p-4">
        <p className="text-lg font-bold leading-snug" data-testid="pw-over-headline">{fmtTel(over.amount)} {t} of the new supply is out on other networks.</p>
        <p className="mt-0.5 text-sm text-muted-foreground">All of it was bridged out of {n.label}. {m.week === 0 ? "No change" : `${m.week > 0 ? "Up" : "Down"} ${fmtTel(Math.abs(m.week))}`} in the last 7 days.</p>
      </div>

      <section aria-labelledby="pw-over-size">
        <h4 id="pw-over-size" className="mb-2 text-base font-semibold">How big is the part on other networks?</h4>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Figure label="Compared with supply" value={pct(m.share)} note={`Of ${cap} ${t}`} />
          {m.usd !== null && <Figure label="Worth" value={money(m.usd)} note="At the latest price" />}
          {m.volumeDays !== null && <Figure label="Trading days" value={m.volumeDays.toFixed(1)} note={`Of all ${t} traded, 30-day average`} />}
          {m.limitDays !== null && <Figure label="Days to sell at the limit" value={m.limitDays.toLocaleString("en-US")} note={`At ${fmtTel(m.limit!)} ${t} a day`} />}
        </div>
      </section>

      <section aria-labelledby="pw-over-who">
        <h4 id="pw-over-who" className="text-base font-semibold">Who got it?</h4>
        <p className="mb-2 mt-1 text-sm">
          {fmtTel(m.withSource)} has not moved since it was bridged. {fmtTel(m.passedOn)} was passed on to other wallets, which have sold {fmtTel(m.soldByRecipients)} since.
        </p>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1 pr-2">Wallet</th><th className="pr-2 text-right">Of the extra {t}</th><th className="pr-2 text-right max-sm:hidden">Sold since</th><th className="text-right max-sm:hidden">Holds now</th></tr></thead>
          <tbody>
            {over.rows.map((r) => (
              <tr key={r.kind + r.address} className="border-t border-border/40 align-top" data-testid="pw-over-row">
                <td className="py-2 pr-2">
                  <AddressLink chain="ethereum" address={r.address} label={r.label} />
                  <span className="block text-xs text-muted-foreground">{r.kind === "source" ? "Bridged it out, still has it" : `Received from ${r.date}`}</span>
                  <span className="mt-1 block h-1.5 max-w-xs rounded-full bg-muted" aria-hidden="true"><span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(1, (100 * r.amount) / top)}%` }} /></span>
                  {r.kind === "recipient" && <span className="mt-1 block text-xs tabular-nums text-muted-foreground sm:hidden">Sold {r.sold === null ? "not known" : fmtTel(r.sold)}, holds {r.holds === null ? "not known" : fmtTel(r.holds)}</span>}
                </td>
                <td className="py-2 pr-2 text-right font-semibold tabular-nums">{fmtTel(r.amount)}<span className="block text-xs font-normal text-muted-foreground">{pct(r.amount / over.amount)}</span></td>
                <td className="py-2 pr-2 text-right tabular-nums max-sm:hidden">{r.kind === "source" ? "" : r.sold === null ? "Not known" : fmtTel(r.sold)}</td>
                <td className="py-2 text-right tabular-nums max-sm:hidden">{r.holds === null ? "Not known" : fmtTel(r.holds)}</td>
              </tr>
            ))}
            {extra.map((x) => <tr key={x.key} className="border-t border-border/40"><td className="py-2 pr-2 text-muted-foreground">{x.label}</td><td className="py-2 pr-2 text-right tabular-nums">{fmtTel(x.amount)}</td><td className="max-sm:hidden" /><td className="max-sm:hidden" /></tr>)}
            <tr className="border-t border-border font-semibold"><td className="py-2 pr-2">Total above {cap}</td><td className="py-2 pr-2 text-right tabular-nums" data-testid="pw-over-total">{fmtTel(over.amount)}</td><td className="max-sm:hidden" /><td className="max-sm:hidden" /></tr>
          </tbody>
        </table>
        <p className="mt-1 text-xs text-muted-foreground">&quot;Holds now&quot; includes {t} the wallet had before, so it can be larger than what it received.</p>
      </section>

      <section aria-labelledby="pw-over-next">
        <h4 id="pw-over-next" className="text-base font-semibold">What could still be added?</h4>
        <p className="mt-1 text-sm">Another {fmtTel(m.waiting.total)} {t} is released on {n.label}. If all of it were bridged out, {fmtTel(m.ifAllLeaves)} would be above {cap}.</p>
        <ul className="mt-2 text-sm">
          {m.waiting.named.map((w) => <li key={w.label} className="flex justify-between gap-3 border-t border-border/40 py-1.5"><span>{w.label}</span><strong className="tabular-nums">{fmtTel(w.amount)}</strong></li>)}
          <li className="flex justify-between gap-3 border-t border-border/40 py-1.5"><span>All other wallets on {n.label}</span><strong className="tabular-nums">{fmtTel(m.waiting.rest)}</strong></li>
          <li className="flex justify-between gap-3 border-t border-border/40 py-1.5 text-muted-foreground"><span>Governance reserve, not released</span><span className="tabular-nums">{fmtTel(n.reserve)}</span></li>
        </ul>
      </section>

      {m.spender && (
        <section aria-labelledby="pw-over-spend" className="rounded-lg border border-border/60 p-3 sm:p-4">
          <h4 id="pw-over-spend" className="text-base font-semibold">When {m.spender} spends {t}</h4>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
            <li><strong>Paid on {n.label}:</strong> adds to the amount above {cap} once the receiver bridges it out.</li>
            <li><strong>Paid from its wallets on other networks:</strong> adds nothing, because that {t} is already inside the {cap}.{m.inside !== null && ` They hold ${fmtTel(m.inside)} ${t}.`}</li>
            <li><strong>Bridged back to {n.label}:</strong> lowers the amount again.</li>
          </ul>
        </section>
      )}
    </div>
  );
};
