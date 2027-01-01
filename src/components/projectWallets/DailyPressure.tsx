import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";
import { ChartDataTable } from "@/components/chart/ChartDataTable";
import { fmtTel, signed } from "@/components/tierflow/format";
import { ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { computeYAxis } from "@/lib/chartAxes";
import { COMPACT_CLAIM, COMPACT_TARGET_LABEL, formatCompact } from "@/lib/format";
import { planLoad, pressureBrief } from "@/lib/pressure";
import type { LedgerReport, PressureDay } from "@/lib/projectWallets";
import { CHART_TICK } from "@/lib/terminalLayout";

/**
 * The daily brief for whoever advises on spending the token: what the tracked groups sold on the last finished day,
 * what the price did, where the token trades, and how much selling the market can take. Data: pressureReport() in
 * scripts/lib/ledger/pressure.js. Colours follow the group (as on the Price tab) and the venue.
 */
const money = (v: number) => `$${formatCompact(v, COMPACT_CLAIM)}`;
const pct = (v: number, digits = 1) => `${signed(v * 100, (n) => n.toFixed(digits))}%`;
const share = (v: number | null) => (v === null ? "Not known" : `${(v * 100).toFixed(1)}%`);
const dayFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const shortDate = (iso: string) => dayFmt.format(new Date(`${iso}T00:00:00Z`));

const THEME = [
  "[--org-focus:#C2570C] [--org-other:#00858A] [--org-watched:#6a4ce2] dark:[--org-focus:#E0701F] dark:[--org-other:#1FA3A8] dark:[--org-watched:#9887ef]",
  "[--venue-0:#257de0] [--venue-1:#f2a600] [--venue-2:#ee7fac] [--venue-3:#008a17] dark:[--venue-0:#338ced] dark:[--venue-1:#d28e05] dark:[--venue-2:#e24d8b] dark:[--venue-3:#0aac23]",
].join(" ");
const MARGIN = { top: 6, right: 8, bottom: 0, left: 0 };

const Figure = ({ label, value, note }: { label: string; value: string; note: string }) => (
  <div className="rounded-lg border border-border/60 p-3">
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className="text-xl font-bold tabular-nums">{value}</p>
    <p className="text-xs text-muted-foreground">{note}</p>
  </div>
);
const Swatch = ({ color, children }: { color: string; children: string }) => (
  <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} aria-hidden="true" />{children}</span>
);
const Panel = ({ title, legend, children }: { title: string; legend?: React.ReactNode; children: React.ReactElement }) => (
  <div>
    <h5 className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs font-semibold text-muted-foreground">{title}<span className="flex flex-wrap gap-x-3 gap-y-1 font-normal">{legend}</span></h5>
    <ChartContainer config={{}} className="aspect-auto h-[130px] w-full">{children}</ChartContainer>
  </div>
);

export const DailyPressure = ({ report }: { report: LedgerReport }) => {
  const p = report.pressure!;
  const t = report.ticker;
  const brief = useMemo(() => pressureBrief(p), [p]);
  const load = planLoad(report);
  const focus = report.market?.focusEntity;
  const groupColor = (id: string) => (id === focus ? "var(--org-focus)" : id === "watched" ? "var(--org-watched)" : "var(--org-other)");
  const venueColor = (i: number) => `var(--venue-${i % 4})`;
  const rows = useMemo(() => p.days.map((d) => ({ ...d, ...Object.fromEntries(p.groups.map((g) => [`g_${g.id}`, d.sold[g.id] ?? 0])), ...Object.fromEntries(p.venues.map((v) => [`v_${v.id}`, d.venueUsd?.[v.id] ?? 0])) })), [p]);
  const last = brief.last;
  if (!last) return null;
  const priceAxis = computeYAxis(rows.map((r) => r.close), { kind: "line" });
  const soldAxis = computeYAxis(rows.map((r) => Object.values(r.sold).reduce((s, v) => s + v, 0)), { kind: "bar" });
  const volAxis = computeYAxis(rows.map((r) => r.volumeUsd ?? 0), { kind: "bar" });
  const x = (show: boolean) => <XAxis dataKey="date" tickFormatter={shortDate} tick={show ? CHART_TICK : false} height={show ? 24 : 4} minTickGap={36} tickMargin={6} />;
  const tip = ({ active, payload }: { active?: boolean; payload?: { payload: PressureDay }[] }) => {
    const d = active ? payload?.[0]?.payload : undefined;
    if (!d) return null;
    return (
      <div className="space-y-0.5 rounded-md border border-border bg-background px-2.5 py-2 text-xs shadow-md">
        <p className="font-semibold">{shortDate(d.date)}{d.complete ? "" : " (today so far)"}</p>
        <p>Price ${d.close.toPrecision(3)} ({pct(d.change)})</p>
        {p.groups.filter((g) => d.sold[g.id] > 0).map((g) => <p key={g.id}>{g.label} sold {fmtTel(d.sold[g.id])} {t}</p>)}
        {d.share !== null && d.soldUsd > 0 && <p>{share(d.share)} of all trading</p>}
        {d.volumeUsd !== null && <p>Trading {money(d.volumeUsd)}</p>}
        {d.venueUsd && p.venues.map((v) => <p key={v.id} className="text-muted-foreground">{v.label} {money(d.venueUsd![v.id] ?? 0)}</p>)}
      </div>
    );
  };

  return (
    <div className={`space-y-6 ${THEME}`} data-testid="pw-pressure">
      <div className="rounded-lg border border-border/60 bg-muted/40 p-3 sm:p-4">
        <p className="text-lg font-bold leading-snug" data-testid="pw-pressure-headline">
          {brief.sold > 0
            ? `${shortDate(last.date)}: tracked wallets sold ${fmtTel(brief.sold)} ${t} (${money(last.soldUsd)}), ${share(last.share)} of all trading.`
            : `${shortDate(last.date)}: no tracked wallet sold ${t}.`}
        </p>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Price {pct(last.change)} that day{last.benchmarkChange !== null && `, ${report.market?.benchmarkLabel ?? "benchmark"} ${pct(last.benchmarkChange)}`}.
          {brief.hot?.share != null && ` The selling was ${share(brief.hot.share)} of ${brief.hot.label} trading.`}
          {brief.today && ` Today so far: ${fmtTel(brief.today.sold)} ${t} sold.`}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Figure label={`Sold, ${shortDate(last.date)}`} value={`${fmtTel(brief.sold)} ${t}`} note={`${fmtTel(brief.total.week)} in 7 days, ${fmtTel(brief.total.month)} in 30`} />
        <Figure label="Share of trading, 30 days" value={share(brief.total.share30)} note="Tracked selling against all trading" />
        {p.depth && <Figure label="Moves the price 2%" value={money(p.depth.down)} note={`Of selling on exchanges.${brief.depthShare && brief.depthShare >= 0.1 ? ` ${shortDate(last.date)}'s selling was ${brief.depthShare.toFixed(1)} times that.` : ""}`} />}
        {last.toExchanges !== null && <Figure label="All holders, net to exchanges" value={`${signed(last.toExchanges, fmtTel)} ${t}`} note={last.toExchanges > 0 ? "More arrived than left: can be sold there unseen" : "More left exchanges than arrived"} />}
      </div>

      <section aria-labelledby="pw-pr-who">
        <h4 id="pw-pr-who" className="text-base font-semibold">Who sold?</h4>
        <div className="mt-1 overflow-x-auto">
          <table className="w-full text-sm" data-testid="pw-pressure-groups">
            <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1 pr-2">Group</th><th className="pr-2 text-right">{shortDate(last.date)}</th><th className="pr-2 text-right max-sm:hidden">7 days</th><th className="pr-2 text-right">30 days</th><th className="text-right">Holds now</th></tr></thead>
            <tbody>
              {brief.rows.map((g) => (
                <tr key={g.id} className="border-t border-border/40">
                  <td className="py-1.5 pr-2"><Swatch color={groupColor(g.id)}>{g.label}</Swatch></td>
                  <td className="pr-2 text-right tabular-nums">{fmtTel(g.day)}</td><td className="pr-2 text-right tabular-nums max-sm:hidden">{fmtTel(g.week)}</td><td className="pr-2 text-right font-semibold tabular-nums">{fmtTel(g.month)}</td>
                  <td className="text-right tabular-nums">{g.holds === null ? "Not known" : fmtTel(g.holds)}</td>
                </tr>
              ))}
              <tr className="border-t border-border font-semibold"><td className="py-1.5 pr-2">All tracked</td><td className="pr-2 text-right tabular-nums">{fmtTel(brief.total.day)}</td><td className="pr-2 text-right tabular-nums max-sm:hidden">{fmtTel(brief.total.week)}</td><td className="pr-2 text-right tabular-nums">{fmtTel(brief.total.month)}</td><td /></tr>
            </tbody>
          </table>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">Sold means a DEX sale or a deposit to an exchange, in {t}. What a wallet holds is not all for sale.</p>
      </section>

      <section aria-labelledby="pw-pr-days" className="space-y-3">
        <h4 id="pw-pr-days" className="text-base font-semibold">Price, selling and trading, day by day</h4>
        <Panel title={`${t} price (USD)`}>
          <ComposedChart data={rows} syncId="pw-pressure" margin={MARGIN} accessibilityLayer>
            <CartesianGrid vertical={false} className="stroke-border/40" />
            {x(false)}
            <YAxis tick={CHART_TICK} width={56} domain={priceAxis.domain} ticks={priceAxis.ticks} tickFormatter={(v: number) => (v === 0 ? "$0" : `$${v.toFixed(4)}`)} />
            <ChartTooltip content={tip} />
            <Line dataKey="close" stroke="hsl(var(--foreground))" strokeWidth={2} dot={false} isAnimationActive={false} />
          </ComposedChart>
        </Panel>
        <Panel title={`${t} sold by tracked wallets`} legend={p.groups.map((g) => <Swatch key={g.id} color={groupColor(g.id)}>{g.label}</Swatch>)}>
          <BarChart data={rows} syncId="pw-pressure" margin={MARGIN} barCategoryGap={1} accessibilityLayer>
            <CartesianGrid vertical={false} className="stroke-border/40" />
            {x(false)}
            <YAxis tick={CHART_TICK} width={56} domain={soldAxis.domain} ticks={soldAxis.ticks} tickFormatter={(v: number) => formatCompact(v, COMPACT_TARGET_LABEL)} />
            <ChartTooltip content={() => null} />
            {p.groups.map((g) => <Bar key={g.id} dataKey={`g_${g.id}`} stackId="s" fill={groupColor(g.id)} isAnimationActive={false} />)}
          </BarChart>
        </Panel>
        {p.venues.length > 0 && (
          <Panel title="Trading per day (USD)" legend={p.venues.map((v, i) => <Swatch key={v.id} color={venueColor(i)}>{v.label}</Swatch>)}>
            <BarChart data={rows} syncId="pw-pressure" margin={MARGIN} barCategoryGap={1} accessibilityLayer>
              <CartesianGrid vertical={false} className="stroke-border/40" />
              {x(true)}
              <YAxis tick={CHART_TICK} width={56} domain={volAxis.domain} ticks={volAxis.ticks} tickFormatter={(v: number) => `$${formatCompact(v, COMPACT_TARGET_LABEL)}`} />
              <ChartTooltip content={() => null} />
              {p.venues.map((v, i) => <Bar key={v.id} dataKey={`v_${v.id}`} stackId="v" fill={venueColor(i)} isAnimationActive={false} />)}
            </BarChart>
          </Panel>
        )}
        <ChartDataTable caption={`Daily price, selling and trading for ${t}`} columns={[
          { key: "date", label: "Date" },
          { key: "close", label: "Price", align: "right", format: (v) => `$${Number(v).toPrecision(3)}` },
          { key: "change", label: "Move", align: "right", format: (v) => pct(Number(v)) },
          ...p.groups.map((g) => ({ key: `g_${g.id}`, label: `${g.label} sold`, align: "right" as const, format: (v: unknown) => fmtTel(Number(v)) })),
          { key: "share", label: "Of trading", align: "right", format: (v) => (v === null ? "" : share(Number(v))) },
          ...p.venues.map((v) => ({ key: `v_${v.id}`, label: v.label, align: "right" as const, format: (n: unknown) => money(Number(n)) })),
          { key: "toExchanges", label: "Net to exchanges", align: "right", format: (v) => (v === null ? "" : fmtTel(Number(v))) },
        ]} rows={rows} />
      </section>

      {p.venues.length > 0 && (
        <section aria-labelledby="pw-pr-where">
          <h4 id="pw-pr-where" className="text-base font-semibold">Where does {t} trade, and where is it sold?</h4>
          <div className="mt-1 overflow-x-auto">
            <table className="w-full text-sm" data-testid="pw-pressure-venues">
              <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1 pr-2">Venue</th><th className="pr-2 text-right">{shortDate(last.date)}</th><th className="pr-2 text-right max-sm:hidden">30-day average</th><th className="pr-2 text-right max-sm:hidden">Money in pools</th><th className="text-right">Tracked selling, 30 days</th></tr></thead>
              <tbody>
                {p.venues.map((v, i) => (
                  <tr key={v.id} className="border-t border-border/40">
                    <td className="py-1.5 pr-2"><Swatch color={venueColor(i)}>{v.label}</Swatch><span className="block text-xs text-muted-foreground sm:hidden">{v.avg30Usd === null ? "" : `Average ${money(v.avg30Usd)}`}{v.liquidityUsd === null ? "" : `, pools ${money(v.liquidityUsd)}`}</span></td>
                    <td className="pr-2 text-right tabular-nums">{v.latestUsd === null ? "Not known" : money(v.latestUsd)}</td>
                    <td className="pr-2 text-right tabular-nums max-sm:hidden">{v.avg30Usd === null ? "Not known" : money(v.avg30Usd)}</td>
                    <td className="pr-2 text-right tabular-nums max-sm:hidden">{v.liquidityUsd === null ? "" : money(v.liquidityUsd)}</td>
                    <td className="text-right tabular-nums">{v.sold30 > 0 ? <>{fmtTel(v.sold30)} {t}<span className="block text-xs text-muted-foreground">{share(v.soldShare30)} of its trading</span></> : "None"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {p.exchanges.length > 0 && (
            <details className="mt-2 text-sm" data-testid="pw-pressure-exchanges">
              <summary className="cursor-pointer font-semibold">Largest exchange markets now</summary>
              <div className="overflow-x-auto">
                <table className="mt-1 w-full text-sm">
                  <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1 pr-2">Market</th><th className="pr-2 text-right">Traded, 24h</th><th className="pr-2 text-right max-sm:hidden">Spread</th><th className="text-right">Selling that moves it 2%</th></tr></thead>
                  <tbody>{p.exchanges.map((e) => (
                    <tr key={e.exchange + e.pair} className="border-t border-border/40"><td className="py-1.5 pr-2">{e.exchange} <span className="text-xs text-muted-foreground">{e.pair}{e.flagged ? ", flagged as unusual by CoinGecko" : ""}</span></td><td className="pr-2 text-right tabular-nums">{money(e.volumeUsd)}</td><td className="pr-2 text-right tabular-nums max-sm:hidden">{e.spread === null ? "" : `${(e.spread * 100).toFixed(2)}%`}</td><td className="text-right tabular-nums">{e.depthDown === null ? "" : money(e.depthDown)}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            </details>
          )}
        </section>
      )}

      {load && (
        <section aria-labelledby="pw-pr-plan" className="rounded-lg border border-border/60 p-3 sm:p-4" data-testid="pw-pressure-plan">
          <h4 id="pw-pr-plan" className="text-base font-semibold">What the {load.year} plan adds</h4>
          <p className="mt-1 text-sm">
            The plan releases {fmtTel(load.amount)} {t} in {load.year}. Spread evenly, that is {fmtTel(load.perDay)} {t} a day, about {money(load.usdPerDay)} at today&apos;s price
            {load.share !== null && `, ${share(load.share)} of average daily trading`}.
            {load.limit !== null && ` The daily selling limit is ${fmtTel(load.limit)} ${t}.`}
            {p.depth && ` About ${money(p.depth.down)} of selling moves the price 2% on exchanges.`}
          </p>
        </section>
      )}
      <p className="text-xs text-muted-foreground">Price and all trading: CoinGecko, UTC days. Pools: GeckoTerminal, the largest pools per network. Exchanges are all trading minus the pools. Selling: on-chain; sales inside an exchange account are not visible.</p>
    </div>
  );
};
