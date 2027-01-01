import { describe, expect, it } from "vitest";
import { pickLive, type LiveSnapshot } from "./liveNumbers";

const now = Date.parse("2027-01-01T16:30:00Z");
const snap = (priceAt: string, balanceAt: string): LiveSnapshot => ({
  schema: "live/1", slug: "tel",
  price: { usd: 0.0011, asOf: priceAt, source: "coingecko" },
  exchangeBalance: { total: 21e9, asOf: balanceAt, wallets: 81, byExchange: {}, blocks: {} },
});

describe("pickLive", () => {
  it("shows both fresh figures on the all-chains view", () => {
    expect(pickLive(snap("2027-01-01T16:29:00Z", "2027-01-01T16:29:30Z"), now, true)).toEqual({ price: { usd: 0.0011, at: "2027-01-01T16:29:00Z" }, exchange: { total: 21e9, at: "2027-01-01T16:29:30Z" } });
  });
  it("leaves out the all-chain balance on one chain's view, and any reading older than ten minutes", () => {
    expect(pickLive(snap("2027-01-01T16:29:00Z", "2027-01-01T16:29:30Z"), now, false)).toEqual({ price: { usd: 0.0011, at: "2027-01-01T16:29:00Z" }, exchange: null });
    expect(pickLive(snap("2027-01-01T16:10:00Z", "2027-01-01T16:29:30Z"), now, true)).toEqual({ price: null, exchange: { total: 21e9, at: "2027-01-01T16:29:30Z" } });
    expect(pickLive(snap("2027-01-01T16:10:00Z", "2027-01-01T16:10:00Z"), now, true)).toBeNull();
    expect(pickLive(null, now, true)).toBeNull();
  });
});
