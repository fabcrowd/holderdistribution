import type { LedgerReport } from "@/lib/projectWallets";

type Over = NonNullable<NonNullable<LedgerReport["network"]>["over"]>;

/** What the tokens above the fixed supply mean for the market and for spending. Null where the ledger has no price or limit. */
export const overSupplyModel = (report: LedgerReport) => {
  const n = report.network!;
  const over = n.over as Over;
  const day = report.limits?.days.filter((d) => d.complete).at(-1);
  const price = report.limits?.days.at(-1)?.close;
  const spender = report.entities?.find((e) => e.id === report.limits?.rule.appliesTo);
  const held = report.holdings?.entities.find((e) => e.id === spender?.id)?.total ?? null;
  const week = n.daily.slice(-7).reduce((s, d) => s + d.out - d.in, 0);
  const sum = (list: { amount: number }[]) => list.reduce((s, x) => s + x.amount, 0);
  const released = over.onNetwork.filter((w) => w.entity && w.entity !== spender?.id);
  return {
    over,
    supply: over.supply,
    week,
    spender: spender?.label ?? null,
    /** The spender's tokens inside the fixed supply. */
    inside: held === null ? null : held - sum(over.onNetwork.filter((w) => w.entity === spender?.id)),
    usd: price ? over.amount * price : null,
    share: over.amount / over.supply,
    volumeDays: day ? over.amount / day.reference : null,
    limit: day?.limit ?? null,
    limitDays: day ? Math.ceil(over.amount / day.limit) : null,
    withSource: sum(over.rows.filter((r) => r.kind === "source")),
    passedOn: sum(over.rows.filter((r) => r.kind === "recipient")) + over.small,
    soldByRecipients: over.rows.reduce((s, r) => s + Math.min(r.sold ?? 0, r.amount), 0),
    /** Released tokens still on the network, largest holders by name. */
    waiting: { total: n.onNetwork, named: released, rest: n.onNetwork - sum(released) },
    ifAllLeaves: over.amount + n.onNetwork,
  };
};
