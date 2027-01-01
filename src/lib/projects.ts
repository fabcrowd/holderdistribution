/**
 * Multi-token project registry for the browser.
 *
 * holderdistribution.com maps any number of tokens with the same Holders /
 * Distribution / Supply terminal. config/projects.json lists them; per-project
 * detail (chains, contracts, supply target, labels) lives in
 * config/projects/<slug>.json. Adding a project is "add both files + its
 * feeds under public/data/<slug>/"; see docs/MULTI-TOKEN.md.
 */
import registry from "../../config/projects.json";
import { chainExplorerLink, explorerRoot, type ChainVm, type ExplorerTemplates } from "./explorerLinks";
import { COMPACT_TARGET_LABEL, formatCompact } from "./format";

export type ProjectEntry = {
  slug: string;
  name: string;
  ticker: string;
  default?: boolean;
  /** Still onboarding: the pipeline runs it and /<slug> renders, but the landing page and sitemap omit it until it goes live. */
  onboarding?: boolean;
};

export type ProjectChain = {
  key: string;
  name: string;
  /** Compact badge label (e.g. "ETH"); falls back to the upper-cased key. */
  shortName?: string;
  /** EVM only (a Solana chain has none; validation rejects it there). */
  chainId?: number;
  /** Adapter: "evm" (default) or "solana". A chain keyed "solana" without vm is Solana. */
  vm?: ChainVm;
  /** Solana only: "mainnet-beta" (the only supported cluster). */
  cluster?: "mainnet-beta";
  /** How this chain's supply nets into the project total (default "native"). */
  bridge?: "native" | "lock-mint" | "burn-mint";
  /** Pipeline: the supply-origin chain (bridged copies elsewhere are mirrors). */
  origin?: boolean;
  /** Native staking marker (e.g. "cosmos": delegation moves balances to delegators; no staking contract). */
  staking?: string;
  /** Pipeline: first block the base-token scan starts from (EVM only). */
  fromBlock?: number;
  /** Explorer root. Optional on Solana (defaults to Solscan). */
  explorer?: string;
  /** Link overrides with {address} / {tx} placeholders (src/lib/explorerLinks.ts). */
  explorerTemplates?: ExplorerTemplates;
  /** Absent when the project is the chain's native coin (HBAR): there is no token contract. */
  tokens?: Array<{
    generation?: string;
    address: string;
    decimals?: number;
    status?: string;
    /** EVM only. */
    deployBlock?: number;
    /** Solana only: "spl-token" | "token-2022". */
    program?: "spl-token" | "token-2022";
    symbol?: string;
  }>;
  contracts?: Record<string, { address: string; role: string }>;
  /** Pipeline RPC wiring (scripts/lib/rpc.js configureProjectRpc): key-pool env prefix + keyless public fallbacks. */
  rpc?: { envPrefix?: string; publicUrls?: string[] };
};

export type ProjectConfig = ProjectEntry & {
  description?: string;
  /** Cached CoinGecko coin image, served from public/tokens/ (e.g. "/tokens/tel.png"). Never a remote URL (CSP img-src is 'self'). */
  image?: string;
  links?: Record<string, string>;
  data?: { legacyRoot?: boolean; dir?: string };
  /** Opt-in UI panels. Absent = off, so a new project never inherits another token's panels. */
  capabilities?: {
    /** Council-wallet sales journal (src/components/TelDispositionLedger.tsx). */
    dispositionLedger?: boolean;
    /** Gated Developer wallets tab (src/components/projectWallets/ProjectWalletsView.tsx; data/<slug>/ledger, docs/LEDGER.md). */
    projectWallets?: boolean;
  };
  supply?: {
    /** reconcile-supply: keep the traced CoinGecko snapshot when the live read is missing (TEL only). */
    coingeckoSnapshotFallback?: boolean;
    /** reconcile-supply: upgraded-generation accounting (legacy retired into `generation`). Absent = none. */
    upgrade?: { generation?: string };
    target?: number;
    targetLabel?: string;
    generationsSumOneToOne?: boolean;
    note?: string;
    /**
     * Circulating-supply definition: reconciliation category keys held out of
     * circulating (reconcile-supply and the Supply view copy both read this).
     * Absent = ["treasury","council"]. Label-level nonCirculatingOverride is
     * applied on top regardless.
     */
    circulating?: { subtract?: string[] };
    /** CoinGecko coin id. reconcile-supply fetches this coin's circulating supply. */
    coingeckoId?: string;
    /**
     * Supply view: which reconciliation categories make up the one
     * "Developer holdings" bucket (held by the project's creators, not public
     * hands), and the sub-category label shown for each. Absent = the generic
     * default list in src/lib/supplyBreakdown.ts. Display-only: says nothing
     * about circulating supply.
     */
    developerHoldings?: { subcategories: Array<{ category: string; label: string }> };
    /** Network outside the counted chains that tokens can be bridged in from; named under the supply chart. */
    bridgedInFrom?: string;
    /** Supply view: labelled addresses whose tokens (above any nonCirculatingOverride) belong to a private holder. Display-only. */
    privateHoldings?: { addresses: string[]; projectEscrowLabel: string };
  };
  /**
   * Holder-tier settings (src/lib/holderTiers.ts / scripts/lib/holderTiers.js):
   * retail + mega thresholds, Wallet Holdings balance ranges, Distribution
   * tiers (join keys) and top-N concentration sizes. Omitted fields fall back
   * to config/holder-tiers.default.json (TEL's values).
   */
  holders?: import("@/lib/holderTiers").HolderTiersRaw;
  chains: ProjectChain[];
  /** `kind`: "stakeChanged" (StakeChanged events + stakedBy()) or "receiptModule" (ERC-20 receipt module). */
  staking?: Array<{ chain: string; address: string; name: string; token?: string; kind?: string; deployBlock?: number }>;
  /** Pipeline wiring: `chainsConfig` = repo path of a config/chains.json-shaped map (else derived from `chains`). */
  pipeline?: { chainsConfig?: string };
  classification?: Record<string, string>;
  /** Feed-health overrides (scripts/lib/feedHealth.js). `placeholder: true` marks an intentionally empty feed. */
  health?: { feeds?: Record<string, { placeholder?: boolean }> };
  gated?: {
    forensics?: boolean;
    /** Mount the gated "Stablecoin outflow analysis" panel on the History tab. Explicit opt-in: shown only when true (src/components/AssociationFlowAnalysis.tsx). */
    associationFlows?: boolean;
  };
  /** Pipeline treasury-history categories (append-treasury-history); the History chart orders its lines by developerHoldings, then these. */
  treasury?: { categories?: string[] };
  /**
   * Project-specific copy. `glossary` overrides the generic template for a
   * term id (src/lib/glossary.ts); strings may use {ticker}/{name}/{chains}/{supply}.
   */
  copy?: {
    glossary?: Record<string, { term?: string; definition?: string }>;
    /** Widget string overrides by id (src/lib/projectCopy.ts copyText). */
    text?: Record<string, string>;
    /**
     * Methodology hover-card overrides by section (src/lib/methodology.ts).
     * Link hrefs may use {token:<chain>:<generation>} and {explorer:<chain>}.
     */
    methodology?: Record<string, { how?: string; verify?: string; links?: Array<{ label: string; href: string }> }>;
  };
};

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

// vitest's on-disk module cache only skips files containing the exact text `import.meta.glob(`.
// A type argument hides that text, so the cached module kept the old config set after a token was added.
const configModules: Record<string, ProjectConfig> = import.meta.glob("../../config/projects/*.json", {
  eager: true,
  import: "default",
});

const CONFIGS: Record<string, ProjectConfig> = Object.fromEntries(
  Object.entries(configModules).map(([file, cfg]) => [file.replace(/^.*\/([^/]+)\.json$/, "$1"), cfg]),
);

/** Registered projects whose config file exists, in registry order. */
export const PROJECTS: readonly ProjectEntry[] = (registry.projects as ProjectEntry[]).filter(
  (p) => SLUG_RE.test(p.slug) && CONFIGS[p.slug],
);

/** Projects shown on the landing page: every registered project except those still onboarding. */
export const LISTED_PROJECTS: readonly ProjectEntry[] = PROJECTS.filter((p) => p.onboarding !== true);

const registryDefaultSlug = (PROJECTS.find((p) => p.default) ?? PROJECTS[0])?.slug;
if (!registryDefaultSlug) throw new Error("config/projects.json lists no usable project, so there is no default project");
export const DEFAULT_PROJECT_SLUG: string = registryDefaultSlug;

export const isProjectSlug = (v: unknown): v is string =>
  typeof v === "string" && PROJECTS.some((p) => p.slug === v);

export const getProject = (slug: string): ProjectConfig => {
  const entry = PROJECTS.find((p) => p.slug === slug) ?? PROJECTS.find((p) => p.slug === DEFAULT_PROJECT_SLUG)!;
  // Registry wins for the identity fields so landing cards and pages agree.
  return { ...CONFIGS[entry.slug], ...entry };
};

/** "100B" style label for the supply target, from config or derived. */
export const supplyTargetLabel = (p: Pick<ProjectConfig, "supply">): string | null => {
  if (p.supply?.targetLabel) return p.supply.targetLabel;
  const t = p.supply?.target;
  if (!t || !Number.isFinite(t)) return null;
  if (t >= 1e6) return formatCompact(t, COMPACT_TARGET_LABEL);
  return t.toLocaleString("en-US");
};

/** Legacy query param (`/?token=<slug>`), read only by lib/tokenRoutes legacyRedirect(). */
export const TOKEN_PARAM = "token";

export type ProjectChainMeta = { key: string; label: string; explorerUrl: string; tokenUrl: string };

/**
 * Display metadata for each chain a project declares, in declaration order:
 * label, explorer root and the canonical token's explorer page (status
 * "canonical", else the last token listed). TEL resolves to exactly the old
 * hard-coded Ethereum / Polygon / Base entries (projects.test.ts).
 */
export const projectChainMeta = (project: Pick<ProjectConfig, "chains">): ProjectChainMeta[] =>
  (project.chains ?? []).map((c) => {
    const explorer = (c.explorer ?? "").replace(/\/+$/, "");
    const tokens = c.tokens ?? [];
    const canonical = tokens.find((t) => t.status === "canonical") ?? tokens[tokens.length - 1];
    return {
      key: c.key,
      label: c.name,
      explorerUrl: explorerRoot(c) || explorer,
      // EVM: `${explorer}/token/<lowercased>` exactly as before; Solana: Solscan
      // (or explorerTemplates), base58 case kept.
      tokenUrl: canonical ? chainExplorerLink(c, "token", canonical.address, { lowercase: true }) : explorer,
    };
  });
