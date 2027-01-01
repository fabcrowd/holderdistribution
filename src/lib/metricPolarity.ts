/** Which direction of a change is good, so every panel colors a metric the same way. */
import { isZeroText } from "./format";

export type MetricId =
  | "price"
  | "retailWallets"
  | "retailHeld"
  | "staked"
  | "exchangeBalance"
  | "exchangeNetFlow"
  | "concentration"
  | "tierWallets"
  | "tierBalance";

export type Tone = "positive" | "negative" | "neutral";

/** 1: up is good. -1: up is bad. 0: never colored. */
const POLARITY: Record<MetricId, 1 | -1 | 0> = {
  price: 1,
  retailWallets: 1,
  retailHeld: 1,
  staked: 1,
  tierWallets: 1,
  tierBalance: 1,
  // Deposits minus withdrawals: above zero is net toward exchanges.
  exchangeNetFlow: -1,
  // A balance change mixes custody and relabeling; green and red are for real holder flows.
  exchangeBalance: 0,
  concentration: 0,
};

export const toneFor = (metric: MetricId, signedChange: number | null | undefined): Tone => {
  if (signedChange == null || !Number.isFinite(signedChange)) return "neutral";
  const direction = Math.sign(signedChange) * POLARITY[metric];
  return direction > 0 ? "positive" : direction < 0 ? "negative" : "neutral";
};

export const TONE_CLASS: Record<Tone, string> = {
  positive: "text-positive",
  negative: "text-negative",
  neutral: "text-muted-foreground",
};

/** "+1.2K", "−1.2K", or the bare magnitude for zero and anything that formats as zero. */
export const formatSigned = (value: number, format: (abs: number) => string): string => {
  const magnitude = format(Math.abs(value));
  if (isZeroText(magnitude)) return magnitude;
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${magnitude}`;
};
