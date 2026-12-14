import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { applyAnswers, readProjectFiles, validateAnswers } from "./onboardAnswers.js";
import { developerGroups, resolveDeveloperHoldings } from "../../src/lib/supplyBreakdown";

const repo = path.resolve(import.meta.dirname, "../..");
const answersPath = path.join(repo, "config/projects/kava/onboarding.answers.json");
const kavaAnswers = () => validateAnswers(JSON.parse(fs.readFileSync(answersPath, "utf8"))).answers;
const kavaFiles = () => readProjectFiles(repo, "kava");

const ORIGIN = "kava1yjj0hv0uaxucrjlua27h92nt9nf72084xjqy60";
const SWAP = "kava1mfru9azs5nua2wxcd4sq64g5nt7nn4n8s2w8cu";
const WKAVA = "kava1epk8crhm66jfkd0gw9x97kwenhsf5gjmwk84s8";
const LIVE = ["tel", "ondo", "zebec-network", "hedera"];

/** The scaffold as it was before the answers' labels, escrow group and swap override: module labels only, no answers labels. */
function preFixFiles() {
  const files = kavaFiles();
  const ex = files["config/projects/kava/exclusions.json"];
  for (const [a, l] of Object.entries(ex.labels)) if (l.fromAnswers) delete ex.labels[a];
  ex.addresses = ex.addresses.filter((a) => ex.labels[a]);
  ex.labels[SWAP] = { category: "escrow", name: "Kava Swap pool funds (swap module)", evidenceTier: "contract-analysis", confidence: "confirmed", note: 'Module account "swap": address = first 20 bytes of sha256("swap"), classified by the chain\'s rules (escrow).' };
  const cfg = files["config/projects/kava.json"];
  cfg.supply.developerHoldings.subcategories = cfg.supply.developerHoldings.subcategories.filter((s) => s.category !== "escrow");
  return files;
}
const apply = (files) => applyAnswers(files, kavaAnswers(), { slug: "kava" });
const EX = "config/projects/kava/exclusions.json";
const CFG = "config/projects/kava.json";

describe("answers labels name the Supply tab rows", () => {
  it("an answers wallet and a dex pool carry their label as the exclusions name, not <class>-<last8>", () => {
    const labels = apply(preFixFiles())[EX].labels;
    expect(labels[ORIGIN]).toMatchObject({ category: "treasury", name: "Kava Origin Foundation", fromAnswers: "wallets" });
    expect(labels[WKAVA]).toMatchObject({ category: "dex", name: "WKAVA (wrapped KAVA)", fromAnswers: "dex" });
  });

  it("a hand-written name is kept; a hand label still named by the auto placeholder is renamed", () => {
    const files = preFixFiles();
    const labels = files[EX].labels;
    labels[ORIGIN] = { category: "treasury", name: "Hand-written name", evidenceTier: "owner-supplied", confidence: "high" };
    labels[WKAVA] = { category: "dex", name: "dex-jmwk84s8", evidenceTier: "owner-supplied", confidence: "high" };
    const out = apply(files)[EX].labels;
    expect(out[ORIGIN].name).toBe("Hand-written name");
    expect(out[ORIGIN].fromAnswers).toBeUndefined();
    expect(out[WKAVA].name).toBe("WKAVA (wrapped KAVA)");
  });
});

describe("developerHoldings covers every project-held category", () => {
  it("adds escrow with the Cosmos label, and Escrow shows its balance on the chart", () => {
    const cfg = apply(preFixFiles())[CFG];
    const subs = cfg.supply.developerHoldings.subcategories;
    expect(subs.map((s) => s.category)).toEqual(["treasury", "escrow"]);
    expect(subs.find((s) => s.category === "escrow").label).toBe("Escrow (funds held by chain modules)");
    const groups = developerGroups({ treasury: 100, escrow: 5_350_000 }, resolveDeveloperHoldings(cfg.supply.developerHoldings));
    expect(groups.find((g) => g.category === "escrow")?.amount).toBe(5_350_000);
  });

  it("does not add retail, cex or dex, and does not duplicate a group the config already has", () => {
    const files = preFixFiles();
    files[EX].labels.kava1cexxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx = { category: "cex", name: "Some exchange" };
    const subs = apply(files)[CFG].supply.developerHoldings.subcategories.map((s) => s.category);
    expect(subs).toEqual(["treasury", "escrow"]);
    expect(apply(apply(files))[CFG].supply.developerHoldings.subcategories).toHaveLength(2);
  });
});

describe("an answers class beats the chain module rule", () => {
  it("the Kava Swap module, listed under dex.pools, is a dex label (not escrow); other modules keep their class", () => {
    const labels = apply(preFixFiles())[EX].labels;
    expect(labels[SWAP]).toMatchObject({ category: "dex", name: "Kava Swap module", fromAnswers: "dex" });
    expect(labels.kava1gggszchqvw2l65my03mak6q5qfhz9cn2g0px29.category).toBe("escrow");
  });
});

describe("live coins are untouched", () => {
  it("kava's committed files are a fixed point of the new code", () => {
    const files = kavaFiles();
    expect(apply(files)).toEqual({ ...files, "config/projects/kava/onboarding.answers.json": expect.anything() });
  });

  it("tel, ondo, zebec-network and hedera have no onboarding.answers.json, so no scaffold re-applies answers to them", () => {
    // applyAnswers only runs for a slug whose answers file is passed (onboard.js / add-project --answers); the new label and
    // developerHoldings code lives inside it and nowhere else, so these coins' configs and exclusions cannot be reached.
    for (const slug of LIVE) expect(fs.existsSync(path.join(repo, `config/projects/${slug}/onboarding.answers.json`)), slug).toBe(false);
  });
});
