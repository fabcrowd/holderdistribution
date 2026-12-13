/**
 * Pure helpers of the Cosmos gated wallet-flows report (scripts/generate-wallet-flows-cosmos.js): labelling of the
 * stored raw sender events with the CURRENT venue lists, exact outflow totals, sample links, notes, and the
 * balances of the sender accounts. No state of its own: scan state is senderScan.js.
 */
import { destinationKind, rawToUnits } from "../solana/walletFlowsSolana.js";
import { WINDOW_DAYS } from "./senderScan.js";

const DEFAULT_SAMPLE_LIMIT = 4;
const SECONDS_PER_DAY = 86_400;
const OUTFLOW_KINDS = ["CEX", "DEX", "staking", "internal", "unlabelled"];

/**
 * Labels raw events by recipient with the current lists, in the shape aggregateWalletOutflows expects.
 * Check order (walletFlowsSolana.destinationKind): CEX, DEX, staking, internal, unlabelled.
 * @param {{ wallets: Set<string>, cex: Map<string,string>, dex: Set<string>, staking: Set<string>, labels?: Map<string,string> }} roles
 */
export function labelEvents(events, roles) {
  return events.map((e) => {
    const kind = destinationKind(e.d, roles);
    const registryLabel = kind.kind === "internal" ? roles.labels?.get(e.d) : undefined;
    return { wallet: e.w, dest: e.d, ...kind, venue: registryLabel ?? kind.venue, raw: e.raw, t: e.t, sig: e.sig };
  });
}

/** Exact base-unit check before any conversion: the kinds sum to the total outflow. Returns the BigInt totals. */
export function outflowTotals(labelled) {
  const byKind = Object.fromEntries(OUTFLOW_KINDS.map((k) => [k, 0n]));
  let total = 0n;
  for (const e of labelled) {
    total += BigInt(e.raw);
    if (!Object.hasOwn(byKind, e.kind)) throw new Error(`cosmos wallet-flows: event ${e.sig} has the unknown outflow kind ${JSON.stringify(e.kind)}`);
    byKind[e.kind] += BigInt(e.raw);
  }
  const parts = OUTFLOW_KINDS.reduce((s, k) => s + byKind[k], 0n);
  if (parts !== total) throw new Error(`cosmos wallet-flows: outflow kinds sum to ${parts} base units but the events total ${total}`);
  return { total, byKind };
}

/** Largest sell-venue transactions per wallet inside the window, as explorer links (`txUrl(hash)`). */
export function sampleTxs(labelled, anchorSec, txUrl, limit = DEFAULT_SAMPLE_LIMIT) {
  const floor = anchorSec - WINDOW_DAYS * SECONDS_PER_DAY;
  const byWallet = new Map();
  for (const e of labelled) {
    if (e.t <= floor || (e.kind !== "CEX" && e.kind !== "DEX")) continue;
    (byWallet.get(e.wallet) ?? byWallet.set(e.wallet, []).get(e.wallet)).push(e);
  }
  const out = new Map();
  for (const [wallet, list] of byWallet) {
    const urls = [...list]
      .sort((a, b) => (BigInt(a.raw) === BigInt(b.raw) ? 0 : BigInt(a.raw) > BigInt(b.raw) ? -1 : 1))
      .slice(0, limit)
      .map((e) => txUrl(e.sig.split(":")[0]));
    out.set(wallet, urls);
  }
  return out;
}

export const COSMOS_REPORT_NOTES = (symbol, omitted, anchorIso) => [
  `${symbol} outflows are first-hop bank transfers sent by the project-controlled accounts, classified by recipient (exchange list, DEX, staking pool, another project account, or unlabelled). Windows end at the settled day end ${anchorIso}.`,
  "Onward hops from unlabelled recipients are not traced. Fees, staking-reward legs and minted coins are not flows. Moves with no transaction (an unbonding payout or commission credited by the chain at a block boundary) are not outflows.",
  ...(omitted > 0 ? [`${omitted} registry accounts hold no ${symbol} and sent nothing in the window; they are left out of the table.`] : []),
];

const unitsOf = (raw, decimals) => rawToUnits(raw, decimals);

const sumAmounts = (rows, pick) => rows.reduce((s, row) => s + BigInt(pick(row) ?? "0"), 0n);

/**
 * Total balance of each sender in coin units: bank balance plus delegations plus unbonding entries, the same
 * ownership the holder snapshot attributes (stake.js attributeStake). A page that fails after the client's
 * retries rejects: a partial balance table is never returned.
 * @returns {Promise<Map<string, number>>}
 */
export async function fetchSenderBalances(client, { denom, senders, decimals }) {
  const balances = new Map();
  for (const account of senders) {
    const bank = await client.getJson(`/cosmos/bank/v1beta1/balances/${account}/by_denom?denom=${encodeURIComponent(denom)}`);
    let raw = BigInt(bank?.balance?.amount ?? "0");
    for await (const page of client.pages(`/cosmos/staking/v1beta1/delegations/${account}`, { field: "delegation_responses" })) {
      raw += sumAmounts(page.items.filter((d) => d.balance?.denom === denom), (d) => d.balance.amount);
    }
    for await (const page of client.pages(`/cosmos/staking/v1beta1/delegators/${account}/unbonding_delegations`, { field: "unbonding_responses" })) {
      for (const u of page.items) raw += sumAmounts(u.entries ?? [], (e) => e.balance);
    }
    balances.set(account, unitsOf(raw, decimals));
  }
  return balances;
}
