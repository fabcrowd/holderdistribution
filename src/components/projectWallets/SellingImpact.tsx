import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";
import { ChartDataTable } from "@/components/chart/ChartDataTable";
import { fmtTel, signed } from "@/components/tierflow/format";
import { ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { computeYAxis } from "@/lib/chartAxes";
import { COMPACT_CLAIM, COMPACT_TARGET_LABEL, formatCompact } from "@/lib/format";
import type { LedgerReport, PaymentRow } from "@/lib/projectWallets";
import { impactVerdict, sellingImpact, type ImpactGroup, type MarketDay } from "@/lib/sellingImpact";
import { estimatedPush } from "@/lib/sellingLimit";
import { CHART_TICK } from "@/lib/terminalLayout";
import { AddressLink, TxLink } from "./AddressLink";

/**
 * "Does this selling move the price?" over the whole history (the comparison needs many days, so it ignores the
 * 24h-90d window): the answer, the days behind it, what a sale would do today, and each stretch of selling.
 * Colours follow the organization: focus organization orange, the other teal; the price line is neutral ink.
 */
const pct = (v: number, digits = 1) => `${signed(v * 100, (n) => n.toFixed(digits))}%`;
const share = (v: number) => `${(v * 100).toFixed(1)}%`;
const money = (v: number) => `$${formatCompact(v, COMPACT_CLAIM)}`;
const price = (v: number) => `$${v.toPrecision(3)}`;
const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const shortDate = (iso: string) => day.format(new Date(`${iso}T00:00:00Z`));

const THEME = "[--org-focus:#C2570C] [--org-other:#00858A] dark:[--org-focus:#E0701F] dark:[--org-other:#1FA3A8]";
const MARGIN = { top: 6, right: 8, bottom: 0, left: 0 };

type Row = MarketDay & { focus: number; other: number; sharePct: number | null; band: number };
type Names = { focus: string; other: string };

const DayTooltip = ({ active, payload, names, ticker }: { active?: boolean; payload?: { payload: Row }[]; names: Names; ticker: string }) => {
  const d = active ? payload?.[0]?.payload : undefined;
  if (!d) return null;
  return (
    <div className="space-y-0.5 rounded-md border border-border bg-background px-2.5 py-2 text-xs shadow-md">
      <p className="font-semibold">{shortDate(d.date)}{d.complete ? "" : " (today so far)"}</p>
      <p>Price {price(d.close)} ({pct(d.change)})</p>
      <p>{names.focus} sold {fmtTel(d.focus)} {ticker}{d.sharePct === null ? "" : `, ${d.sharePct.toFixed(1)}% of volume`}</p>
      <p>{names.other} sold {fmtTel(d.other)} {ticker}</p>
      {d.volume !== null && <p>Trading volume {money(d.volume)}</p>}
    </div>
  );
};

const Panel = ({ title, height, children }: { title: string; height: string; children: React.ReactElement }) => (
  <div>
    <h5 className="mb-1 text-xs font-semibold text-muted-foreground">{title}</h5>
    <ChartContainer config={{}} className={`${height} w-full aspect-auto`}>{children}</ChartContainer>
  </div>
);

const Swatch = ({ color, children }: { color: string; children: string }) => (
  <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} aria-hidden="true" />{children}</span>
);

/** Average price move per kind of day, as bars left (fell) and right (rose) of zero. */
const MoveBars = ({ groups }: { groups: ImpactGroup[] }) => {
  const max = Math.max(0.001, ...groups.map((g) => Math.abs(g.avgChange)));
  return (
    <ul className="max-w-2xl space-y-3" data-testid="pw-impact-groups">
      {groups.filter((g) => g.days).map((g) => (
        <li key={g.key}>
          <p className="flex items-baseline justify-between gap-2 text-sm"><span><strong>{g.label}</strong> <span className="text-muted-foreground">({g.days} {g.days === 1 ? "day" : "days"})</span></span><strong className="tabular-nums">{pct(g.avgChange)}</strong></p>
          <div className="mt-1 grid grid-cols-2" aria-hidden="true">
            <div className="flex h-4 justify-end border-r border-foreground/60">{g.avgChange < 0 && <div className="h-full rounded-l bg-negative" style={{ width: `${(100 * -g.avgChange) / max}%` }} />}</div>
            <div className="h-4">{g.avgChange > 0 && <div className="h-full rounded-r bg-positive" style={{ width: `${(100 * g.avgChange) / max}%` }} />}</div>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">Price fell on {g.downDays} of {g.days}</p>
        </li>
      ))}
    </ul>
  );
};

/** What a sale of a given size would likely do today (estimatedPush), as bars. */
const SaleSizes = ({ report }: { report: LedgerReport }) => {
  const now = report.limits!.days.at(-1)!;
  const sizes = [0.2, 0.5, 1, 2].map((k) => ({ k, amount: now.limit * k, push: estimatedPush(now.limit * k, now) }));
  const max = sizes.at(-1)!.push;
  return (
    <section aria-labelledby="pw-size-h" data-testid="pw-limit-ladder">
      <h4 id="pw-size-h" className="text-base font-semibold">How much would a sale today move the price?</h4>
      <ul className="mt-2 max-w-2xl space-y-2">
        {sizes.map((z) => (
          <li key={z.k} className={`grid grid-cols-[8.5rem_1fr_3.5rem] items-center gap-2 text-sm ${z.k === 1 ? "font-bold" : ""}`}>
            <span>{fmtTel(z.amount)} {report.ticker}<span className="block text-xs font-normal text-muted-foreground">{money(z.amount * now.close)}{z.k === 1 ? ", the limit" : ""}</span></span>
            <span className="h-4" aria-hidden="true"><span className={`block h-full rounded-r ${z.k > 1 ? "bg-negative" : "bg-muted-foreground/50"}`} style={{ width: `${(100 * z.push) / max}%` }} /></span>
            <span className="text-right tabular-nums">−{(z.push * 100).toFixed(1)}%</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">Rough averages from the square-root rule trading desks use, not a forecast. Even small sales have some effect.</p>
    </section>
  );
};

export const SellingImpact = ({ report }: { report: LedgerReport }) => {
  const m = report.market!;
  const t = report.ticker;
  const names: Names = {
    focus: report.entities!.find((e) => e.id === m.focusEntity)!.label,
    other: report.entities!.filter((e) => e.id !== m.focusEntity).map((e) => e.label).join(" and "),
  };
  const rows = useMemo<Row[]>(() => m.days.map((d) => ({
    ...d,
    focus: d.sold[m.focusEntity] ?? 0,
    other: Object.entries(d.sold).reduce((s, [id, v]) => (id === m.focusEntity ? s : s + v), 0),
    sharePct: d.share ? (d.share[m.focusEntity] ?? 0) * 100 : null,
    band: d.limit != null && (d.sold[m.focusEntity] ?? 0) > d.limit ? 1 : 0,
  })), [m]);
  const impact = useMemo(() => sellingImpact(rows, m.focusEntity), [rows, m.focusEntity]);
  const verdict = impactVerdict(impact, names.focus);
  const priceAxis = computeYAxis(rows.map((r) => r.close), { kind: "line" });
  const soldAxis = computeYAxis(rows.map((r) => r.focus + r.other), { kind: "bar" });
  const x = (show: boolean) => <XAxis dataKey="date" tickFormatter={shortDate} tick={show ? CHART_TICK : false} height={show ? 24 : 4} minTickGap={36} tickMargin={6} />;
  // Days over the limit, shaded behind both panels on a hidden 0-1 scale of their own.
  const band = [<YAxis key="axis" yAxisId="band" hide domain={[0, 1]} />, <Bar key="bar" yAxisId="band" dataKey="band" fill="hsl(var(--ha-negative))" fillOpacity={0.18} isAnimationActive={false} />];
  if (!rows.length) return null;

  return (
    <div className={`space-y-6 ${THEME}`} data-testid="pw-impact">
      <section aria-labelledby="pw-impact-h">
        <h4 id="pw-impact-h" className="text-lg font-bold leading-snug" data-testid="pw-impact-verdict">{verdict.headline}</h4>
        <p className="mb-3 mt-0.5 text-sm text-muted-foreground">Average {t} price move that day, {shortDate(rows[0].date)} to {shortDate(rows.filter((r) => r.complete).at(-1)?.date ?? rows.at(-1)!.date)}</p>
        <MoveBars groups={impact.groups} />
        <p className="mt-3 rounded-md bg-muted/50 px-3 py-2 text-sm">{verdict.caveat} This shows timing, not proof of cause.</p>
      </section>

      <section aria-labelledby="pw-days-h" className="space-y-3">
        <div>
          <h4 id="pw-days-h" className="text-base font-semibold">Price and selling, day by day</h4>
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground"><Swatch color="hsl(var(--ha-negative) / 0.3)">{`${names.focus} over the limit`}</Swatch><Swatch color="var(--org-focus)">{`${names.focus} sold`}</Swatch><Swatch color="var(--org-other)">{`${names.other} sold`}</Swatch></p>
        </div>
        <Panel title={`${t} price (USD)`} height="h-[150px]">
          <ComposedChart data={rows} syncId="pw-impact" margin={MARGIN} barCategoryGap={0} accessibilityLayer>
            <CartesianGrid vertical={false} className="stroke-border/40" />
            {x(false)}
            <YAxis tick={CHART_TICK} width={56} domain={priceAxis.domain} ticks={priceAxis.ticks} tickFormatter={(v: number) => (v === 0 ? "$0" : `$${v.toFixed(4)}`)} />
            {band}
            <ChartTooltip content={<DayTooltip names={names} ticker={t} />} />
            <Line dataKey="close" stroke="hsl(var(--foreground))" strokeWidth={2} dot={false} isAnimationActive={false} />
          </ComposedChart>
        </Panel>
        <Panel title={`${t} sold per day`} height="h-[150px]">
          <BarChart data={rows} syncId="pw-impact" margin={MARGIN} barCategoryGap={1} accessibilityLayer>
            <CartesianGrid vertical={false} className="stroke-border/40" />
            {x(true)}
            <YAxis tick={CHART_TICK} width={56} domain={soldAxis.domain} ticks={soldAxis.ticks} tickFormatter={(v: number) => formatCompact(v, COMPACT_TARGET_LABEL)} />
            {/* The panels move together, so the day's numbers show once, on the price panel. */}
            <ChartTooltip content={() => null} />
            <Bar dataKey="focus" stackId="s" fill="var(--org-focus)" isAnimationActive={false} />
            <Bar dataKey="other" stackId="s" fill="var(--org-other)" isAnimationActive={false} />
          </BarChart>
        </Panel>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <p>{names.focus} sold {money(impact.usd)} in total, {share(impact.share)} of all trading.</p>
          <ChartDataTable caption={`Daily price, volume and selling for ${t}`} columns={[
            { key: "date", label: "Date" },
            { key: "close", label: "Price", align: "right", format: (v) => price(Number(v)) },
            { key: "change", label: "Move", align: "right", format: (v) => pct(Number(v)) },
            { key: "focus", label: `${names.focus} sold`, align: "right", format: (v) => fmtTel(Number(v)) },
            { key: "sharePct", label: "Of volume", align: "right", format: (v) => (v === null ? "—" : `${Number(v).toFixed(1)}%`) },
            { key: "other", label: `${names.other} sold`, align: "right", format: (v) => fmtTel(Number(v)) },
            { key: "volume", label: "Volume", align: "right", format: (v) => (v === null ? "—" : money(Number(v))) },
          ]} rows={rows} />
        </div>
      </section>

      {report.limits && <SaleSizes report={report} />}

      {impact.runs.length > 0 && (
        <section aria-labelledby="pw-runs-h" data-testid="pw-impact-runs">
          <h4 id="pw-runs-h" className="text-base font-semibold">Each stretch of selling</h4>
          <p className="text-xs text-muted-foreground">What {t} did while {names.focus} was selling, next to {m.benchmarkLabel}</p>
          <ul className="mt-1">{[...impact.runs].reverse().map((r) => (
            <li key={r.from} className="grid grid-cols-[1fr_auto_auto] items-center gap-x-4 border-t border-border/40 py-2 text-sm">
              <span className="font-semibold">{r.from === r.to ? shortDate(r.from) : `${shortDate(r.from)} – ${shortDate(r.to)}`}<span className="block text-xs font-normal text-muted-foreground">Sold {money(r.usd)}, {share(r.share)} of trading</span></span>
              <span className="text-right tabular-nums"><span className="block text-xs text-muted-foreground">{t}</span><strong className={r.change < 0 ? "text-negative" : "text-positive"}>{pct(r.change)}</strong></span>
              <span className="w-16 text-right tabular-nums"><span className="block text-xs text-muted-foreground">{m.benchmarkLabel}</span>{pct(r.benchmarkChange)}</span>
            </li>
          ))}</ul>
        </section>
      )}
      <p className="text-xs text-muted-foreground">Price and volume: CoinGecko, UTC days, all exchanges. Selling: on-chain. Sales inside an exchange account are not visible.</p>
    </div>
  );
};

/** What one organization paid the other, any tracked token, newest first, against what the receiver sold. */
export const OrgPayments = ({ report }: { report: LedgerReport }) => {
  const rows: PaymentRow[] = report.payments ?? [];
  const org = (id: string) => report.entities!.find((e) => e.id === id)?.label ?? id;
  // One direction only (the usual case): name it once in the title instead of on every row.
  const oneWay = rows.length > 0 && rows.every((p) => p.from === rows[0].from && p.to === rows[0].to);
  const usdOf = (list: PaymentRow[]) => list.reduce((s, p) => s + (p.usd ?? 0), 0);
  const [token, stable] = [rows.filter((p) => p.asset === "token"), rows.filter((p) => p.asset === "stable")];
  const total = usdOf(rows);
  const tokens = token.reduce((s, p) => s + p.amount, 0);
  const sold = oneWay ? (report.byWindow["90d"]?.entities?.find((e) => e.id === rows[0].to)?.sold.total ?? 0) : 0;
  return (
    <section aria-labelledby="pw-orgpay-h" data-testid="pw-org-payments" className="space-y-4">
      <div>
        <h4 id="pw-orgpay-h" className="text-lg font-bold leading-snug">{oneWay ? `${org(rows[0].from)} paid ${org(rows[0].to)} ${money(total)}` : "Payments between the organizations"}</h4>
        <p className="mt-0.5 text-sm text-muted-foreground">Last {report.historyDays} days, valued on the day of each payment</p>
      </div>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">None found.</p> : (
        <>
          <div>
            <div className="flex h-5 gap-0.5 overflow-hidden rounded" aria-hidden="true">{[token, stable].map((l, i) => usdOf(l) > 0 && <div key={i} className={i ? "bg-primary/40" : "bg-primary"} style={{ width: `${(100 * usdOf(l)) / total}%` }} />)}</div>
            <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-sm"><Swatch color="hsl(var(--primary))">{`${report.ticker}: ${money(usdOf(token))}`}</Swatch><Swatch color="hsl(var(--primary) / 0.4)">{`Stablecoins: ${money(usdOf(stable))}`}</Swatch></p>
          </div>
          <ul>{rows.map((p) => (
            <li key={p.hash + p.symbol} className="grid grid-cols-[3.5rem_1fr_auto] items-center gap-x-3 border-t border-border/40 py-2 text-sm">
              <span className="text-muted-foreground">{shortDate(p.date)}</span>
              <span className="font-semibold tabular-nums">{p.asset === "stable" ? p.amount.toLocaleString("en-US", { maximumFractionDigits: 0 }) : fmtTel(p.amount)} {p.symbol}{!oneWay && <span className="block text-xs font-normal text-muted-foreground">{org(p.from)} to {org(p.to)}</span>}</span>
              <span className="text-right tabular-nums">{p.usd === null ? "—" : money(p.usd)}<span className="block text-xs"><TxLink chain={p.chain} hash={p.hash} /></span></span>
            </li>
          ))}</ul>
          {sold > tokens && tokens > 0 && <p className="rounded-md bg-muted/50 px-3 py-2 text-sm" data-testid="pw-pay-vs-sold">{org(rows[0].to)} sold {fmtTel(sold)} {report.ticker} in the same {report.historyDays} days, and these payments were {fmtTel(tokens)}. They can explain at most {Math.ceil((tokens / sold) * 100)}% of what it sold.</p>}
        </>
      )}
      {(report.deals ?? []).map((d) => (
        <div key={d.date + d.title} className="rounded-lg border border-border/60 p-3 sm:p-4" data-testid="pw-deal">
          <p className="text-xs text-muted-foreground">Separate agreement, {shortDate(d.date)}</p>
          <p className="mt-0.5 text-base font-bold">{d.title}: {fmtTel(d.amount)} {d.symbol}{d.usd ? ` (${money(d.usd)} at the agreed price)` : ""}</p>
          <p className="mt-0.5 text-sm">{org(d.from)} to {org(d.to)}. {d.note}{d.url && <> <a className="text-primary underline" href={d.url} target="_blank" rel="noreferrer">Read the proposal</a></>}</p>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">Covers {report.ticker} and dollar stablecoins sent wallet to wallet. A payment is not a sale.</p>
    </section>
  );
};

/** Outside wallets that dealt with an organization: what they got back and whether they are selling it. */
export const WatchedWallets = ({ report }: { report: LedgerReport }) => {
  const w = report.watch!;
  const t = report.ticker;
  const org = report.entities!.find((e) => e.id === w.entity)!.label;
  const sold = w.wallets.reduce((s, x) => s + x.sold, 0);
  const back = w.wallets.reduce((s, x) => s + x.back, 0);
  return (
    <section aria-labelledby="pw-watch-h" data-testid="pw-watch" className="space-y-2">
      <h4 id="pw-watch-h" className="text-base font-semibold">{w.title}</h4>
      <p className="text-sm"><strong>{sold > 0 ? `They sold ${fmtTel(sold)} ${t}` : `None of them sold ${t}`}</strong> since {shortDate(w.wallets.reduce((d, x) => (x.soldSince < d ? x.soldSince : d), w.wallets[0].soldSince))}. Together they sent {org} {fmtTel(w.wallets.reduce((s, x) => s + x.sent, 0))} and got {fmtTel(back)} back.</p>
      <ul>{w.wallets.map((x) => (
        <li key={x.address} className="border-t border-border/40 py-2 text-sm">
          <div className="flex items-center justify-between gap-3"><AddressLink chain={x.chain} address={x.address} />{x.holds !== null && <span className="tabular-nums">Holds <strong>{fmtTel(x.holds)} {t}</strong></span>}</div>
          <p className="text-xs text-muted-foreground">{x.sent + x.back === 0 ? `No direct transfers with ${org}.` : <>Sent {org} {fmtTel(x.sent)}. {x.back > 0 ? `Got back ${fmtTel(x.back)}${x.backDate ? `, mostly ${shortDate(x.backDate)}` : ""}.` : "Got nothing back yet."}</>}</p>
          <p className={`text-xs ${x.sold > 0 ? "font-semibold text-negative" : "text-muted-foreground"}`}>Sold {fmtTel(x.sold)}, moved elsewhere {fmtTel(x.moved)} since {shortDate(x.soldSince)}.</p>
        </li>
      ))}</ul>
      <p className="text-xs text-muted-foreground">{w.note}</p>
    </section>
  );
};
