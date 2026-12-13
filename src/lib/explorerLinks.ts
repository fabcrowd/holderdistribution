/**
 * Explorer link builders, vm-aware (Solana chain support design,
 * docs/superpowers/specs/2026-10-25-solana-chain-support-design.md).
 *
 * - EVM (default): `${explorer}/token/<addr>`, `${explorer}/address/<addr>`,
 *   `${explorer}/tx/<hash>`. Hex addresses are case-insensitive; token links
 *   keep the historical lowercasing where callers already did.
 * - Solana: Solscan by default (`/token/{address}`, `/account/{address}`,
 *   `/tx/{tx}`). Base58 is case-sensitive and is NEVER lowercased.
 * - `explorerTemplates` on a chain overrides either: `{address}` / `{tx}`
 *   placeholders, e.g. "https://explorer.solana.com/address/{address}".
 *
 * - Hedera: HashScan (`/token/{address}`, `/account/{address}`,
 *   `/transaction/{tx}`). Ids are `0.0.N` (not hex), never lowercased.
 *
 * - Cosmos: the chain sets its own explorer root (Mintscan for a bech32 chain, an EVM explorer for a hex one);
 *   links follow the EVM shape and ids are lowercased.
 *
 * Same defaults as scripts/lib/chainAdapters.js defaultExplorerTemplates(); src/lib/explorerProfilesDrift.test.ts keeps them in step.
 */
import explorerProfiles from "../../config/explorer-profiles.json";

export type ChainVm = "evm" | "solana" | "hedera" | "cosmos";
export type ExplorerKind = "token" | "address" | "tx";
export type ExplorerTemplates = Partial<Record<ExplorerKind, string>>;

export type ExplorerChain = {
  key: string;
  vm?: ChainVm;
  explorer?: string;
  explorerTemplates?: ExplorerTemplates;
};

type Profile = {
  chainKey?: string;
  root: string;
  rootFixed?: boolean;
  templates: Record<ExplorerKind, string>;
  keepsIdCase: boolean;
  addressPattern?: string;
  addressFallback?: boolean;
};
const DEFAULT_VM = explorerProfiles.defaultVm as ChainVm;
const PROFILES = explorerProfiles.profiles as Record<ChainVm, Profile>;
const profileOf = (chain: Pick<ExplorerChain, "key" | "vm"> | null | undefined): Profile => PROFILES[resolveChainVm(chain)];

/** chains[].vm, else the family whose profile names this chain key, else the profile default ("evm"). */
export const resolveChainVm = (chain: Pick<ExplorerChain, "key" | "vm"> | null | undefined): ChainVm => {
  if (chain?.vm && Object.prototype.hasOwnProperty.call(PROFILES, chain.vm)) return chain.vm;
  if (chain?.vm === undefined) {
    const implied = (Object.keys(PROFILES) as ChainVm[]).find((vm) => PROFILES[vm].chainKey === chain?.key);
    if (implied) return implied;
  }
  return DEFAULT_VM;
};

const trimRoot = (s: string | undefined) => (s ?? "").replace(/\/+$/, "");

/** The chain's explorer root: its own (unless the family fixes it), else the family default. */
export const explorerRoot = (chain: ExplorerChain): string => {
  const profile = profileOf(chain);
  return profile.rootFixed ? profile.root : trimRoot(chain.explorer) || profile.root;
};

/** The chain's link templates (family defaults, overridden by explorerTemplates). */
export const explorerTemplates = (chain: ExplorerChain): Record<ExplorerKind, string> => {
  const root = explorerRoot(chain);
  const defaults = Object.fromEntries(
    Object.entries(profileOf(chain).templates).map(([kind, t]) => [kind, t.split("{root}").join(root)]),
  ) as Record<ExplorerKind, string>;
  return { ...defaults, ...(chain.explorerTemplates ?? {}) } as Record<ExplorerKind, string>;
};

/** Hex lowercased; base58 (Solana) and Hedera ids kept exactly. */
export const normalizeAddressForChain = (chain: Pick<ExplorerChain, "key" | "vm">, address: string): string =>
  profileOf(chain).keepsIdCase ? address.trim() : address.trim().toLowerCase();

/**
 * Link for a token / address / tx on this chain. `lowercase` (EVM only) keeps
 * the historical lowercased token links byte-identical.
 */
export const chainExplorerLink = (
  chain: ExplorerChain,
  kind: ExplorerKind,
  id: string,
  { lowercase = false }: { lowercase?: boolean } = {},
): string => {
  const value = profileOf(chain).keepsIdCase ? id.trim() : lowercase ? id.trim().toLowerCase() : id;
  const t = explorerTemplates(chain)[kind];
  return t.split(kind === "tx" ? "{tx}" : "{address}").join(value);
};

/**
 * The chain an address belongs to, for rows that carry no chain of their own
 * (supply-reconciliation items). `preferredKey` (e.g. a staking contract's
 * configured chain) wins; otherwise the address shape picks the vm
 * (config/explorer-profiles.json: 0x hex = EVM, 0.0.N = Hedera, else Solana) and, among that vm's chains,
 * the origin chain, else the first.
 */
export const chainForAddress = <C extends ExplorerChain & { origin?: boolean }>(
  chains: readonly C[],
  address: string,
  preferredKey?: string,
): C | undefined => {
  const preferred = preferredKey ? chains.find((c) => c.key === preferredKey) : undefined;
  if (preferred) return preferred;
  const a = address.trim();
  const vms = Object.keys(PROFILES) as ChainVm[];
  const vm =
    vms.find((v) => PROFILES[v].addressPattern && new RegExp(PROFILES[v].addressPattern!).test(a)) ??
    vms.find((v) => PROFILES[v].addressFallback) ??
    DEFAULT_VM;
  const ofVm = chains.filter((c) => resolveChainVm(c) === vm);
  const pool = ofVm.length ? ofVm : chains;
  return pool.find((c) => c.origin) ?? pool[0];
};
