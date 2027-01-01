import { describe, expect, it } from "vitest";
import { cursorWithHistory, missingHistory } from "./backfill.js";
import { readThroughSec } from "./limits.js";

const owners = { wallets: ["0xA", "0xB"], bots: ["0xC"] };

describe("history of added wallets", () => {
  it("asks only for wallets the cursor was not read with", () => {
    expect(missingHistory(undefined, owners)).toBeNull();
    expect(missingHistory({ lastBlock: 90, scanned: ["0xa", "0xb", "0xc"] }, owners)).toBeNull();
    expect(missingHistory({ lastBlock: 90, scanned: ["0xa"] }, owners)).toEqual({ wallets: ["0xb", "0xc"], toBlock: 90, lastBlock: null });
  });

  it("uses the wallets of the last report for a cursor without its own list", () => {
    expect(missingHistory({ lastBlock: 90 }, { ...owners, lastWallets: ["0xa"] })).toEqual({ wallets: ["0xb"], toBlock: 90, lastBlock: null });
    expect(missingHistory({ lastBlock: 90 }, { ...owners, lastWallets: ["0xa", "0xb"] })).toBeNull();
    expect(missingHistory({ lastBlock: 90 }, owners)).toBeNull();
  });

  it("resumes where it stopped, starts over for a wallet added meanwhile, and ends", () => {
    const missing = missingHistory({ lastBlock: 90, scanned: ["0xa", "0xc"] }, owners);
    const half = cursorWithHistory({ lastBlock: 100, headTime: "2026-12-31T00:00:00Z" }, { ...owners, missing, reached: 40 });
    expect(half).toMatchObject({ lastBlock: 100, scanned: ["0xa", "0xc"], backfill: { wallets: ["0xb"], toBlock: 90, lastBlock: 40 } });
    expect(missingHistory(half, owners)).toEqual({ wallets: ["0xb"], toBlock: 90, lastBlock: 40 });
    expect(missingHistory(half, { ...owners, wallets: ["0xA", "0xB", "0xD"] })).toEqual({ wallets: ["0xb", "0xd"], toBlock: 100, lastBlock: null });
    // A failed night keeps the progress.
    expect(cursorWithHistory({ lastBlock: 110 }, { ...owners, missing: missingHistory(half, owners) }).backfill.lastBlock).toBe(40);
    const done = cursorWithHistory({ lastBlock: 110 }, { ...owners, missing: half.backfill, reached: 90 });
    expect(done).toEqual({ lastBlock: 110, scanned: ["0xa", "0xb", "0xc"] });
  });

  it("no day counts as checked while a history is open", () => {
    const headTime = "2026-12-31T00:00:00Z";
    expect(readThroughSec(["x"], { x: { headTime } })).toBe(Date.parse(headTime) / 1000);
    expect(readThroughSec(["x"], { x: { headTime, backfill: { wallets: ["0xb"] } } })).toBeNull();
  });
});
