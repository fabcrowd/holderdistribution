type Day = { date: string; out: number; in: number };

/** A day this many times larger than the next largest one is cut, so the rest of the chart stays readable. */
const OUTLIER = 4;

/** Rows for a diverging bar chart (out up, in down) with outlying days cut at the axis limit; `cut` is their full size. */
export const clipOutliers = (daily: Day[]) => {
  const sizes = daily.map((d) => Math.max(d.out, d.in)).sort((a, b) => b - a);
  // The largest size that is not an outlier against the one after it.
  const top = sizes.findIndex((s, i) => !(sizes[i + 1] > 0) || s <= OUTLIER * sizes[i + 1]);
  const limit = (sizes[Math.max(0, top)] || 1) * 1.25;
  const rows = daily.map((d) => ({ ...d, up: Math.min(d.out, limit), down: -Math.min(d.in, limit), cut: d.out > limit ? d.out : 0 }));
  return { rows, limit, clipped: daily.filter((d) => d.out > limit || d.in > limit).map((d) => d.date) };
};
