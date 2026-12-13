import { describe, expect, it } from "vitest";
import {
  chainExplorerLink,
  chainForAddress,
  explorerRoot,
  explorerTemplates,
  normalizeAddressForChain,
  resolveChainVm,
  type ExplorerChain,
  type ExplorerKind,
} from "@/lib/explorerLinks";
import { PROJECTS, getProject, projectChainMeta, type ProjectChain } from "@/lib/projects";

/* The pre-profile implementation of src/lib/explorerLinks.ts (vm branches in code), copied verbatim
 * as the oracle. The data-driven version must return exactly what this returns. */
type OldVm = "evm" | "solana" | "hedera";
const OLD_SOLSCAN = "https://solscan.io";
const OLD_HASHSCAN = "https://hashscan.io/mainnet";
const oldVm = (chain: Pick<ExplorerChain, "key" | "vm"> | null | undefined): OldVm => {
  if (chain?.vm === "hedera") return "hedera";
  return chain?.vm === "solana" || (chain?.vm === undefined && chain?.key === "solana") ? "solana" : "evm";
};
const oldKeepsCase = (vm: OldVm) => vm !== "evm";
const oldTrim = (s: string | undefined) => (s ?? "").replace(/\/+$/, "");
const oldTemplates = (chain: ExplorerChain) => {
  const vm = oldVm(chain);
  const root = vm === "hedera" ? OLD_HASHSCAN : oldTrim(chain.explorer) || (vm === "solana" ? OLD_SOLSCAN : "");
  const defaults =
    vm === "solana"
      ? { token: `${root}/token/{address}`, address: `${root}/account/{address}`, tx: `${root}/tx/{tx}` }
      : vm === "hedera"
        ? { token: `${root}/token/{address}`, address: `${root}/account/{address}`, tx: `${root}/transaction/{tx}` }
        : { token: `${root}/token/{address}`, address: `${root}/address/{address}`, tx: `${root}/tx/{tx}` };
  return { ...defaults, ...(chain.explorerTemplates ?? {}) } as Record<ExplorerKind, string>;
};
const oldNormalize = (chain: Pick<ExplorerChain, "key" | "vm">, a: string) =>
  oldKeepsCase(oldVm(chain)) ? a.trim() : a.trim().toLowerCase();
const oldLink = (chain: ExplorerChain, kind: ExplorerKind, id: string, lowercase = false) => {
  const value = oldKeepsCase(oldVm(chain)) ? id.trim() : lowercase ? id.trim().toLowerCase() : id;
  return oldTemplates(chain)[kind].split(kind === "tx" ? "{tx}" : "{address}").join(value);
};
const oldRoot = (chain: ExplorerChain) => {
  const vm = oldVm(chain);
  if (vm === "hedera") return OLD_HASHSCAN;
  return oldTrim(chain.explorer) || (vm === "solana" ? OLD_SOLSCAN : "");
};
const oldChainForAddress = <C extends ExplorerChain & { origin?: boolean }>(chains: readonly C[], address: string, preferredKey?: string) => {
  const preferred = preferredKey ? chains.find((c) => c.key === preferredKey) : undefined;
  if (preferred) return preferred;
  const a = address.trim();
  const vm: OldVm = /^\d+\.\d+\.\d+$/.test(a) ? "hedera" : /^0x[0-9a-fA-F]{40}$/.test(a) ? "evm" : "solana";
  const ofVm = chains.filter((c) => oldVm(c) === vm);
  const pool = ofVm.length ? ofVm : chains;
  return pool.find((c) => c.origin) ?? pool[0];
};

const SAMPLE_IDS = [
  "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  "0xAbC",
  "  0xDeadBeef00000000000000000000000000000001  ",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
  " ZBCNpuD7YMXzTHB2fhGkGi78MNsHGLRXUhRewNRm9RU ",
  "0.0.1234",
  " 0.0.5678 ",
  "0.0.1@1700000000.000000001",
  "5sigAbCdEf",
  "0xTxHashAbCdEf0123",
];
const KINDS: ExplorerKind[] = ["token", "address", "tx"];

const registryChains = (): Array<{ label: string; chain: ProjectChain }> =>
  PROJECTS.flatMap((p) => getProject(p.slug).chains.map((chain) => ({ label: `${p.slug}/${chain.key}`, chain })));

const syntheticChains: Array<{ label: string; chain: ExplorerChain & { origin?: boolean } }> = [
  { label: "evm bare", chain: { key: "ethereum" } },
  { label: "evm trailing slashes", chain: { key: "ethereum", explorer: "https://etherscan.io///" } },
  { label: "evm explicit vm", chain: { key: "base", vm: "evm", explorer: "https://basescan.org" } },
  { label: "solana key only", chain: { key: "solana" } },
  { label: "solana vm", chain: { key: "sol-main", vm: "solana" } },
  { label: "solana custom explorer", chain: { key: "solana", vm: "solana", explorer: "https://explorer.solana.com/" } },
  { label: "solana template override", chain: { key: "solana", vm: "solana", explorerTemplates: { address: "https://explorer.solana.com/address/{address}" } } },
  { label: "hedera vm", chain: { key: "hedera", vm: "hedera" } },
  { label: "hedera ignores explorer", chain: { key: "hedera", vm: "hedera", explorer: "https://example.test/" } },
  { label: "hedera override", chain: { key: "hedera", vm: "hedera", explorerTemplates: { tx: "https://example.test/t/{tx}", token: "https://example.test/k/{address}" } } },
  { label: "hedera key without vm is evm", chain: { key: "hedera" } },
  { label: "evm override", chain: { key: "ethereum", explorer: "https://etherscan.io", explorerTemplates: { tx: "https://example.test/tx/{tx}" } } },
  { label: "unknown vm falls back to evm", chain: { key: "x", vm: "tron" as unknown as "evm", explorer: "https://x.test" } },
];

// The oracle was written for evm, solana and hedera only: a registered Cosmos chain is checked against the cosmos profile below.
const oracleRegistryChains = () => registryChains().filter(({ chain }) => chain.vm !== "cosmos");
const allChains = (): Array<{ label: string; chain: ExplorerChain }> => [...oracleRegistryChains(), ...syntheticChains];

describe("explorer links parity with the pre-profile implementation", () => {
  it("covers every registered project and chain", () => {
    const labels = registryChains().map((c) => c.label);
    for (const slug of ["tel", "zebec-network", "ondo", "hedera"]) {
      expect(labels.some((l) => l.startsWith(`${slug}/`))).toBe(true);
    }
  });

  it("links, roots, templates, vm and normalization are byte-identical", () => {
    let cases = 0;
    for (const { label, chain } of allChains()) {
      expect(resolveChainVm(chain), `${label} vm`).toBe(oldVm(chain));
      expect(explorerRoot(chain), `${label} root`).toBe(oldRoot(chain));
      expect(explorerTemplates(chain), `${label} templates`).toEqual(oldTemplates(chain));
      for (const id of SAMPLE_IDS) {
        expect(normalizeAddressForChain(chain, id), `${label} normalize ${id}`).toBe(oldNormalize(chain, id));
        for (const kind of KINDS) {
          for (const lowercase of [false, true]) {
            expect(chainExplorerLink(chain, kind, id, { lowercase }), `${label} ${kind} ${id} lc=${lowercase}`).toBe(
              oldLink(chain, kind, id, lowercase),
            );
            cases++;
          }
        }
      }
    }
    // 12 ids x 3 kinds x 2 lowercase modes per chain
    expect(cases).toBe(allChains().length * SAMPLE_IDS.length * KINDS.length * 2);
    expect(cases).toBeGreaterThan(500);
  });

  it("a Cosmos chain follows the cosmos profile: Mintscan account and tx links on its own root, addresses lowercased", () => {
    const kava: ExplorerChain = { key: "kava", vm: "cosmos", explorer: "https://mintscan.io/kava/" };
    const address = "kava1cj7njkw2g9fqx4e768zc75dp9sks8u9znxrf0w";
    expect(resolveChainVm(kava)).toBe("cosmos");
    expect(chainExplorerLink(kava, "address", address.toUpperCase(), { lowercase: true })).toBe(`https://mintscan.io/kava/address/${address}`);
    expect(chainExplorerLink(kava, "tx", "ABC123")).toBe("https://mintscan.io/kava/tx/ABC123");
    expect(chainForAddress([{ key: "ethereum" }, { ...kava, origin: true }], address)?.key).toBe("kava");
  });

  it("projectChainMeta equals the old computation for every project", () => {
    for (const p of PROJECTS) {
      const project = getProject(p.slug);
      const expected = project.chains.map((c) => {
        const explorer = (c.explorer ?? "").replace(/\/+$/, "");
        const tokens = c.tokens ?? [];
        const canonical = tokens.find((t) => t.status === "canonical") ?? tokens[tokens.length - 1];
        return {
          key: c.key,
          label: c.name,
          explorerUrl: oldRoot(c) || explorer,
          tokenUrl: canonical ? oldLink(c, "token", canonical.address, true) : explorer,
        };
      });
      expect(projectChainMeta(project), p.slug).toEqual(expected);
    }
  });

  it("chainForAddress picks the same chain as before", () => {
    const addresses = [
      "0xAbC0000000000000000000000000000000000001",
      "0xabc",
      "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
      "0.0.1234",
      " 0.0.99 ",
      "",
      "not-an-address",
    ];
    const pools: Array<Array<ExplorerChain & { origin?: boolean }>> = [
      ...PROJECTS.map((p) => getProject(p.slug).chains),
      syntheticChains.map((s) => ({ ...s.chain, origin: s.chain.key === "solana" })),
      [],
    ];
    for (const chains of pools) {
      for (const a of addresses) {
        for (const preferred of [undefined, "hedera", "nope"]) {
          expect(chainForAddress(chains, a, preferred)).toBe(oldChainForAddress(chains, a, preferred));
        }
      }
    }
  });

  it("resolveChainVm handles null and undefined like before", () => {
    expect(resolveChainVm(null)).toBe(oldVm(null));
    expect(resolveChainVm(undefined)).toBe(oldVm(undefined));
  });
});
