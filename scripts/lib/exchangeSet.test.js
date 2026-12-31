import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { effectiveExchangeWallets, projectExchangeLabels, removedExchangeNote } from "./exchangeSet.js";
import { loadRegistry, projectClassificationPath, resolveProject } from "./projects.js";
import { projectExclusions } from "../reconcile-supply.js";

const repo = path.resolve(import.meta.dirname, "..", "..");
const EVM = "0xAbCdEf0000000000000000000000000000000001";
const BASE58 = "HJqK7re4GDSm4roQQS2iSLt5p7Gyb9MHBy9dHJw9obUp";

describe("effectiveExchangeWallets", () => {
  const wallets = [{ address: "0x1", label: "A" }, { address: EVM, label: "Custody" }, { address: "0x2", label: "B" }, { address: "0x3" }];

  it("drops an address labelled with another category and keeps cex-labelled and unlabelled ones in order", () => {
    const labels = { [EVM.toLowerCase()]: { category: "escrow" }, "0x2": { category: "cex" }, "0x3": { name: "no category" } };
    const { wallets: kept, removed } = effectiveExchangeWallets(wallets, labels);
    expect(kept).toEqual([wallets[0], wallets[2], wallets[3]]);
    expect(removed).toEqual([{ address: EVM.toLowerCase(), category: "escrow", wallet: wallets[1] }]);
    expect(removedExchangeNote(removed)).toBe(`1 exchange-list wallets carry another label and are not counted as exchanges: ${EVM.toLowerCase()} (escrow)`);
  });

  it("returns the same entries when nothing is removed", () => {
    const result = effectiveExchangeWallets(wallets, {});
    expect(result.wallets).toEqual(wallets);
    expect(result.removed).toEqual([]);
    expect(removedExchangeNote(result.removed)).toBeNull();
    expect(effectiveExchangeWallets(undefined, undefined).wallets).toEqual([]);
  });

  it("matches non-EVM addresses case-sensitively, as reconciliation does", () => {
    const list = [{ address: BASE58 }];
    expect(effectiveExchangeWallets(list, { [BASE58]: { category: "team" } }).wallets).toEqual([]);
    expect(effectiveExchangeWallets(list, { [BASE58.toLowerCase()]: { category: "team" } }).wallets).toEqual(list);
  });
});

/** The committed list of a project next to its effective form, loaded as the pipeline scripts load them. */
const realSets = (slug) => {
  const project = resolveProject(slug, repo);
  const file = projectClassificationPath(project, "cexWallets", repo);
  const listed = file ? JSON.parse(fs.readFileSync(file, "utf8")).wallets : [];
  return { listed, ...effectiveExchangeWallets(listed, projectExchangeLabels(project, { root: repo })) };
};

describe("committed config", () => {
  const registered = loadRegistry(repo).map((p) => p.slug);
  // The coins registered when the rule was added; only the default coin has an overlap.
  const [overlapping, ...unchanged] = ["tel", "zebec-network", "ondo", "hedera", "kava", "vvs-finance"];

  it.each(unchanged.filter((slug) => registered.includes(slug)))("%s: the effective exchange list is the list itself, same order", (slug) => {
    const { listed, wallets, removed } = realSets(slug);
    expect(removed).toEqual([]);
    expect(wallets).toEqual(listed);
  });

  it.each(registered)("%s: the labels are the ones supply reconciliation builds", (slug) => {
    const project = resolveProject(slug, repo);
    const file = projectClassificationPath(project, "exclusions", repo);
    const exclusions = file ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
    expect(projectExchangeLabels(project, { root: repo, snapshot: null })).toEqual(projectExclusions(project, exclusions, null).labels ?? {});
  });

  it("the overlapping coin loses exactly the wallets that carry a non-cex label", () => {
    const { listed, wallets, removed } = realSets(overlapping);
    const project = resolveProject(overlapping, repo);
    const { labels } = JSON.parse(fs.readFileSync(projectClassificationPath(project, "exclusions", repo), "utf8"));
    const labelledOtherwise = listed.filter((w) => {
      const category = labels[w.address.trim().toLowerCase()]?.category;
      return category && category !== "cex";
    });
    expect(labelledOtherwise.length).toBeGreaterThanOrEqual(1);
    expect(removed.map((r) => r.wallet)).toEqual(labelledOtherwise);
    expect(wallets).toHaveLength(listed.length - labelledOtherwise.length);
  });
});
