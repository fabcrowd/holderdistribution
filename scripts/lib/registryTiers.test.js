import { describe, it, expect } from "vitest";
import path from "node:path";
import { loadRegistry, loadProjectConfig } from "./projects.js";
import { projectHolderTiers } from "./holderTiers.js";

const ROOT = path.resolve(import.meta.dirname, "../..");
const registry = loadRegistry(ROOT);
const slugs = registry.map((p) => p.slug);

// The largest tier's floor may be at most this share of the supply target, so
// a project is never left with another token's (e.g. TEL's 100B) tier edges.
const MAX_TOP_TIER_SHARE = 0.05;

/**
 * A coin still being onboarded (`onboarding: true`) has no tiers of its own until the runner derives them from its first
 * snapshot (holders.distributionTiers, scripts/derive-holder-tiers.js; check-go-live refuses to publish it without them).
 * Until then it reads the shared default ladder, whose top tier suits a 10B+ supply, so sizing is checked only once the tiers
 * are the coin's own.
 */
export const topTierSizingApplies = (entry, config) => !(entry?.onboarding === true && !config?.holders?.distributionTiers);

describe("top tier sizing applies to a coin's own tiers only", () => {
  const onboarding1p08B = { entry: { slug: "fixture", onboarding: true }, config: { supply: { target: 1_082_846_736 }, holders: { megaHolderThreshold: 216_569_347 } } };
  it("a scaffolded onboarding coin of 1.08B supply on the default ladder breaks the sizing rule, and is exempt until its tiers are derived", () => {
    const tiers = projectHolderTiers(onboarding1p08B.config).distributionTiers;
    expect(tiers[0].min).toBeGreaterThan(onboarding1p08B.config.supply.target * MAX_TOP_TIER_SHARE);
    expect(topTierSizingApplies(onboarding1p08B.entry, onboarding1p08B.config)).toBe(false);
  });
  it("applies once the onboarding coin has derived tiers, and always to a live coin", () => {
    const derived = { ...onboarding1p08B.config, holders: { ...onboarding1p08B.config.holders, distributionTiers: [{ label: "10M+", min: 10_000_000, max: null }] } };
    expect(topTierSizingApplies(onboarding1p08B.entry, derived)).toBe(true);
    expect(topTierSizingApplies({ slug: "live" }, onboarding1p08B.config)).toBe(true);
  });
});

describe("registry-wide distribution tiers", () => {
  it("has projects to check", () => expect(slugs.length).toBeGreaterThan(0));

  for (const slug of slugs) {
    describe(slug, () => {
      const config = loadProjectConfig(slug, ROOT);
      const tiers = projectHolderTiers(config).distributionTiers;

      it("is contiguous and ordered largest -> smallest", () => {
        for (let i = 1; i < tiers.length; i += 1) {
          expect(tiers[i].max, `${tiers[i].label}.max`).toBe(tiers[i - 1].min);
          expect(tiers[i].min).toBeLessThan(tiers[i - 1].min);
        }
      });

      // A token whose sub-1 wallets are the majority gets tiers below 1 (deriveHolderTiers.js); its
      // bottom tier then starts at 0 so every positive balance has a tier.
      it("has an open top tier and a bottom tier starting at 1, or at 0 when it has tiers below 1", () => {
        expect(tiers[0].max).toBe(Number.POSITIVE_INFINITY);
        const hasTiersBelowOne = tiers.some((t) => t.max <= 1);
        expect(tiers[tiers.length - 1].min).toBe(hasTiersBelowOne ? 0 : 1);
      });

      it("has unique labels", () => {
        expect(new Set(tiers.map((t) => t.label)).size).toBe(tiers.length);
      });

      it("sizes the top tier to the supply target", () => {
        const target = config.supply?.target;
        if (!target || !topTierSizingApplies(registry.find((p) => p.slug === slug), config)) return;
        expect(tiers[0].min).toBeLessThanOrEqual(target * MAX_TOP_TIER_SHARE);
      });
    });
  }
});
