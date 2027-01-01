#!/usr/bin/env node
/**
 * generate-price-history.js
 *
 * Writes <dataDir>/price-history.json: one daily USD close per finished UTC day,
 * from CoinGecko (keyless, one request per run). Optional enrichment: nothing
 * requires the file, and a failed run leaves the existing one untouched.
 *
 * Usage: node scripts/generate-price-history.js [--project <slug>] [--dry-run]
 * Exit 0: written (or no CoinGecko id configured). 1: fetch or file failure.
 * 2: bad project selection.
 */
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { pipelineProject, projectPaths } from "./lib/projects.js";
import { coingeckoIdFor } from "./lib/coingeckoCirculating.js";
import {
  PRICE_HISTORY_FILE,
  PRICE_HISTORY_SCHEMA,
  entriesFromPrices,
  fetchPrices,
  mergeEntries,
} from "./lib/priceHistory.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TAG = "[generate-price-history]";

/** Entries already published. Only an absent file means none: a corrupt one must not be overwritten. */
async function readExisting(file) {
  let text;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
  const doc = JSON.parse(text);
  if (!Array.isArray(doc?.entries)) throw new Error(`${file} has no entries array`);
  return doc.entries;
}

export async function main(
  argv = process.argv.slice(2),
  { root = ROOT, env = process.env, fetchImpl, sleep, logger = console } = {},
) {
  let project;
  try {
    project = pipelineProject("generate-price-history", { argv, env, root, ported: true });
  } catch (error) {
    logger.error(`${TAG} ${error.message}`);
    return 2;
  }
  const id = coingeckoIdFor(project);
  if (!id) {
    logger.log(`${TAG} ${project.slug}: no CoinGecko id configured; nothing written.`);
    return 0;
  }

  const file = projectPaths(project, root)(PRICE_HISTORY_FILE);
  try {
    const existing = await readExisting(file);
    const fetched = entriesFromPrices(await fetchPrices(id, { fetchImpl, sleep }));
    const entries = mergeEntries(existing, fetched);
    logger.log(`${TAG} ${project.slug} (${id}): ${entries.length} entries, ${entries.length - existing.length} new.`);

    if (argv.includes("--dry-run")) {
      for (const entry of entries.slice(-5)) logger.log(`  ${entry.date}  ${entry.usd}`);
      logger.log("--dry-run: nothing written.");
      return 0;
    }
    const doc = {
      schema: PRICE_HISTORY_SCHEMA,
      generatedAt: new Date().toISOString(),
      source: "coingecko",
      coingeckoId: id,
      currency: "usd",
      entries,
    };
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
    logger.log(`${TAG} wrote ${file}`);
    return 0;
  } catch (error) {
    logger.error(`${TAG} ${project.slug}: ${error.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then((code) => { process.exitCode = code; });
}
