/**
 * A wallet can be on the exchange list and carry another label in the supply
 * reconciliation. The reconciliation label wins, so the exchange total is the
 * same wherever it is shown. The two feeds are joined by address.
 */
import type { CexExchangeTotals, CexExchangeWallet, CexFlowSnapshot } from "@/hooks/useHolderSnapshot";
import type { SupplyReconciliationItem } from "@/hooks/useSupplyReconciliation";
import type { CexHistoryEntry } from "@/hooks/useCexBalanceHistory";
import type { WithAsOf } from "@/hooks/useFeedAsOf";

export type MovedWallet = {
  exchange: string;
  address: string;
  /** Balance on the exchange list, which is what left the total. */
  balance: number;
  category: string;
  name: string;
};

export type ExchangeView = {
  total: number;
  exchanges: CexExchangeTotals[];
  moved: MovedWallet[];
  movedTotal: number;
  fullyMovedExchanges: string[];
};

const HEX_ADDRESS = /^0x[0-9a-f]+$/i;

/** Exact match first; case is ignored for 0x-hex only (other chains are case-sensitive). */
const relabelLookup = (items: readonly SupplyReconciliationItem[]) => {
  const exact = new Map<string, SupplyReconciliationItem>();
  const hex = new Map<string, SupplyReconciliationItem>();
  for (const item of items) {
    if (item.category === "cex") continue;
    exact.set(item.address, item);
    if (HEX_ADDRESS.test(item.address)) hex.set(item.address.toLowerCase(), item);
  }
  return (address: string) =>
    exact.get(address) ?? (HEX_ADDRESS.test(address) ? hex.get(address.toLowerCase()) : undefined);
};

/** The exchange's totals with these wallets taken out, by the feed's own counting rules. */
const without = (exchange: CexExchangeTotals, removed: readonly CexExchangeWallet[]): CexExchangeTotals => {
  const gone = new Set(removed);
  const out = { ...exchange, wallets: (exchange.wallets ?? []).filter((w) => !gone.has(w)) };
  for (const wallet of removed) {
    const current = wallet.currentBalance;
    const previous = wallet.previousBalance ?? current;
    const delta = current - previous;
    out.walletCount -= 1;
    if (current > 0) out.walletCountWithBalance -= 1;
    if (previous > 0) out.previousWalletCountWithBalance -= 1;
    out.currentBalance -= current;
    out.previousBalance -= previous;
    out.inflow -= Math.max(delta, 0);
    out.outflow -= Math.max(-delta, 0);
    out.net -= delta;
  }
  return out;
};

export const buildExchangeView = (
  cex: CexFlowSnapshot | null | undefined,
  reconItems: readonly SupplyReconciliationItem[] | null | undefined,
): ExchangeView => {
  const source = cex?.exchanges ?? [];
  const relabelled = relabelLookup(reconItems ?? []);
  const exchanges: CexExchangeTotals[] = [];
  const moved: MovedWallet[] = [];
  const fullyMovedExchanges: string[] = [];
  let movedTotal = 0;

  for (const exchange of source) {
    const removed: CexExchangeWallet[] = [];
    for (const wallet of exchange.wallets ?? []) {
      const item = relabelled(wallet.address);
      if (!item) continue;
      removed.push(wallet);
      movedTotal += wallet.currentBalance;
      moved.push({
        exchange: exchange.name,
        address: wallet.address,
        balance: wallet.currentBalance,
        category: item.category,
        name: item.name ?? wallet.walletName ?? "",
      });
    }
    if (removed.length === 0) {
      exchanges.push(exchange);
      continue;
    }
    const kept = without(exchange, removed);
    const lostFunds = removed.some((w) => w.currentBalance > 0);
    if (lostFunds && !kept.wallets?.some((w) => w.currentBalance > 0)) fullyMovedExchanges.push(exchange.name);
    else exchanges.push(kept);
  }

  const listed = cex?.overall?.currentBalance ?? source.reduce((sum, e) => sum + e.currentBalance, 0);
  return { total: listed - movedTotal, exchanges, moved, movedTotal, fullyMovedExchanges };
};

/**
 * History is per exchange name only, so just the fully moved exchanges can be
 * taken out; a partly moved one stays as recorded. Keeps the feed's `asOf`.
 */
export const adjustExchangeHistory = <T extends CexHistoryEntry>(
  entries: WithAsOf<T>,
  fullyMovedExchanges: readonly string[],
): WithAsOf<T> => {
  if (fullyMovedExchanges.length === 0) return entries;
  const gone = new Set(fullyMovedExchanges);
  const adjusted = entries.map((entry) => {
    const kept = Object.entries(entry.exchanges).filter(([name]) => !gone.has(name));
    const removed = Object.entries(entry.exchanges).reduce((sum, [name, balance]) => (gone.has(name) ? sum + balance : sum), 0);
    return { ...entry, exchanges: Object.fromEntries(kept), total: entry.total - removed };
  });
  return entries.asOf === undefined ? adjusted : Object.defineProperty(adjusted, "asOf", { value: entries.asOf, enumerable: false });
};
