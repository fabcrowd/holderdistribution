/**
 * One exchange set for every consumer that classifies exchange flows or sums exchange balances: the
 * project's exchange list minus the addresses whose exclusion label names another category (for
 * example `escrow`). Supply reconciliation already gives that label precedence over the list
 * (reconcileSupply.js), so without this the same wallet is exchange balance in one feed and not in
 * another. It does not change who is a retail holder: a removed wallet stays on the non-retail union.
 */
import fs from "node:fs";
import { normalizeAnyAddress } from "./address.js";
import { projectClassificationPath, projectRoleAddresses, ROLE_SUPPLY_CATEGORIES } from "./projects.js";
import { mergeRoleExclusions } from "./reconcileSupply.js";

/**
 * Splits an exchange list by the labels reconciliation uses. Input order is kept and entries are
 * returned as given. An entry is removed only when its label has a category other than `cex`.
 *
 * @param {Array<{address?: string}>} exchangeWallets
 * @param {Record<string, {category?: string}>} exclusionLabels keyed by normalized address
 * @returns {{ wallets: object[], removed: Array<{address: string, category: string, wallet: object}> }}
 */
export function effectiveExchangeWallets(exchangeWallets, exclusionLabels) {
  const wallets = [];
  const removed = [];
  for (const wallet of exchangeWallets ?? []) {
    const address = normalizeAnyAddress(wallet?.address);
    const category = exclusionLabels?.[address]?.category;
    if (category && category !== "cex") removed.push({ address, category, wallet });
    else wallets.push(wallet);
  }
  return { wallets, removed };
}

const readOptionalJson = (file) => {
  if (!file) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
};

/**
 * The labelled map reconciliation builds for a project: the exclusions file, plus contracts{} roles on
 * generic projects (mergeRoleExclusions, under the same condition as projectExclusions() in
 * scripts/reconcile-supply.js; that script is not imported because vite.config.ts bundles this module's
 * importers and cannot bundle a CLI with a #! line. exchangeSet.test.js holds the two equal).
 * `snapshot` (the project's holder snapshot, from a caller that already holds it) supplies
 * tokenAccountOwnersByChain, so the owner of a role token account carries the role's label.
 */
export function projectExchangeLabels(project, { root = process.cwd(), snapshot = null } = {}) {
  const exclusions = readOptionalJson(projectClassificationPath(project, "exclusions", root)) ?? {};
  if (project.config?.supply?.generationsSumOneToOne === true) return exclusions.labels ?? {};
  const roles = projectRoleAddresses(project.config);
  return mergeRoleExclusions(exclusions, roles, ROLE_SUPPLY_CATEGORIES, snapshot?.tokenAccountOwnersByChain ?? {}).labels ?? {};
}

/** One log line for the removed entries, or null when there are none. */
export const removedExchangeNote = (removed) =>
  removed.length
    ? `${removed.length} exchange-list wallets carry another label and are not counted as exchanges: ` +
      removed.map((r) => `${r.address} (${r.category})`).join(", ")
    : null;
