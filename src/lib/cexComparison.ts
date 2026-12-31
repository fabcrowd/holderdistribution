import type { PagePeriod } from "@/lib/period";

/** `comparison` block of cex-flows.json (scripts/lib/cexFlows.js). Older feeds do not carry it. */
export type CexFlowComparison = {
  available: boolean;
  reason?: string;
  windowDays?: number;
  previous?: unknown;
  current?: unknown;
};

/**
 * Whether the cex-flows snapshot-over-snapshot change may stand in for the selected period
 * when cex-balance-history cannot supply it. The caller labels it "since previous update".
 *  - key absent (older feed): unchanged behavior, usable.
 *  - available false: previousBalance equals currentBalance, so the 0 is not a measurement.
 *  - available true: the delta spans one day, so it only matches the one-day period.
 */
export const cexFlowsFallbackUsable = (comparison: CexFlowComparison | null | undefined, period: PagePeriod): boolean => {
  if (comparison == null) return true;
  if (comparison.available !== true) return false;
  return period.id === "1d";
};
