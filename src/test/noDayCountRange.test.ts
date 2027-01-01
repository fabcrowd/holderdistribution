import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

/**
 * The page range is a RangeId resolved once into a PagePeriod (lib/period). A
 * day count cannot tell YTD from a fixed option, so the helpers that did that
 * stay gone.
 */
const SRC = resolve(__dirname, "..");
const RETIRED = /\b(ytdDays|RANGE_OPTIONS|windowDaysAt|ytdDaysEndingAt)\b/;

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });

describe("no day-count range in src/", () => {
  it("finds the source files", () => {
    expect(walk(SRC).length).toBeGreaterThan(100);
  });

  it("uses none of the retired day-count range helpers outside lib/period.ts", () => {
    const offenders = walk(SRC)
      .map((path) => relative(SRC, path).replace(/\\/g, "/"))
      .filter((path) => path !== "lib/period.ts" && RETIRED.test(readFileSync(join(SRC, path), "utf8")));
    expect(offenders).toEqual([]);
  });
});
