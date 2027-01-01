import { describe, expect, it } from "vitest";
import { entityHoldings, readHoldings } from "./holdings.js";

const A = "0x" + "aa".repeat(20);
const B = "0x" + "bb".repeat(20);
const cfg = { chains: ["x"], nativeChains: [{ key: "n", label: "N", url: "native" }], developerWallets: [{ address: A, label: "Safe", entity: "a" }], botCluster: { addresses: [B], entity: "b" } };
const chainMap = { x: { tokens: { legacy: { address: "0x01", decimals: 2 }, v3: { address: "0x02", decimals: 18 } } } };
const hex = (n) => "0x" + n.toString(16);
const rpc = async (url, method, [p]) => {
  if (url === "down") throw new Error("down");
  if (method === "eth_getBalance") return p === A ? hex(7n * 10n ** 18n) : "0x0";
  return p.to === "0x01" ? hex(500n) : hex(5_000_000_000n * 10n ** 18n);
};

describe("holdings", () => {
  it("adds every token generation and native chain, and fails over to the next endpoint", async () => {
    const s = await readHoldings({ cfg, chainMap, urlsFor: () => ["down", "up"], rpc, nowSec: 0 });
    const [a, b] = entityHoldings(s, [{ id: "a" }, { id: "b" }]);
    expect(a).toEqual({ id: "a", total: 5_000_000_012, wallets: [{ label: "Safe", amount: 5_000_000_012 }] });
    expect(b.wallets).toEqual([{ label: "Selling bots", amount: 5_000_000_005 }]);
  });

  it("gives no partial total when a balance cannot be read", async () => {
    await expect(readHoldings({ cfg, chainMap, urlsFor: () => ["down"], rpc, nowSec: 0 })).rejects.toThrow("down");
  });
});
