import { describe, expect, it } from "vitest";
import { getProject } from "@/lib/projects";
import { hasNoStaking, hasNativeStaking, stakingNoneText, STAKING_NATIVE_TEMPLATE, STAKING_NONE_TEMPLATE } from "@/lib/stakingNote";

describe("hasNoStaking", () => {
  it("is true when the project declares no staking contract or program", () => {
    expect(hasNoStaking({ chains: [{ key: "ethereum", name: "Ethereum", tokens: [] }], staking: [] })).toBe(true);
    expect(hasNoStaking({ chains: [{ key: "ethereum", name: "Ethereum", tokens: [] }] })).toBe(true);
  });

  it("is false when any chain holds a staking entry", () => {
    const staked = {
      chains: [{ key: "polygon", name: "Polygon", tokens: [] }],
      staking: [{ chain: "polygon", address: "0x1", name: "Staking" }],
    };
    expect(hasNoStaking(staked)).toBe(false);
  });

  it("follows the registered projects' configs", () => {
    expect(hasNoStaking(getProject("ondo"))).toBe(true);
    expect(hasNoStaking(getProject("tel"))).toBe(false);
    expect(hasNoStaking(getProject("zebec-network"))).toBe(false);
  });
});

describe("stakingNoneText", () => {
  it("says the token has no staking mechanism, naming the project", () => {
    const text = stakingNoneText(getProject("ondo"));
    expect(text).toContain("Ondo");
    expect(text).toMatch(/no staking/i);
  });

  it("lets a project override the wording through copy.text", () => {
    const ondo = getProject("ondo");
    const custom = { ...ondo, copy: { text: { "staking.none": "{name}: nothing to stake." } } };
    expect(stakingNoneText(custom)).toBe("Ondo: nothing to stake.");
  });

  it("uses the native-delegation wording when a chain declares a native staking marker", () => {
    const kava = getProject("kava");
    expect(hasNativeStaking(kava)).toBe(true);
    const text = stakingNoneText(kava);
    expect(text).toMatch(/native delegation/);
    expect(text).not.toMatch(/no staking contract/);
  });

  it("keeps the generic wording for chains without a marker", () => {
    const ondo = getProject("ondo");
    expect(hasNativeStaking(ondo)).toBe(false);
    expect(stakingNoneText(ondo)).toContain("has no staking contract or staking mechanism");
    expect(STAKING_NONE_TEMPLATE).not.toBe(STAKING_NATIVE_TEMPLATE);
  });

  it("an override still wins over the native-delegation wording", () => {
    const kava = getProject("kava");
    const custom = { ...kava, copy: { text: { "staking.none": "{name}: custom." } } };
    expect(stakingNoneText(custom)).toBe("Kava: custom.");
  });
});
