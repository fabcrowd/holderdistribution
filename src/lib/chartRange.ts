/**
 * Axis-length wallet-size labels ("10K–100K" → "10K"): the bucket's lower
 * bound, with the open-ended first/last buckets kept readable. The full
 * range stays in the tooltip and the chart's text alternative.
 */
export const shortBucketLabel = (rangeLabel: string): string => {
  const parts = rangeLabel.split(/[–-]/).map((x) => x.trim()).filter(Boolean);
  if (rangeLabel.trim().endsWith("+") || parts.length < 2) return rangeLabel.trim();
  if (parts[0] === "0" || parts[0] === "1") return `<${parts[1]}`;
  return parts[0];
};
