/**
 * Every consumer of the exchange list builds its exchange set through lib/exchangeSet.js: behavior tests
 * for the modules that export their set, a source guard for the CLI scripts that build it inside main().
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cosmosFlowAccounts, flowSetHash as cosmosSetHash } from "./cosmos/flowConfig.js";
import { encodeBech32 } from "./cosmos/bech32.js";
import { COSMOS_CHAIN_PRESETS } from "./cosmos/presets.js";
import { flowSetHash as hederaSetHash, hederaFlowAccounts } from "./hedera/flowConfig.js";
import { buildLedgerIndex } from "./ledger/config.js";
import { solanaFlowVenues } from "./solana/flowConfig.js";

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "hd-exchange-consumers-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const file = (name, doc) => {
  const full = path.join(dir, name);
  fs.writeFileSync(full, JSON.stringify(doc));
  return full;
};
/** A project listing `venue` and `custody` as exchange wallets; `category` labels the custody one. */
const project = (venue, custody, category) => ({
  slug: "demo",
  dataDir: "public/data/demo",
  config: {
    classification: {
      cexWallets: file("cex.json", { wallets: [{ address: venue, label: "Venue" }, { address: custody, label: "Custodian" }] }),
      exclusions: file("exclusions.json", { addresses: [], labels: category ? { [custody]: { category, name: "Custody" } } : {} }),
    },
  },
});

const cro = (i) => encodeBech32("cro", Uint8Array.from({ length: 20 }, (_, k) => (i * 29 + k) & 255));

describe.each([
  ["hedera", "0.0.5", "0.0.6", (p) => hederaFlowAccounts(p), hederaSetHash],
  ["cosmos", cro(1), cro(2), (p) => cosmosFlowAccounts(p, COSMOS_CHAIN_PRESETS["cronos-pos"]), cosmosSetHash],
])("%s flow accounts", (_vm, venue, custody, accountsOf, hash) => {
  it("leaves out a listed address labelled another category", () => {
    expect(accountsOf(project(venue, custody, "escrow"))).toEqual([{ id: venue, exchange: "Venue" }]);
  });

  it("keeps the set and its hash when no label claims a listed address", () => {
    const whole = [{ id: venue, exchange: "Venue" }, { id: custody, exchange: "Custodian" }];
    for (const category of [undefined, "cex"]) {
      const accounts = accountsOf(project(venue, custody, category));
      expect(accounts).toEqual(whole);
      expect(hash(accounts)).toBe(hash(whole));
    }
  });
});

describe("solana flow venues", () => {
  const venue = "So11111111111111111111111111111111111111112";
  const custody = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  const whole = [{ address: venue, exchange: "Venue" }, { address: custody, exchange: "Custodian" }];

  it("leaves out a listed address labelled another category and reports it as removed", () => {
    const venues = solanaFlowVenues(project(venue, custody, "escrow"), "solana");
    expect(venues.cexWallets).toEqual([whole[0]]);
    expect(venues.removedCexWallets).toEqual([custody]);
  });

  it("returns what it did before when no label claims a listed address", () => {
    expect(solanaFlowVenues(project(venue, custody), "solana")).toEqual({ cexWallets: whole, dexOwners: [], stakingAddresses: [] });
  });
});

describe("developer ledger venues", () => {
  const venue = `0x${"1".repeat(40)}`;
  const custody = `0x${"2".repeat(40)}`;
  const cexOf = (category) =>
    [...buildLedgerIndex({ venues: { useProjectCexList: true } }, { project: project(venue, custody, category), root: dir }).cex.keys()];

  it("takes only the effective exchange set from the project's list", () => {
    expect(cexOf("escrow")).toEqual([venue]);
    expect(cexOf(undefined)).toEqual([venue, custody]);
  });
});

const scripts = path.resolve(import.meta.dirname, "..");
/** Source with block comments and whole-line comments removed: a mention in prose is not a read. */
const code = (rel) =>
  fs
    .readFileSync(path.join(scripts, rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line))
    .join("\n");

const SPLIT = /const \{ wallets: exchangeWallets, removed \} = effectiveExchangeWallets\(/;
// script -> how the set it classifies with is built from the effective wallets.
const BUILT_FROM_EFFECTIVE = {
  "scan-exchange-flows.js": [SPLIT, /const cexSet = new Set\(\s*exchangeWallets\b/],
  "append-exchange-flows-from-cache.js": [SPLIT, /const cexSet = new Set\(\s*exchangeWallets\b/],
  "generate-tier-outflows.js": [SPLIT, /for \(const w of exchangeWallets\)[^}]*?cexSet\.add\(/],
  "backfill-treasury-cex-history.js": [SPLIT, /exchangeAddressMap\(\{ wallets: exchangeWallets \}\)/],
  "pull-cex-wallets.js": [SPLIT, /const cexWalletsPayload = \{ \.\.\.servedList, wallets: exchangeWallets \}/],
};

const READS_EXCHANGE_LIST = /["']cexWallets["']|classification\??\.cexWallets|loadCexAddressSet|config\/cex-wallets\.json|\bcexPath\b/;
// Files that name the exchange list without calling effectiveExchangeWallets, and why each may.
const EXEMPT = {
  "generate-wallet-flows.js": "the wallet-flows report ranks known wallets (the project registry, custody included) above the exchange list",
  "dump-wallet-transfers.js": "a counterparty's exclusion label is printed before the exchange list is consulted, so another category wins",
  "lib/walletFlowsProject.js": "passes the list path to the wallet-flows report",
  "lib/nonRetailSet.js": "the non-retail union: every listed address stays out of the retail tiers",
  "pull-holders-rpc.js": "the non-retail union, as lib/nonRetailSet.js",
  "reconcile-supply.js": "passes the list to reconciliation, which gives the exclusion label precedence itself",
  "lib/projects.js": "resolves the list's path",
  "workflow-paths.js": "file paths for workflows",
  "sync-cex-wallets-dune.js": "maintains the list",
  "detect-cex-candidates.js": "suggests additions to the list",
  "lib/goLive.js": "checks that the list file exists",
  "lib/onboardAnswers.js": "writes a new project's config",
  "lib/onboardRun.js": "onboarding message and file path",
  "scan-cosmos-flows.js": "log message; accounts come from lib/cosmos/flowConfig.js",
  "scan-hedera-flows.js": "log message; accounts come from lib/hedera/flowConfig.js",
};

const sources = fs
  .readdirSync(scripts, { recursive: true })
  .map((f) => f.split(path.sep).join("/"))
  .filter((f) => /\.(?:js|mjs|ts)$/.test(f) && !/\.(?:test|datacheck)\.[a-z]+$/.test(f));

describe("exchange list readers", () => {
  it.each(Object.entries(BUILT_FROM_EFFECTIVE))("%s classifies with the effective set", (rel, patterns) => {
    for (const pattern of patterns) expect(code(rel)).toMatch(pattern);
  });

  it("every other reader calls effectiveExchangeWallets or is exempt for a stated reason", () => {
    const offenders = sources.filter((f) => !EXEMPT[f] && READS_EXCHANGE_LIST.test(code(f)) && !/effectiveExchangeWallets\(/.test(code(f)));
    expect(offenders).toEqual([]);
  });

  it("keeps the exemptions honest: each still names the list", () => {
    for (const rel of Object.keys(EXEMPT)) expect(READS_EXCHANGE_LIST.test(code(rel)), rel).toBe(true);
  });
});
