import { describe, expect, it } from "vitest";
import { isAddressForVm, normalizeAddressForVm } from "../address.js";
import { moduleAccountAddress, normalizeCosmosAddress } from "./address.js";
import { decodeBech32, encodeBech32 } from "./bech32.js";

const bytes = (seed, length = 20) => Uint8Array.from({ length }, (_, k) => (seed * 31 + k * 7) & 255);

describe("bech32", () => {
  it("decodes the BIP-173 empty-data vector and rejects a changed checksum", () => {
    expect(decodeBech32("a12uel5l")).toEqual({ hrp: "a", bytes: new Uint8Array(0) });
    expect(decodeBech32("a12uel5m")).toBeNull();
  });

  it("round-trips 20 and 32 byte accounts", () => {
    for (const length of [20, 32]) {
      const text = encodeBech32("cro", bytes(3, length));
      expect(decodeBech32(text)).toEqual({ hrp: "cro", bytes: bytes(3, length) });
    }
  });

  it("rejects mixed case, a bad character and a missing separator", () => {
    const text = encodeBech32("cro", bytes(1));
    expect(decodeBech32(`${text.slice(0, 5)}${text.slice(5, 6).toUpperCase()}${text.slice(6)}`)).toBeNull();
    expect(decodeBech32(`${text.slice(0, -1)}b`)).toBeNull();
    expect(decodeBech32("nonsense")).toBeNull();
    expect(decodeBech32(null)).toBeNull();
  });
});

describe("normalizeCosmosAddress", () => {
  const raw = bytes(5);
  const bech = encodeBech32("crc", raw);
  const hex = `0x${Buffer.from(raw).toString("hex")}`;

  it("keeps bech32 lowercase for a bech32 chain and refuses 0x", () => {
    expect(normalizeCosmosAddress(` ${bech} `, { format: "bech32", hrp: "crc" })).toBe(bech);
    expect(normalizeCosmosAddress(bech.toUpperCase(), { format: "bech32" })).toBe(bech);
    expect(normalizeCosmosAddress(hex, { format: "bech32" })).toBeNull();
  });

  it("decodes a 20-byte account to 0x lowercase hex on a hex chain, and accepts 0x in any case", () => {
    expect(normalizeCosmosAddress(bech, { format: "hex", hrp: "crc" })).toBe(hex);
    expect(normalizeCosmosAddress(hex.toUpperCase().replace("0X", "0x"), { format: "hex" })).toBe(hex);
  });

  it("keeps a 32-byte account as bech32 on a hex chain (no 0x form exists)", () => {
    const long = encodeBech32("crc", bytes(9, 32));
    expect(normalizeCosmosAddress(long, { format: "hex" })).toBe(long);
  });

  it("refuses a wrong prefix, a bad checksum and a non-string", () => {
    expect(normalizeCosmosAddress(bech, { format: "hex", hrp: "cro" })).toBeNull();
    expect(normalizeCosmosAddress(`${bech.slice(0, -1)}q`, { format: "hex" })).toBeNull();
    expect(normalizeCosmosAddress(42, { format: "hex" })).toBeNull();
  });
});

describe("moduleAccountAddress", () => {
  it("derives the Cosmos Hub staking pool accounts from sha256(name)", () => {
    expect(moduleAccountAddress("bonded_tokens_pool", { hrp: "cosmos" })).toBe("cosmos1fl48vsnmsdzcv85q5d2q4z5ajdha8yu34mf0eh");
    expect(moduleAccountAddress("not_bonded_tokens_pool", { hrp: "cosmos" })).toBe("cosmos1tygms3xhhs3yv487phx3dw4a95jn7t7lpm470r");
  });

  it("gives the same 20 bytes as 0x hex on a hex chain, and needs a prefix for bech32", () => {
    const bech = moduleAccountAddress("distribution", { hrp: "crc" });
    expect(normalizeCosmosAddress(bech, { format: "hex" })).toBe(moduleAccountAddress("distribution", { format: "hex" }));
    expect(() => moduleAccountAddress("distribution")).toThrow(/bech32Prefix/);
  });
});

describe("the vm-wide address rules (lib/address.js)", () => {
  it("accepts a checksummed bech32 string or 0x hex and lowercases it", () => {
    const bech = encodeBech32("cro", bytes(2));
    expect(isAddressForVm("cosmos", bech)).toBe(true);
    expect(isAddressForVm("cosmos", "0x0000000000000000000000000000000000000001")).toBe(true);
    expect(isAddressForVm("cosmos", "0.0.1234")).toBe(false);
    expect(normalizeAddressForVm("cosmos", ` ${bech.toUpperCase()} `)).toBe(bech);
    expect(normalizeAddressForVm("cosmos", `${bech.slice(0, -1)}q`)).toBeNull();
    expect(normalizeAddressForVm("cosmos", `0x${"AB".repeat(20)}`)).toBe(`0x${"ab".repeat(20)}`);
  });
});
