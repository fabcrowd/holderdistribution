import { describe, expect, it } from "vitest";
import { shortBucketLabel } from "./chartRange";

describe("shortBucketLabel", () => {
  it("shortens closed ranges to their lower bound", () => {
    expect(["1–100", "100–1K", "1K–10K", "10K–100K", "100K–1M", "1M–10M", "10M+"].map(shortBucketLabel)).toEqual([
      "<100", "100", "1K", "10K", "100K", "1M", "10M+",
    ]);
  });
});
