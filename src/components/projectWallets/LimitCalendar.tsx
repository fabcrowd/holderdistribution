import { useState } from "react";
import { fmtTel, signed } from "@/components/tierflow/format";
import { dayLabel, monthGrid, monthLabel, soldBy, statusOf, summarizeLimit, usedOf, type LimitDay } from "@/lib/sellingLimit";

/** Every day as a square: which days had no selling, some selling, or more than the limit. Tap one for its numbers. */
type Kind = "none" | "within" | "near" | "over" | "unchecked";
const CELL: Record<Kind, { label: string; className: string }> = {
  none: { label: "No selling", className: "bg-muted/60 text-muted-foreground ring-1 ring-inset ring-border" },
  within: { label: "Within the limit", className: "bg-positive/20 text-foreground" },
  near: { label: "Close (80%+)", className: "bg-warning/40 text-foreground" },
  over: { label: "Over", className: "bg-negative text-background font-bold" },
  unchecked: { label: "Not final yet", className: "border border-dashed border-muted-foreground/60 text-muted-foreground" },
};
const kindOf = (d: LimitDay, id: string): Kind => {
  const s = statusOf(d, id);
  return s === "within" && soldBy(d, id) === 0 ? "none" : s;
};
const FIRST_MONTHS = 3;

export const LimitCalendar = ({ days, org, orgLabel, ticker, money }: { days: LimitDay[]; org: string; orgLabel: string; ticker: string; money: (v: number) => string }) => {
  const [picked, setPicked] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const byDate = new Map(days.map((d) => [d.date, d]));
  const months = [...new Set(days.map((d) => d.date.slice(0, 7)))].reverse();
  // Until a day is picked, show the latest one with selling.
  const day = byDate.get(picked ?? "") ?? [...days].reverse().find((d) => soldBy(d, org) > 0) ?? days.at(-1)!;
  const kinds = new Set(days.map((d) => kindOf(d, org)));
  return (
    <div className="space-y-3" data-testid="pw-limit-calendar">
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {(Object.keys(CELL) as Kind[]).filter((k) => k !== "unchecked" || kinds.has(k)).map((k) => <span key={k} className="inline-flex items-center gap-1.5"><span className={`h-3 w-3 rounded-sm ${CELL[k].className}`} aria-hidden="true" />{CELL[k].label}</span>)}
      </div>
      <p className="rounded-md bg-muted/50 px-3 py-2 text-sm" aria-live="polite" data-testid="pw-limit-day">
        <strong>{dayLabel(day.date)}{day.complete ? "" : " (so far)"}:</strong> {orgLabel} sold {fmtTel(soldBy(day, org))} {ticker} ({money((soldBy(day, org) * (day.open + day.close)) / 2)}), <strong>{Math.round(usedOf(day, org) * 100)}% of the limit</strong>. The price moved {signed(day.change * 100, (n) => n.toFixed(1))}%.
      </p>
      <div className="grid gap-4 sm:grid-cols-3">
        {(all ? months : months.slice(0, FIRST_MONTHS)).map((m) => {
          const over = summarizeLimit(days.filter((d) => d.date.startsWith(m)), org).over.length;
          return (
            <div key={m}>
              <p className="mb-1 flex items-baseline justify-between text-sm"><span className="font-semibold">{monthLabel(m)}</span><span className={`text-xs ${over ? "font-semibold text-negative" : "text-muted-foreground"}`}>{over ? `${over} ${over === 1 ? "day" : "days"} over` : "None over"}</span></p>
              <div className="grid grid-cols-7 gap-1">
                {monthGrid(m).map((date, i) => {
                  const d = date ? byDate.get(date) : undefined;
                  if (!date) return <span key={`pad-${i}`} />;
                  const n = Number(date.slice(8));
                  if (!d) return <span key={date} className="flex h-8 items-center justify-center text-xs text-muted-foreground/40">{n}</span>;
                  const kind = kindOf(d, org);
                  return (
                    <button key={date} type="button" onClick={() => setPicked(date)} aria-pressed={d === day}
                      aria-label={`${dayLabel(date)}: ${CELL[kind].label}, ${Math.round(usedOf(d, org) * 100)}% of the limit`}
                      className={`flex h-8 items-center justify-center rounded text-xs tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${CELL[kind].className} ${d === day ? "outline outline-2 outline-foreground" : ""}`}>{n}</button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      {months.length > FIRST_MONTHS && <button type="button" className="text-xs font-semibold text-primary hover:underline" onClick={() => setAll(!all)}>{all ? "Show fewer months" : `Show all ${months.length} months`}</button>}
    </div>
  );
};
