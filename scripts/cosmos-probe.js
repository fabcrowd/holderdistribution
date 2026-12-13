#!/usr/bin/env node
/**
 * Manual live probe of a Cosmos SDK chain's public LCDs (Phase 6a). Reads a few pages of the real denom_owners
 * list and prints what the cosmos adapter would see: head height, whether the node honors the height header,
 * supply, owner counts, three sample balances with their 0x form, and (for a staking chain) the staking pool
 * against the bonded pool account's bank balance. Read-only; never writes a file.
 *
 *   node scripts/cosmos-probe.js --chain cronos-pos --pages 3
 *   node scripts/cosmos-probe.js --chain cronos --pages 3
 */
import { moduleAccountAddress, normalizeCosmosAddress } from "./lib/cosmos/address.js";
import { createLcdClient } from "./lib/cosmos/lcd.js";
import { COSMOS_CHAIN_PRESETS } from "./lib/cosmos/presets.js";
import { cosmosConfig, HEIGHT_HEADER, probePin, rawToNumber, readHead } from "./lib/cosmos/scan.js";
import { BONDED_POOL } from "./lib/cosmos/stake.js";

function parseArgs(argv) {
  const args = { chain: null, pages: 3 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--chain") args.chain = argv[++i];
    else if (argv[i] === "--pages") args.pages = Number(argv[++i]);
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  if (!args.chain || !(args.chain in COSMOS_CHAIN_PRESETS)) throw new Error(`--chain must be one of ${Object.keys(COSMOS_CHAIN_PRESETS).join(", ")}`);
  if (!Number.isInteger(args.pages) || args.pages < 1) throw new Error("--pages must be a positive integer");
  return args;
}

async function main() {
  const { chain: key, pages } = parseArgs(process.argv.slice(2));
  const cfg = cosmosConfig(COSMOS_CHAIN_PRESETS[key]);
  const client = createLcdClient({ urls: cfg.urls });
  console.log(`chain ${key}: denom ${cfg.denom}, ${cfg.decimals} decimals, stored as ${cfg.format}, LCDs ${cfg.urls.join(", ")}`);

  const head = await readHead(client);
  const pinHeight = head.height - 1;
  const pinned = await probePin(client, { height: pinHeight, denom: cfg.denom });
  console.log(`head height ${head.height} (${head.time}); ${HEIGHT_HEADER} honored at ${pinHeight}: ${pinned}`);

  const headers = pinned ? { [HEIGHT_HEADER]: String(pinHeight) } : {};
  const supply = await client.getJson(`/cosmos/bank/v1beta1/supply/by_denom?denom=${encodeURIComponent(cfg.denom)}`, { headers });
  console.log(`supply ${supply.amount.amount} base units = ${rawToNumber(BigInt(supply.amount.amount), cfg.decimals)} (human)`);

  const normalize = (a) => normalizeCosmosAddress(a, { format: cfg.format, hrp: cfg.hrp });
  const rows = [];
  let read = 0;
  const started = Date.now();
  for await (const page of client.pages(`/cosmos/bank/v1beta1/denom_owners/${encodeURIComponent(cfg.denom)}`, { limit: cfg.pageLimit, field: "denom_owners", headers })) {
    read += 1;
    for (const owner of page.items) rows.push({ raw: owner.address, address: normalize(owner.address), amount: owner.balance.amount });
    if (read >= pages) break;
  }
  const bad = rows.filter((r) => r.address === null).length;
  console.log(`read ${read} pages in ${Date.now() - started} ms: ${rows.length} owners, ${bad} invalid, ${new Set(rows.map((r) => r.address)).size} distinct`);
  for (const r of [rows[0], rows[Math.floor(rows.length / 2)], rows.at(-1)]) {
    const hex = normalizeCosmosAddress(r.raw, { format: "hex" });
    console.log(`  ${r.raw} -> stored ${r.address} (0x form ${hex}) balance ${r.amount} = ${rawToNumber(BigInt(r.amount), cfg.decimals)}`);
  }

  if (cfg.staking) {
    const pool = (await client.getJson("/cosmos/staking/v1beta1/pool", { headers })).pool;
    const poolAddress = moduleAccountAddress(BONDED_POOL, { format: cfg.format, hrp: cfg.hrp });
    const bank = await client.getJson(`/cosmos/bank/v1beta1/balances/${moduleAccountAddress(BONDED_POOL, { hrp: cfg.hrp })}/by_denom?denom=${encodeURIComponent(cfg.denom)}`, { headers });
    const validators = await client.page("/cosmos/staking/v1beta1/validators", { limit: 1, field: "validators", headers });
    console.log(`staking pool bonded ${pool.bonded_tokens}, not bonded ${pool.not_bonded_tokens}; bonded pool account ${poolAddress} holds ${bank.balance.amount}; validators endpoint ok (${validators.items.length} sampled)`);
  } else {
    console.log("staking not declared for this chain: delegations are not read");
  }
  const stats = client.stats();
  console.log(`requests ${stats.requests}, retries ${stats.retries}, failovers ${stats.failovers}`);
}

main().catch((error) => {
  console.error(`probe failed: ${error.message}`);
  process.exit(1);
});
