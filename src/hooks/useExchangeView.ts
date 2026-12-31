import { useMemo } from "react";
import { useProject } from "@/hooks/useProject";
import { useHolderLiteSnapshot } from "@/hooks/useHolderSnapshot";
import { useSupplyReconciliation } from "@/hooks/useSupplyReconciliation";
import { useCexBalanceHistory, type CexHistoryEntry } from "@/hooks/useCexBalanceHistory";
import type { WithAsOf } from "@/hooks/useFeedAsOf";
import { adjustExchangeHistory, buildExchangeView, type ExchangeView, type MovedWallet } from "@/lib/exchangeView";
import { formatCompact } from "@/lib/format";
import {
  developerCategoryLabel,
  otherCategoryLabel,
  resolveDeveloperHoldings,
  type DeveloperHoldingsConfig,
} from "@/lib/supplyBreakdown";

export type UseExchangeView = {
  /** Exchange totals as the Supply view counts them; null until the snapshot and the reconciliation have settled. */
  view: ExchangeView | null;
  /** Balance history without fully moved exchanges; undefined while loading. */
  history: WithAsOf<CexHistoryEntry> | undefined;
  moved: MovedWallet[];
  /** One sentence saying where moved balances are counted; null when nothing moved. */
  movedNote: string | null;
  isLoading: boolean;
  /** True only when the snapshot itself failed. */
  isError: boolean;
};

const NOTHING_MOVED: MovedWallet[] = [];

const categoryName = (holdings: DeveloperHoldingsConfig, category: string): string => {
  const developer = developerCategoryLabel(holdings, category);
  if (developer !== category) return developer;
  const other = otherCategoryLabel(category);
  return other !== category ? other : category.charAt(0).toUpperCase() + category.slice(1);
};

const joinParts = (parts: string[]): string =>
  parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;

const buildMovedNote = (
  moved: readonly MovedWallet[],
  ticker: string,
  holdings: DeveloperHoldingsConfig,
): string | null => {
  const groups = new Map<string, { exchange: string; category: string; total: number }>();
  for (const { exchange, category, balance } of moved) {
    const key = JSON.stringify([exchange, category]);
    groups.set(key, { exchange, category, total: (groups.get(key)?.total ?? 0) + balance });
  }
  // An emptied wallet changes no figure, so there is nothing to explain.
  const funded = [...groups.values()].filter((g) => g.total > 0);
  if (funded.length === 0) return null;

  const parts = funded.map(
    (g, i) =>
      `${formatCompact(g.total)} ${ticker} in ${g.exchange} ${i === 0 ? "is counted " : ""}under ${categoryName(holdings, g.category)}`,
  );
  const tail = funded.length === 1 ? "not as an exchange balance" : "not as exchange balances";
  return `${joinParts(parts)} in Supply, ${tail}.`;
};

/** What is on exchanges, with the supply reconciliation's labels applied. */
export const useExchangeView = (): UseExchangeView => {
  const { project } = useProject();
  const snapshot = useHolderLiteSnapshot();
  const reconciliation = useSupplyReconciliation();
  const cexHistory = useCexBalanceHistory();

  // A pending reconciliation may still move wallets out, so no total is shown before it settles.
  // A missing or failed one leaves the raw list and is not an error here.
  const ready = snapshot.data !== undefined && !reconciliation.isLoading;
  const cex = snapshot.data?.cex;
  const items = reconciliation.data?.items;
  const view = useMemo(() => (ready ? buildExchangeView(cex, items) : null), [ready, cex, items]);

  // Without a view the raw history could disagree with the totals, so it waits.
  const history = useMemo(
    () => (view && cexHistory.data ? adjustExchangeHistory(cexHistory.data, view.fullyMovedExchanges) : undefined),
    [view, cexHistory.data],
  );

  const moved = view?.moved ?? NOTHING_MOVED;
  const ticker = project.ticker;
  const developerHoldings = project.supply?.developerHoldings;
  const movedNote = useMemo(
    () => buildMovedNote(moved, ticker, resolveDeveloperHoldings(developerHoldings)),
    [moved, ticker, developerHoldings],
  );

  const isLoading = snapshot.isLoading || cexHistory.isLoading || reconciliation.isLoading;
  const isError = snapshot.isError;

  return useMemo(
    () => ({ view, history, moved, movedNote, isLoading, isError }),
    [view, history, moved, movedNote, isLoading, isError],
  );
};
