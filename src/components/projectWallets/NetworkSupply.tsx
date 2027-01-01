import { Bar, BarChart, CartesianGrid, LabelList, ReferenceLine, XAxis, YAxis } from "recharts";
import { Check, TriangleAlert } from "lucide-react";
import { ChartDataTable } from "@/components/chart/ChartDataTable";
import { fmtInt, fmtTel } from "@/components/tierflow/format";
import { ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { clipOutliers } from "@/lib/networkSupply";
import type { LedgerReport } from "@/lib/projectWallets";
import { CHART_TICK } from "@/lib/terminalLayout";
import { AddressLink } from "./AddressLink";

/**
 * Checks and balances for the token's own network: what governance released, what crossed the bridge each way, and
 * whether independent records agree. Data: scripts/lib/ledger/network.js. Gated with the rest of the ledger.
 */
type Network = NonNullable<LedgerReport["network"]>;
const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const shortDate = (iso: string) => day.format(new Date(`${iso}T00:00:00Z`));
const THEME = "[--net-out:#C2570C] [--net-in:#00858A] dark:[--net-out:#E0701F] dark:[--net-in:#1FA3A8]";

const Figure = ({ label, value, note }: { label: string; value: string; note: string }) => (
  <div className="rounded-lg border border-border/60 p-3">
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className="text-xl font-bold tabular-nums">{value}</p>
    <p className="text-xs text-muted-foreground">{note}</p>
  </div>
);

export const NetworkSupply = ({ network: n, ticker }: { network: Network; ticker: string }) => {
  const failed = n.checks.filter((c) => !c.ok);
  const { rows, limit, clipped } = clipOutliers(n.daily);
  return (
    <div className={`space-y-6 ${THEME}`} data-testid="pw-network">
      <section aria-labelledby="pw-net-h" className="space-y-3">
        <h4 id="pw-net-h" className="text-lg font-bold leading-snug">
          {fmtTel(n.released)} {ticker} has been released on {n.label}. {fmtTel(n.netOut)} of it is now on other networks.
        </h4>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Figure label="Released" value={fmtTel(n.released)} note="Left the governance reserve" />
          <Figure label="Bridged out" value={fmtTel(n.bridgedOut)} note="To other networks" />
          <Figure label="Bridged in" value={fmtTel(n.bridgedIn)} note="From other networks" />
          <Figure label={`Still on ${n.label}`} value={fmtTel(n.onNetwork)} note="Released minus net bridged out" />
        </div>
      </section>

      <section aria-labelledby="pw-net-checks" data-testid="pw-net-checks">
        <h4 id="pw-net-checks" className="text-base font-semibold">{failed.length ? `${failed.length} of ${n.checks.length} checks do not match` : "Do the records agree? Yes."}</h4>
        <ul className="mt-2 space-y-2">
          {n.checks.map((c) => (
            <li key={c.key} className="flex items-start gap-2 text-sm">
              {c.ok ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-positive" aria-label="Matches" /> : <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-negative" aria-label="Does not match" />}
              <span>{c.label}
                <span className="block text-xs tabular-nums text-muted-foreground">{c.ok ? `${fmtInt(c.actual)} ${ticker}` : `Expected ${fmtInt(c.expected)}, found ${fmtInt(c.actual)} ${ticker}`}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="pw-net-flow">
        <h4 id="pw-net-flow" className="text-base font-semibold">Bridged each day</h4>
        <p className="mb-2 mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[var(--net-out)]" aria-hidden="true" />Out of {n.label} (up)</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[var(--net-in)]" aria-hidden="true" />Into {n.label} (down)</span>
        </p>
        <ChartContainer config={{}} className="aspect-auto h-[240px] w-full">
          <BarChart data={rows} stackOffset="sign" margin={{ top: 18, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} strokeOpacity={0.4} />
            <XAxis dataKey="date" tickFormatter={shortDate} tick={CHART_TICK} minTickGap={28} tickMargin={6} />
            <YAxis domain={[-limit, limit]} ticks={[-limit, -limit / 2, 0, limit / 2, limit]} tickFormatter={(v: number) => fmtTel(Math.abs(v))} tick={CHART_TICK} width={48} />
            <ReferenceLine y={0} stroke="currentColor" strokeOpacity={0.5} />
            <ChartTooltip content={({ active, payload }) => {
              const d = active ? (payload?.[0]?.payload as (typeof rows)[number] | undefined) : undefined;
              return d ? (
                <div className="rounded-md border border-border bg-background px-2.5 py-2 text-xs shadow-md">
                  <p className="font-semibold">{shortDate(d.date)}</p>
                  <p>Out {fmtTel(d.out)} {ticker}</p>
                  <p>In {fmtTel(d.in)} {ticker}</p>
                </div>
              ) : null;
            }} />
            <Bar dataKey="up" stackId="a" fill="var(--net-out)" maxBarSize={28} isAnimationActive={false}>
              <LabelList dataKey="cut" position="top" className="fill-foreground text-[11px] font-semibold" formatter={(v: unknown) => (typeof v === "number" && v > 0 ? fmtTel(v) : "")} />
            </Bar>
            <Bar dataKey="down" stackId="a" fill="var(--net-in)" maxBarSize={28} isAnimationActive={false} />
          </BarChart>
        </ChartContainer>
        {clipped.length > 0 && <p className="mt-1 text-xs text-muted-foreground">The bar for {clipped.map(shortDate).join(", ")} is cut short so the other days stay visible. Its full amount is written on it.</p>}
        <ChartDataTable
          caption={`${ticker} bridged per day`}
          columns={[
            { key: "date", label: "Day" },
            { key: "out", label: "Out", align: "right", format: (v) => (typeof v === "number" ? fmtTel(v) : "") },
            { key: "in", label: "In", align: "right", format: (v) => (typeof v === "number" ? fmtTel(v) : "") },
          ]}
          rows={n.daily.map((d) => ({ date: d.date, out: d.out, in: d.in }))}
        />
      </section>

      <section aria-labelledby="pw-net-chains">
        <h4 id="pw-net-chains" className="text-base font-semibold">By network</h4>
        <table className="mt-1 w-full max-w-2xl text-sm">
          <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1">Network</th><th className="text-right">Out to it</th><th className="text-right">Back in</th><th className="text-right">Net out</th></tr></thead>
          <tbody>{n.chains.map((c) => (
            <tr key={c.chain} className="border-t border-border/40"><td className="py-1.5">{c.chain}</td><td className="text-right tabular-nums">{fmtTel(c.out)}</td><td className="text-right tabular-nums">{fmtTel(c.in)}</td><td className="text-right font-semibold tabular-nums">{c.out < c.in ? "−" : ""}{fmtTel(Math.abs(c.out - c.in))}</td></tr>
          ))}</tbody>
        </table>
      </section>

      <section aria-labelledby="pw-net-rel">
        <h4 id="pw-net-rel" className="text-base font-semibold">Released by governance</h4>
        <ul className="mt-1 text-sm">
          {n.releases.filter((r) => r.amount >= 1000).map((r) => (
            <li key={r.hash + r.to} className="flex items-center justify-between gap-3 border-t border-border/40 py-1.5"><span><span className="mr-2 text-xs text-muted-foreground">{shortDate(r.date)}</span><AddressLink chain="" address={r.to} label={r.label} /></span><strong className="tabular-nums">{fmtTel(r.amount)}</strong></li>
          ))}
          <li className="flex items-center justify-between gap-3 border-t border-border/40 py-1.5"><span>Outside the reserve when the network started</span><strong className="tabular-nums">{fmtTel(n.atLaunch)}</strong></li>
        </ul>
      </section>

      <section aria-labelledby="pw-net-big">
        <h4 id="pw-net-big" className="text-base font-semibold">Largest bridge transfers</h4>
        <ul className="mt-1 text-sm">
          {n.largest.map((t) => (
            <li key={t.hash + t.address} className="flex items-center justify-between gap-3 border-t border-border/40 py-1.5">
              <span><span className="mr-2 text-xs text-muted-foreground">{shortDate(t.date)}</span><AddressLink chain="" address={t.address} label={t.label} /><span className="block text-xs text-muted-foreground">{t.out ? `Out to ${t.chain}` : `In from ${t.chain}`}</span></span>
              <strong className="tabular-nums">{fmtTel(t.amount)}</strong>
            </li>
          ))}
        </ul>
      </section>
      <p className="text-xs text-muted-foreground">Read from {n.label} on {new Date(n.asOf).toLocaleString()}. {fmtTel(n.reserve)} {ticker} has never left the governance reserve.</p>
    </div>
  );
};
