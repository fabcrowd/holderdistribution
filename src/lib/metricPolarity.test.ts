import { describe, expect, it } from "vitest";
import { TONE_CLASS, formatSigned, toneFor, type MetricId, type Tone } from "./metricPolarity";

// [metric, tone when up, tone when down]
const cases: Array<[MetricId, Tone, Tone]> = [
  ["price", "positive", "negative"],
  ["retailWallets", "positive", "negative"],
  ["retailHeld", "positive", "negative"],
  ["staked", "positive", "negative"],
  ["tierWallets", "positive", "negative"],
  ["tierBalance", "positive", "negative"],
  ["exchangeNetFlow", "negative", "positive"],
  ["exchangeBalance", "neutral", "neutral"],
  ["concentration", "neutral", "neutral"],
];

describe("toneFor", () => {
  it.each(cases)("%s", (metric, up, down) => {
    expect(toneFor(metric, 5)).toBe(up);
    expect(toneFor(metric, -5)).toBe(down);
    expect(toneFor(metric, 0)).toBe("neutral");
    expect(toneFor(metric, null)).toBe("neutral");
    expect(toneFor(metric, undefined)).toBe("neutral");
    expect(toneFor(metric, NaN)).toBe("neutral");
    expect(toneFor(metric, Infinity)).toBe("neutral");
  });

  it("maps tones to the semantic text tokens", () => {
    expect(TONE_CLASS).toEqual({ positive: "text-positive", negative: "text-negative", neutral: "text-muted-foreground" });
  });
});

describe("formatSigned", () => {
  const fixed = (n: number) => n.toFixed(1);

  it("uses + and the true minus sign", () => {
    expect(formatSigned(2, fixed)).toBe("+2.0");
    expect(formatSigned(-2, fixed)).toBe("−2.0");
  });

  it("gives zero, and a change that rounds to zero, no sign", () => {
    expect(formatSigned(0, fixed)).toBe("0.0");
    expect(formatSigned(-0.01, fixed)).toBe("0.0");
    expect(formatSigned(0.01, fixed)).toBe("0.0");
  });
});
