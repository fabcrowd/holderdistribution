import { describe, expect, it } from "vitest";
import { explorerTemplates } from "@/lib/explorerLinks";
import { PROJECTS, getProject } from "@/lib/projects";
import { defaultExplorerTemplates } from "../../scripts/lib/chainAdapters.js";

// The pipeline (chainAdapters.js) and the site (explorer-profiles.json) build explorer
// links separately; a registry chain must get the same templates from both.
describe("explorer defaults agree between pipeline and site", () => {
  const chains = PROJECTS.flatMap((p) => getProject(p.slug).chains.map((chain) => ({ label: `${p.slug}/${chain.key}`, chain })));

  it.each(chains)("$label", ({ chain }) => {
    const pipeline = defaultExplorerTemplates(chain) as Record<string, string>;
    const site = explorerTemplates(chain);
    for (const kind of Object.keys(pipeline)) expect(site[kind as keyof typeof site]).toBe(pipeline[kind]);
  });
});
