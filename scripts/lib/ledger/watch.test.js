import { describe, expect, it } from "vitest";
import types from "../../../config/ledger-tx-types.json";
import { watchClassifier, watchReport } from "./watch.js";

const HUB = "0x" + "11".repeat(20);
const LENDER = "0x" + "22".repeat(20);
const EX = "0x" + "33".repeat(20);
const cfg = { developerWallets: [{ address: HUB, label: "Hub", entity: "inc" }], watch: { title: "T", note: "N", wallets: [{ address: LENDER, chains: ["x"] }] }, venues: { cex: { [EX]: "Exchange" } } };
const day = 86400;
const tx = (from, to, amount, d) => ({ chain: "x", hash: `0x${d}${amount}`, time: d * day, from, to, amount, asset: "token", symbol: "TEL" });

describe("watched wallets", () => {
  it("follows a loan out, the repayment, and only the selling since", () => {
    const classify = watchClassifier(cfg, { types: types.types });
    const events = [tx(LENDER, EX, 7, 1), tx(LENDER, HUB, 100, 2), tx(HUB, LENDER, 1, 9), tx(HUB, LENDER, 112, 10), tx(LENDER, EX, 30, 11), tx(LENDER, "0x" + "44".repeat(20), 5, 12), { ...tx(LENDER, "0x" + "44".repeat(20), 9, 13), hash: "0xswap" }, { ...tx("0x" + "00".repeat(20), LENDER, 9, 13), hash: "0xswap" }].map(classify);
    expect(events[1]).toMatchObject({ type: "transfer_out", counterpartyLabel: "Hub", headline: false });
    expect(classify(tx(HUB, EX, 1, 1))).toBeNull();
    const [row] = watchReport(cfg, events, { entity: "inc", holdings: { wallets: [{ address: LENDER, amount: 60 }, { address: LENDER, amount: 8 }] } }).wallets;
    expect(row).toMatchObject({ sent: 100, back: 113, backDate: "1970-01-11", sold: 30, moved: 5, holds: 68 });
    const older = { ...cfg, watch: { ...cfg.watch, wallets: [{ ...cfg.watch.wallets[0], sent: [{ date: "1970-01-01", amount: 200, tx: "0x1" }, { date: "1970-01-02", amount: 50, tx: "0x2" }] }] } };
    expect(watchReport(older, events, { entity: "inc" }).wallets[0]).toMatchObject({ sent: 350, sold: 37, holds: null });
    expect(watchReport(older, events, { entity: "inc", from: 5 * day }).wallets[0]).toMatchObject({ sent: 350, sold: 30, soldSince: "1970-01-06" });
    const refund = classify({ ...tx(EX, LENDER, 1, 11), hash: events[4].hash });
    expect(watchReport(cfg, [...events, refund], { entity: "inc" }).wallets[0].sold).toBe(29);
  });
});
