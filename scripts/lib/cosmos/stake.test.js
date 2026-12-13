import { describe, expect, it } from "vitest";
import { moduleAccountAddress } from "./address.js";
import { encodeBech32 } from "./bech32.js";
import { createLcdClient } from "./lcd.js";
import { createMockLcd, stakedChainFixture } from "./mockLcd.js";
import { attributeStake, BONDED_POOL, collectStake, NOT_BONDED_POOL } from "./stake.js";

const encode = (i) => encodeBech32("cro", Uint8Array.from({ length: 20 }, (_, k) => (i * 17 + k) & 255));
const poolBonded = moduleAccountAddress(BONDED_POOL, { hrp: "cro" });
const poolNotBonded = moduleAccountAddress(NOT_BONDED_POOL, { hrp: "cro" });
const fixture = () => stakedChainFixture({ encode, poolBonded, poolNotBonded });
const normalize = (a) => a;
const clientFor = (mock) => createLcdClient({ urls: ["https://a.example"], fetch: mock.fetch, sleep: async () => {} });

describe("collectStake", () => {
  it("reads every validator's delegations and unbonding entries, split by the pool that holds them", async () => {
    const { owners, validators, acct } = fixture();
    const mock = createMockLcd({ denom: "basecro", owners, validators });
    const out = await collectStake(clientFor(mock), { denom: "basecro", normalize, pageLimit: 1 });
    expect(out).toMatchObject({ validators: 2, delegations: 4, unbondingEntries: 2 });
    const byKey = Object.fromEntries(out.claims.map((c) => [`${c.pool}/${c.kind}`, Object.fromEntries(c.amounts)]));
    expect(byKey[`${BONDED_POOL}/bonded`]).toEqual({ [acct(1)]: 400n, [acct(4)]: 600n });
    expect(byKey[`${NOT_BONDED_POOL}/bonded`]).toEqual({ [acct(4)]: 90n, [acct(5)]: 10n });
    expect(byKey[`${NOT_BONDED_POOL}/unbonding`]).toEqual({ [acct(2)]: 75n });
  });

  it("rejects a delegator address that is not valid", async () => {
    const { owners, validators } = fixture();
    const mock = createMockLcd({ denom: "basecro", owners, validators });
    await expect(collectStake(clientFor(mock), { denom: "basecro", normalize: () => null })).rejects.toThrow(/not a valid address/);
  });
});

describe("attributeStake", () => {
  const setup = async () => {
    const { owners, validators, expected } = fixture();
    const mock = createMockLcd({ denom: "basecro", owners, validators });
    const { claims } = await collectStake(clientFor(mock), { denom: "basecro", normalize });
    const rows = new Map(owners.map((o) => [o.address, BigInt(o.amount)]));
    return { rows, claims, expected, total: [...rows.values()].reduce((s, v) => s + v, 0n) };
  };
  const pools = { [BONDED_POOL]: poolBonded, [NOT_BONDED_POOL]: poolNotBonded };

  it("moves each claim off its pool account so every holder carries liquid + bonded + unbonding and the total is unchanged", async () => {
    const { rows, claims, expected, total } = await setup();
    const out = attributeStake(rows, claims, { poolAddresses: pools, tolerancePpm: 0 });
    expect(Object.fromEntries(rows)).toEqual(Object.fromEntries(expected));
    expect([...rows.values()].reduce((s, v) => s + v, 0n)).toBe(total);
    expect(out.pools[BONDED_POOL]).toMatchObject({ claimedRaw: 1000n, attributedRaw: 1000n, residualRaw: 3n, scaled: false });
    expect(out.positions.unbonding.size).toBe(1);
    expect([...out.positions.bonded.values()].reduce((s, v) => s + v, 0n)).toBe(1100n);
  });

  it("scales claims down to the pool balance when the excess is within tolerance, and keeps the total", async () => {
    const { rows, claims, total } = await setup();
    rows.set(poolBonded, 999n); // 1 short of the 1000 claimed
    expect(() => attributeStake(new Map(rows), claims, { poolAddresses: pools, tolerancePpm: 0 })).toThrow(/total 1000 but the account holds 999/);
    const out = attributeStake(rows, claims, { poolAddresses: pools, tolerancePpm: 5000 });
    expect(out.pools[BONDED_POOL]).toMatchObject({ scaled: true, residualRaw: 1n });
    expect(rows.get(poolBonded)).toBe(1n); // flooring leaves rounding dust on the pool
    expect([...rows.values()].reduce((s, v) => s + v, 0n)).toBe(total - 4n); // the pool was lowered from 1003 to 999 before the call
  });

  it("refuses claims beyond tolerance, or on an empty pool account", async () => {
    const { rows, claims } = await setup();
    rows.set(poolBonded, 500n);
    expect(() => attributeStake(new Map(rows), claims, { poolAddresses: pools, tolerancePpm: 1000 })).toThrow(/staking claims on bonded_tokens_pool/);
    rows.delete(poolBonded);
    expect(() => attributeStake(rows, claims, { poolAddresses: pools, tolerancePpm: 1000 })).toThrow(/holds 0/);
  });
});
