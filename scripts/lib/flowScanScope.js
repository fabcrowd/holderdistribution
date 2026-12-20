// A getLogs pass classifies each Transfer by its CEX or DEX counterparty. With neither list loaded
// nothing can match, so the pass would only spend RPC calls (VVS Finance: a full Cronos backfill on
// rate-limited public RPC that hit the 25 minute step timeout every night).
export const flowScanHasTargets = (cexSet, dexSet) => (cexSet?.size ?? 0) + (dexSet?.size ?? 0) > 0;
