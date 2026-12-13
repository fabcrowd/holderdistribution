/**
 * Pure helpers for CEX wallet lists sourced from Dune (`cex.addresses`) or the
 * public Dune spellbook model that backs it.
 *
 * Address handling is VM-aware: EVM rows keep the historical behaviour
 * (0x-hex only, lowercased), the behaviour existing EVM projects already rely on;
 * Solana rows are base58 public keys kept EXACTLY as written (case-sensitive,
 * never lowercased) — lowercasing a base58 key turns it into a different key.
 */
import { normalizeAddressForVm } from "./address.js";
import { assertChainVm, CHAIN_VMS, resolveChainVm } from "./chainVms.js";

/**
 * Spellbook models for CEX labels (what Dune serves as cex_<chain>.addresses / cex.addresses), one record per wired VM:
 * the raw model URL and the floor on parsed rows (fewer means the file format changed, not that the list shrank).
 * The EVM list is chain-agnostic: no blockchain column, addresses are valid across EVM chains.
 * evm floor: the list holds ~5,000 rows. solana floor: 56 = half of the 112 entries parsed in the last committed
 * data/zebec-network/cex-dune-candidates.json (labelledAddresses).
 */
export const SPELLBOOK_CEX_MODELS = {
  evm: {
    url: "https://raw.githubusercontent.com/duneanalytics/spellbook/main/dbt_subprojects/hourly_spellbook/models/_sector/cex/addresses/chains/cex_evms_addresses.sql",
    minRows: 1000,
  },
  solana: {
    url: "https://raw.githubusercontent.com/duneanalytics/spellbook/main/dbt_subprojects/hourly_spellbook/models/_sector/cex/addresses/chains/solana/cex_solana_addresses.sql",
    minRows: 56,
  },
};

/**
 * Dune's per-chain spellbook CEX model (`cex_<name>.addresses`, under
 * models/_sector/cex/addresses/chains/<name>/) by this repo's chain key, checked
 * 2026-12-13. Every one is derived from the single chain-agnostic static list above
 * (cex_evms_addresses), so the row floor is the same for every covered chain. A chain
 * with no entry (cronos) has no Dune CEX labels at all: the EVM list would parse fine
 * and still say nothing about it, so a project on it must keep its CEX list by hand
 * (`pipeline.cexSource: "list"`) instead of passing the sync silently.
 */
export const SPELLBOOK_EVM_CHAIN_NAMES = Object.freeze({
  ethereum: "ethereum",
  polygon: "polygon",
  base: "base",
  arbitrum: "arbitrum",
  optimism: "optimism",
  bsc: "bnb",
  avalanche: "avalanche_c",
});

/**
 * Checks that every EVM chain a project maps has a spellbook CEX model.
 * Returns { uncovered, ownerList }; throws when a chain has none and the project does
 * not declare its CEX list owner-maintained (`cexSource === "list"`).
 */
export function checkSpellbookChainCoverage(chainKeys, cexSource = undefined) {
  const uncovered = (chainKeys ?? []).filter((k) => !Object.hasOwn(SPELLBOOK_EVM_CHAIN_NAMES, k));
  if (uncovered.length === 0) return { uncovered, ownerList: false };
  if (cexSource === "list" || cexSource === "none") return { uncovered, ownerList: true };
  throw new Error(
    `no Dune spellbook CEX model for EVM chain(s) ${uncovered.join(", ")} (modelled: ${Object.keys(SPELLBOOK_EVM_CHAIN_NAMES).join(", ")}); ` +
      'the sync would pass with zero rows for them. Set "pipeline": { "cexSource": "list" } in the project config and keep the CEX list in the answers file.',
  );
}

/** Model URL per wired VM (derived from SPELLBOOK_CEX_MODELS). */
export const SPELLBOOK_CEX_SQL_URLS = Object.fromEntries(Object.entries(SPELLBOOK_CEX_MODELS).map(([vm, m]) => [vm, m.url]));

/** True when the VM has a spellbook CEX model wired; a VM without one has an owner-maintained CEX list. */
export function hasSpellbookModel(vm) {
  return Object.hasOwn(SPELLBOOK_CEX_MODELS, vm);
}

/** Spellbook model URL for a VM; throws a clear error naming the VM when none is wired. */
export function spellbookUrlForVm(vm) {
  if (!hasSpellbookModel(vm)) throw new Error(`no spellbook CEX model wired for vm "${vm}" (wired: ${Object.keys(SPELLBOOK_CEX_MODELS).join(", ")}).`);
  return SPELLBOOK_CEX_MODELS[vm].url;
}

/** Row floor for a VM's spellbook list; throws like spellbookUrlForVm when none is wired. */
export function spellbookMinRowsForVm(vm) {
  spellbookUrlForVm(vm);
  return SPELLBOOK_CEX_MODELS[vm].minRows;
}

/**
 * The single vm every chain the project maps shares (its CEX list model);
 * "evm" for a project with no chains or a mix of vms (any EVM project).
 * An unknown vm throws.
 */
export function cexVmForProject(project) {
  const chains = project?.config?.chains;
  if (!Array.isArray(chains) || chains.length === 0) return "evm";
  const vms = new Set(chains.map((c) => assertChainVm(resolveChainVm(c))));
  return vms.size === 1 ? [...vms][0] : "evm";
}

const pick = (row, keys) => {
  for (const k of keys) if (row?.[k] != null && row[k] !== "") return row[k];
  return null;
};

/**
 * One Dune row -> { address, label, walletName } for `vm`, or null.
 * A `blockchain` column (as in cex.addresses) must match the vm's own name on a
 * non-EVM path; the EVM path takes anything that is not another vm's name.
 */
export function extractCexRow(row, vm = "evm") {
  assertChainVm(vm);
  const chain = row?.blockchain != null ? String(row.blockchain).trim().toLowerCase() : null;
  if (chain) {
    // A non-EVM vm only takes rows tagged with its own name; the EVM path takes any chain that is not another vm's.
    if (vm !== "evm" && chain !== vm) return null;
    if (vm === "evm" && CHAIN_VMS.includes(chain) && chain !== "evm") return null;
  }
  const address = normalizeAddressForVm(vm, pick(row, ["address", "wallet_address", "wallet", "addr"]));
  if (!address) return null;
  const label = pick(row, ["label", "cex_name", "exchange", "entity", "name", "project"]) ?? "Unknown";
  const walletName = pick(row, ["wallet_name", "walletName", "distinct_name", "name_tag", "tag"]) ?? label;
  return { address, label: String(label).trim(), walletName: String(walletName).trim() };
}

/** All valid rows for `vm`, one entry per address (first label wins). */
export function parseDuneCexRows(rows, vm = "evm") {
  const byAddress = new Map();
  for (const row of rows ?? []) {
    const e = extractCexRow(row, vm);
    if (e && !byAddress.has(e.address)) byAddress.set(e.address, e);
  }
  return [...byAddress.values()];
}

const SQL_STR = "'((?:[^']|'')*)'";
const SPELLBOOK_ROW_RE = new RegExp(
  `\\(\\s*${SQL_STR}\\s*,\\s*${SQL_STR}\\s*,\\s*${SQL_STR}\\s*,\\s*${SQL_STR}\\s*,\\s*${SQL_STR}\\s*,\\s*date\\s*${SQL_STR}\\s*\\)`,
  "g",
);
const unq = (s) => s.replace(/''/g, "'");

/**
 * Parses the static `VALUES (...)` rows of a spellbook cex_<chain>_addresses
 * model into Dune-shaped rows (blockchain, address, cex_name, distinct_name,
 * added_by, added_date).
 */
export function parseSpellbookCexSql(sql) {
  const rows = [];
  for (const m of String(sql ?? "").matchAll(SPELLBOOK_ROW_RE)) {
    rows.push({
      blockchain: unq(m[1]),
      address: unq(m[2]),
      cex_name: unq(m[3]),
      distinct_name: unq(m[4]),
      added_by: unq(m[5]),
      added_date: unq(m[6]),
    });
  }
  return rows;
}

const SPELLBOOK_EVM_ROW_RE = new RegExp(`\\(\\s*(0x[0-9a-fA-F]{40})\\s*,\\s*${SQL_STR}\\s*,\\s*${SQL_STR}`, "g");

/**
 * Parses the static rows of the spellbook cex_evms_addresses model
 * (`(0x…, 'Binance', 'Binance 1', 'hildobby', date '…')`, unquoted address, no
 * blockchain column) into Dune-shaped rows { address, cex_name, distinct_name }.
 * Comment lines and malformed rows are skipped; addresses are lowercased.
 */
export function parseSpellbookEvmCexSql(sql) {
  const rows = [];
  for (const m of String(sql ?? "").matchAll(SPELLBOOK_EVM_ROW_RE)) {
    rows.push({ address: m[1].toLowerCase(), cex_name: unq(m[2]), distinct_name: unq(m[3]) });
  }
  return rows;
}

/**
 * Additions-only merge of parsed CEX `entries` into `existingWallets`.
 * Existing entries are untouched except that an "Unknown" label is repaired
 * from a labelled entry. Returns { wallets, additions, repaired }; never mutates inputs.
 */
export function mergeCexAdditions(existingWallets, entries, normalize) {
  const existing = existingWallets ?? [];
  const existingAddresses = new Set(existing.map((w) => normalize(w.address)).filter(Boolean));
  const byAddress = new Map((entries ?? []).map((e) => [e.address, e]));
  let repaired = 0;
  const repairedWallets = existing.map((w) => {
    if (w.label !== "Unknown") return w;
    const norm = normalize(w.address);
    const fresh = norm ? byAddress.get(norm) : null;
    if (fresh && fresh.label !== "Unknown") {
      repaired++;
      return { ...w, label: fresh.label, walletName: fresh.walletName };
    }
    return w;
  });
  const additions = (entries ?? []).filter((e) => !existingAddresses.has(e.address));
  return { wallets: [...repairedWallets, ...additions], additions, repaired };
}

/**
 * Labelled CEX entries that actually hold the token in `holderWallets`
 * (exact-key match — case-sensitive for base58). Sorted by balance desc.
 */
export function intersectCexWithHolders(entries, holderWallets, { totalSupply = null } = {}) {
  const ranked = [...(holderWallets ?? [])]
    .map((w) => ({ address: w?.address, balance: Number(w?.total_telcoin_balance ?? w?.totalBalance ?? 0) }))
    .filter((w) => typeof w.address === "string")
    .sort((a, b) => b.balance - a.balance);
  const byAddress = new Map(ranked.map((w, i) => [w.address, { balance: w.balance, rank: i + 1 }]));
  const out = [];
  for (const e of entries ?? []) {
    const h = byAddress.get(e.address);
    if (!h) continue;
    const row = { ...e, balance: h.balance, holderRank: h.rank };
    if (Number(totalSupply) > 0) row.pctOfSupply = Number(((h.balance / Number(totalSupply)) * 100).toFixed(4));
    out.push(row);
  }
  return out.sort((a, b) => b.balance - a.balance);
}
