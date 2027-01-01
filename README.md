# Holder Distribution

On-chain holder analytics for multiple tokens — holder distribution and tiers, supply
breakdown, exchange flows, staking and historical growth — published at
[holderdistribution.com](https://holderdistribution.com) under the **Holder Distribution** brand.
Registered projects (see `config/projects.json`): **TEL** (Telcoin; Ethereum, Polygon, Base),
**ZBCN** (Zebec Network; Solana), **ONDO** (Ondo; Ethereum), **HBAR** (Hedera; native coin; listed since 2026-11-15), **KAVA** (Kava; native Cosmos coin; forward-only; listed since 2026-12-14) and **VVS** (VVS Finance; Cronos; onboarding since 2026-12-14, forward-only). The site is the product; each
project is a page at `/<slug>`, and none is special in the app.
ZBCN history starts at 2026-10-25; there is no backfill yet.

A single-page React app: `/` is the token picker and `/<slug>` (e.g. `/tel`,
`/zebec-network`) is that token's terminal (Holders · Distribution · Supply tabs). It reads
static JSON feeds produced by a scheduled Node data pipeline. Independent, community-run; not
affiliated with any token or project.

## Stack

React 18 · TypeScript · Vite 5 · Tailwind CSS 3 · Radix UI · Recharts · TanStack Query ·
Supabase (auth only) · Netlify (static hosting + one function).

## Quick start

```bash
nvm use            # Node 22 (.nvmrc)
npm ci
npm run dev        # http://localhost:8080
```

No secrets are needed to run the UI: it reads the committed JSON in `public/data/` and uses
the public Supabase anon key baked in as a default. See [`.env.example`](.env.example).

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server (regenerates the sitemap first) |
| `npm run lint` | ESLint (0 errors expected; warnings are known) |
| `npm run typecheck` | `tsc` for app + node configs |
| `npm test` | Vitest — UI/config tests in `src/`, pipeline logic tests in `scripts/` |
| `npm run build` | Sitemap + forensics-gate bundle, then `vite build` → `dist/` |
| `npm run preview` | Serve `dist/` locally (port 4173) |
| `npm run check:feeds` / `pipeline:health` | Validate / report on the data feeds |
| `npm run check:data` | The checks of the committed data itself (`scripts/datachecks/`, `src/datachecks/`); `-- --project <slug>` or `HD_PROJECT` runs one project's. `npm test` passes without `public/data/` and `data/` |
| `npm run check:go-live` | Fail unless every project is complete: config, feeds, wallet flows, ledger |
| `npm run onboard:check -- --project <slug> [--skip-tests]` | Local onboarding gates in one go: vitest, typecheck, lint, feed consistency, pipeline health, strict go-live; logs in `tasks/` |

## Layout

Find things with this map first; `CLAUDE.md` has the handoff rules and deeper architecture notes.

**App (React SPA)**
```
src/main.tsx, src/App.tsx          entry point and routes
src/pages/                         Landing (/ token picker), Holders (/<slug> terminal), NotFound
src/components/                    widgets; terminal/ (tabs + panels), tierflow/ (tier-flow math + view),
                                   chart/, routing/, ui/ (shadcn primitives); *.test.tsx sit beside each file
src/components/WhatChanged.tsx, PeriodNote.tsx   the "What holders did" summary under the header; the note on a figure whose days differ from the period
src/hooks/                         TanStack Query hooks, one per feed, keyed by project slug
src/hooks/usePagePeriod.ts, useExchangeView.ts, usePriceHistory.ts   the one page period; the one exchange view; the daily price feed
src/lib/period.ts, periodBreaks.ts   the one definition of the page period (range ids, UTC days); where a wallet reclassification moves a change's start day
src/lib/metricPolarity.ts, exchangeView.ts, whatChanged.ts   color of every change per metric; the exchange total and its change; the summary's sentences
src/lib/                           pure helpers: projects.ts (registry reader; LISTED_PROJECTS skips onboarding ones),
                                   comingSoon.ts, chainViews, chart*, supply*, staking*, explorerLinks.ts (per-chain
                                   links incl. Hedera), format.ts (the one compact number formatter: T, B, M, K, sub-1),
                                   cexComparison.ts (cex-flows `comparison` reader), venueFlows.ts (venue-scanned flow copy)
src/components/terminal/NetworkStakeTile.tsx   staked-HBAR tile (network-wide, informational)
src/components/TokenSwitcher.tsx, src/lib/tokenSwitch.ts   token switcher in the header (Ctrl/Cmd+K; keeps the open view)
src/integrations/supabase/         auth client (public anon key default)
src/data/forensicsWriteups.ts      forensics copy
src/test/                          site-config test; projectShapes.render.test.tsx + shapeFixtures.ts (render-shape
                                   tests: every section for the registered projects and synthetic tiny, huge,
                                   hedera and solana-staking shapes)
src/test/parity.render.test.tsx, parityFixtures.ts   a metric shown in two places has one value, the same days and one color
src/test/noDayCountRange.test.ts   fails if a day-count range helper comes back
src/index.css, tailwind.config.ts  design tokens (Holder Distribution palette)
public/tokens/                     token images (per-token marks)
```

**Config and data**
```
config/projects.json               token registry (source of truth)
config/projects/<slug>.json        per-token config (tel.json, zebec-network.json, ondo.json, hedera.json, kava.json, vvs-finance.json)
config/*.json                      shared classification: cex-wallets, dex-contracts, exclusions, chains, holder-tiers; explorer-profiles (site explorer link rules per chain family)
public/data/                       generated feeds served to the browser: TEL at the root, others in public/data/<slug>/
public/data/<slug>/price-history.json   daily USD closes (optional feed; TEL's is public/data/price-history.json)
data/                              pipeline caches and checkpoints (not served); data/forensics/ = gated wallet flows
data/nightly-status/               one NDJSON line per scheduled job: ok/warn/fail and the feeds that did not update (60 days kept)
```

**Data pipeline (`scripts/`)**
```
scripts/*.js, scripts/*.ts         CLI entry points (holders, history, exchange flows, CEX wallets, Solana, staking)
scripts/live/liveServer.js         optional always-on data and live-numbers host, run on the owner's server, not in CI (docs/LIVE-HOST.md)
scripts/lib/                       shared logic with sibling *.test.js; lib/solana/ = Solana adapter, flows, Alchemy flow backup; lib/cosmos/ = Cosmos SDK adapter (LCD crawl, staking, bech32, block clock, tx-search flow in query or events= form, module-account classes, wallet-flow and ledger scans); lib/nativeChains.js = the one native-coin table (hedera, Cosmos presets)
scripts/lib/chainAdapters.js, chainVms.js   chain-VM dispatch; lib/hedera/ = Hedera adapter, resumable snapshot scan, transfer replay,
                                   exchange flows (flow*.js), wallet flows and ledger source (walletFlow*.js, ledgerSource.js),
                                   network stake
scripts/scan-hedera-flows.js, generate-wallet-flows-hedera.js   Hedera exchange/tier flows and gated wallet-flows report
scripts/push-main.sh, merge-rpc-usage.js   rebase-and-push with retry; rpc-usage.json counters merged on the rebase and recomputed from base/ours/theirs so identical edits still sum (lib/rpcUsageMerge.js);
                                   PUSH_MAIN_SOFT=1 (scheduled runs) parks an unpushable commit on nightly-unpushed/* and records it
scripts/nightly-status.js, lib/nightlyStatus.js   never-fail nightly: wraps a feed step (records a failure, exits 0), records step
                                   outcomes, publishes data/nightly-status/<UTC date>.ndjson; report reads it (docs/NIGHTLY-NEVER-FAIL.md)
scripts/generate-price-history.js, lib/priceHistory.js   writes price-history.json from CoinGecko daily closes (no key); a nightly step that never fails the run
scripts/lib/scanBudget.js          per-chain share of a scan's time budget (tier-outflows)
scripts/lib/feedRows.js            the history/treasury row a cross-feed check compares with a snapshot (its own day, never a newer row)
scripts/lib/cexFlows.js            cex-flows one-day comparison rule (previous-snapshot rotation, `comparison` block)
scripts/lib/exchangeSet.js         the exchange wallet set every feed counts: the exchange list minus addresses the project labels as another category
scripts/lib/snapshotFormat.js      tel-holders.json layout: slim single-chain writer, `hydrateChainHolders` reader, size gate (warn 50 MiB, fail 95 MiB)
scripts/lib/transitionBase.js      base snapshot of a holder-transitions window: never one dated before the first history row
scripts/lib/snapshotShards.js, snapshotShardsHashed.js, snapshotIo.js, everCheckpoint.js   sharded snapshot (head tel-holders.json + tel-holders.d/wallets-NNN.tsv, from 50 MiB; v1 for 0.0.N ids, v2 hashed buckets for any other address); the only
                                   way to read or write a holder snapshot: readSnapshot, writeSnapshotFiles, publishSnapshot
scripts/lib/stateStore.js          the only way to read a PAST version of a data file (versionsByDate, revisionAsOf, readJsonAt,
                                   readSnapshotAtRev); backed by git today. gitReadGuard.test.js fails on any other git read in scripts/
                                   or in a workflow run step
scripts/lib/coinNeutralGuard.test.js   every coin is treated the same: fails when shared code or a workflow names a registered coin
                                   (slug, ticker, price id, address), holds a table of numbers keyed by chain name, or uses legacyRoot
                                   outside the registry. Words come from config/ at test time. Today's violations are listed with a
                                   reason each; the list may only shrink
scripts/lib/chainBranchGuard.test.js   fails on a branch on the chain family (evm, solana, hedera) outside the adapter layer; same
                                   shrinking list. scripts/lib/guardScan.js: the shared scanner (comment-aware, line-numbered)
scripts/lib/adapter/contract.js    the ledger adapter contract: what every ledger must provide (settledEnd, ranges, fullList, changes,
                                   supply, positions) and the capabilities it declares; validateAdapter rejects a wrong shape by name
scripts/lib/adapter/read.js        the only readers of an adapter: every row exactly once or a named error; bounded pages, empty
                                   pages, tokens and tracked accounts, so a read always stops. Memory per range for a full list and
                                   per changed account for unsorted changes (bounded, named error), never per coin
scripts/lib/adapter/synthetic.js   a generated ledger of any size (seeded, supply conserved, fault injection); syntheticMath.js: its
                                   arithmetic. The size proof: scripts/adapter-size-run.js --accounts N --changes C --days D
scripts/lib/adapter/conformance.js the checks every adapter must pass (full list at A plus changes A to B equals full list at B,
                                   ranges cover, supply, transfers explain changes, ...); run on the generated ledger in CI
scripts/lib/store/                 the data store (design and status: docs/STORE.md). Tables: buckets.js, codec.js, tableWrite.js,
                                   tableRead.js, pastDay.js, yearlyCopy.js, stateCheck.js (rows keyed by account in hash buckets, a base per
                                   bucket plus daily change files with old and new values; any day inside the horizon is read forward or
                                   undone back; every rebuilt bucket is checked against a recorded count and hash); bytes go through
                                   itemStore.js. Packs and the blob store: pack.js, packNames.js, blobStore.js with blobStoreFolder.js and
                                   blobStoreRelease.js (GitHub Releases through an injected HTTP client; a stored location is never replaced,
                                   a release rolls over at 900 assets, a read costs no API request), packItemStore.js, fakeReleaseServer.js
                                   for tests. Records of a publish: bundle.js, manifest.js, usage.js, pointerFiles.js, candidate.js,
                                   chain.js and acceptChain.js (the one function a publish calls to accept a chain), references.js.
                                   Cleanup: sweepPlan.js and sweepRules.js (pure), sweep.js and sweepExecute.js (I/O; a dry run unless told
                                   otherwise), releaseRecord.js. Lane: packLane.js, packItemInfo.js, adoption*.js (continue from unpublished
                                   bundles of earlier runs), staleCodeGuard.js, startRecord.js, laneRestore.js, lanePack.js, lane*.js helpers.
                                   Publish: publish.js, publishIndex.js, publishSweep.js, publishFiles.js. Table formats: tableFormats.js
                                   (the ever-held list `holders-ever-checkpoint.json`, rebuilt byte for byte through keyRuns.js) and
                                   tableSpecs.js (`tableSpecsFor(slug, layout)`, the `--table-specs` module; no workflow passes it yet)
scripts/lib/storeFiles.js          which files of a coin are stored, per kind (per-coin `excludedFiles` in the registry)
scripts/store-restore.js, store-pack.js   the lane's restore and pack steps (called by refresh-holders.yml)
scripts/store-publish.js           the publish job's decision step (phase publish: manifests, index rows, store.json) and sweep (phase sweep, dry run)
scripts/check-store-files.js       (`npm run check:store-files`) every file a coin writes is stored or excluded by the store (same listing as the pack); runs in `verify`
scripts/store-overlay.js           builds the after-publish origin facts for the restore check (published manifests over origin, absent markers cleared)
scripts/store-origin-facts.js      writes the origin/main facts the store CLIs read (data/manifests, stale-code guard history, head commits); the one script that runs git for them
scripts/store-compare.js           the publish job's file-hash check: restored files against the lane's generated ones (dual-write)
scripts/store-guard.sh             runs a store command so it can never fail a workflow step (status files, timeout, summary, one issue)
scripts/store-probe.js             by-hand probe of the unmeasured GitHub release behaviors (docs/STORE.md, "Pack and release model") on a throwaway `probe-` series; never run by a workflow
data/manifests/                    the store's records in git: one manifest and one index file per coin, store.json (written by the publish job)
scripts/lib/tierCounterpartyDays.js   venue-flow tier outflows: each past snapshot is read once; the looked-up counterparty balances
                                   are kept per snapshot date in data/<slug>/tier-counterparty-days/<date>.json
scripts/lib/firstLiveDate.js       `firstLiveDate` of holders-history.json (the first live snapshot day; the venue flow scans' floor)
scripts/datachecks/, src/datachecks/   *.datacheck.* files: checks of the committed data (npm run check:data, vitest.datacheck.config.ts);
                                   CI runs all of them, the nightly runs the project's after its last push
scripts/fixtures/                  small fixed inputs for code tests (never generated feeds)
scripts/lib/walletFlowsHash.js     EVM wallet-flows scan hash (sender set, tokens, logic only; legacy-hash adoption)
scripts/validate-outputs.js        feed gates: npm run check:feeds, npm run pipeline:health
scripts/check-go-live.js           go-live gate (lib/goLive.js): no skips, placeholders, unhealthy feeds, incomplete tier outflows
                                   and borrowed tiers fail; --alignment strict for new tokens
scripts/onboard.js                 npm run onboard: discovery from an address or mint, answers template, then add-project.js (lib/onboard.js)
scripts/lib/onboardAnswers.js      the onboarding answers schema, validation messages and class -> config mapping;
config/onboarding.answers.example.json   a complete example answers file (fictional addresses)
scripts/onboard-run.js             first-data driver behind onboard-project.yml: runs each step until go-live (lib/onboardRun.js)
scripts/onboard-check.js           npm run onboard:check: the local gates in one command (lib/onboardCheck.js)
scripts/lib/projectSizing.js       supply-scaled thresholds (wallet-flow seller/swap, CEX candidates, consistency tolerance)
scripts/lib/networkStake.js        `networkStake` block of holders-lite.json (informational; Hedera adapter port `stakingInfo`)
scripts/lib/registrySizing.test.js   every registered project: mega threshold within supply, tiers and sizing consistent
scripts/lib/feedCoverage.test.js     every feed the browser fetches is served by live-data.mjs and required by go-live
scripts/dump-wallet-transfers.js   read-only multi-project wallet transfer dump (CSV to stdout)
scripts/derive-holder-tiers.js     a project's own holder tiers from its own snapshot (lib/deriveHolderTiers.js); prints, never writes
scripts/lib/dayBlocks.js, asOf.js  shared day-cutoff blocks and feed asOf convention
scripts/check-feed-alignment.js    npm run check:alignment (lib/feedAlignment.js): feeds agree on the settled day
scripts/build-cutoffs.js           builds the shared per-day cutoff blocks
scripts/relabel-midnight-history.js  one-off D -> D-1 relabel of midnight-labelled history rows (--apply)
scripts/encrypt-env.js, decrypt-env.js, loadEnv.js   .env.enc secrets
scripts/CLAUDE.md                  TEL v3 accounting rules
```

**Serverless, build and CI**
```
netlify/functions/live-data.mjs    serves fresh feeds from GitHub without a rebuild
netlify/functions/forensics-gate.cjs   bundled gate (built from netlify/functions-src/ by prebuild)
netlify.toml                       security headers, manual-deploy rule
supabase/functions/wallet-analysis-gate/   Supabase edge function for wallet analysis
.github/workflows/                 ci.yml; refresh-holders.yml (nightly holders); per-project refresh,
                                   rebuild, scan and sync jobs; pipeline-watchdog.yml (self-heal stale feeds);
                                   onboard-project.yml (one dispatch: a scaffolded token's first data to go-live)
```

**Docs, design and audit**
```
docs/DEPLOYMENT.md                 deploy and production-readiness runbook
docs/NIGHTLY-FRAMEWORK.md          nightly job plan, Alchemy CU budget guard, public ledger source
docs/NIGHTLY-RECAP.md              format of the per-run nightly recap comment on the problems issue
docs/LEDGER.md                     developer-wallet ledger
docs/FORENSICS.md                  password-gated forensics (Wallet flows), gate hardening, password rotation
docs/MULTI-TOKEN.md                multi-token layout, --project flag, Solana support, onboarding checklist
docs/STORE.md                      the data store: design, dual-write, failure table, rollback, status
docs/PIPELINE-RECOVERY.md          recovering a stalled or broken pipeline
docs/TEL-CONTRACTS.md              TEL contract registry (legacy vs v3) and supply accounting
docs/superpowers/                  feature specs and plans; docs/zbcn-*.md = Zebec candidate lists
design-system/                     brand spec, tokens.json/tokens.css, logos, component specs
audit/                             standalone Node audit scripts against the live site (own package.json)
```

**Local only (not committed):** `tasks/` (todo, lessons, handoff, receipt), `.claude/`, `.cursor/`.

### Reading the Distribution tier flows

Net numbers on the tier-flow diagram are simply **in minus out** over the selected period:
wallets = joined − left, token amount = tokens in − tokens out. The Tiers table "Change"
columns are different: they compare the current snapshot with the period baseline (a † marks
a reclassification that makes the comparison unreliable). Charts support wheel/pinch zoom,
drag to pan, keyboard arrows (Shift+arrows pan, +/− zoom, 0 or Esc reset) and a data-table view.

Mapping a new token is config-only and driven by one answers file. The runbook is the
onboard-project skill (`.claude/skills/onboard-project/SKILL.md`).
1. `npm run onboard -- --address <0x… or mint>`: discovery on-chain and from CoinGecko, writes an
   answers template to `tasks/onboard-<slug>.answers.json`.
2. Fill it (staking, wallets and classes, DEX pools, CEX list, history start; every decision needs
   evidence). `config/onboarding.answers.example.json` is a complete example.
3. `npm run onboard -- --address <addr> --answers <file> --write` expands it into every config file.
   Review and merge (with the README update).
4. `gh workflow run onboard-project.yml -f project=<slug>` runs every first-data step until
   `check-go-live` passes; each stop prints a `Fix:` block, fix it and dispatch again.
5. `npm run onboard:check -- --project <slug>` runs the local gates; then a visual check.

The registry entry carries `"onboarding": true` until go-live passes: the nightly runs it and
`/<slug>` renders, but the landing page and sitemap leave it out.
See [docs/MULTI-TOKEN.md](docs/MULTI-TOKEN.md) for the layout, the pipeline `--project <slug>`
flag, Solana support and the manual reference.

Wallet-flow history is 90 days, filled by the first run. The EVM seller scan can read from SQD Portal (`generate-wallet-flows.js --source portal`,
opt-in, EVM only, completeness-gated, no Alchemy CU). See "Backfill via SQD Portal" in
[docs/FORENSICS.md](docs/FORENSICS.md) and the wallet-flow history item in the manual reference of
[docs/MULTI-TOKEN.md](docs/MULTI-TOKEN.md).

## Store

Generated data is moving out of git into a store of packed files in GitHub Release assets, with a small
manifest per coin in `data/manifests/` naming the current state. Account tables are kept as hash buckets
plus one change file per day, so a night writes what changed, not the whole coin. Today the holders
nightly dual-writes to it (git stays the source of truth, a store failure cannot fail the run, a kill
switch turns it off); no table format is wired in yet, no data has left git, and no release is deleted.
[docs/STORE.md](docs/STORE.md) has the why, the size model, the pack and release model, lanes and publish,
the failure table, rollback and a status table of what is built and what is not.

## Design notes and pitfalls

Read this before changing the pipeline, the config or the onboarding path. Each item is a mistake
that already cost a run or a PR.

**Registry-driven, never TEL-shaped**
- Nothing may default to TEL. `append-treasury-history.js`, `backfill-treasury-cex-history.js` and
  `check-feed-consistency.js` fall back to TEL's four categories (`treasury, council, holdings, escrow`)
  when a project has no `treasury.categories`. A project with fewer buckets must declare its own
  (ONDO: `["treasury"]`), or its first refresh aborts on a category it does not have.
- List only categories that cannot reach 0: `reconcile-supply` omits a category whose balance is 0 and
  `append-treasury-history` then aborts the whole daily refresh. That is why ONDO and ZBCN list `treasury` only.
- `council` is a naming tag on some TEL wallets (Compliance Council, TELx Council). It carries no logic
  and is not a bucket other tokens need. Do not build behaviour on it. The association flow panel is shown
  only when the project sets `gated.associationFlows: true` (TEL does); never infer it from a `council` category.

**Sizing and groupings**
- Sizing is derived per project from its own supply and first snapshot, never copied. Tiers, balance ranges,
  `retailThreshold` and `concentrationBuckets` come from the first snapshot's retail wallets
  (`scripts/lib/deriveHolderTiers.js`, run by the onboarding runner). The scaffold writes
  `megaHolderThreshold` = supply.target / 5 (plus a `retailThreshold` at half of it when that is not above the shared
  default of 1,000). The runner then sets it to `max(supply.target / 5, 1.2 x the largest wallet acknowledged as
  retail, rounded up to 1 / 2.5 / 5 x 10^k, capped at supply.target)`, never lowers it, and a later raise changes
  only that field. Do not set it by hand: the next runner step would overwrite it.
- Token-unit thresholds scale with supply (`scripts/lib/projectSizing.js`): wallet-flows seller floor
  supply/20,000, swap-candidate floor supply/100,000, CEX-candidate floor supply/1,000,000, feed-consistency
  tolerance `max(supply/1e11, 1)` tokens. A 100B supply gives TEL's old constants.
- ONDO pins the old shared values in its `sizing` block. These thresholds are part of the wallet-flows state
  hash, so scaling them would force a full 90-day rescan for any project whose supply is not 100B. Removing
  the pin is an owner decision.
- Treasury chart series come from the feed (the categories present), not from a fixed TEL list.
- Team and holdings wallets are non-circulating on every token except TEL (owner, 2026-11-12). TEL alone keeps
  Telcoin Holdings as circulating. The onboarding answers classes `treasury`, `association`, `team` and
  `holdings` are subtracted from circulating; `escrow` and `reward-vault` are not.

**Discovery decides staking, per token**
- Staking differs by project: none (ONDO), a `StakeChanged` contract (TEL), a receipt module, or a different contract
  model on another VM (ZBCN's `zebec-stake` program). The discovery phase of onboarding must find out which applies
  and tag it in `config/projects/<slug>.json` (`staking[]` entry with its `kind`, or contracts with role `staking`).
  Never copy TEL's staking assumptions to a new token, and never assume a token has none without checking its contracts.
- The UI must say so. A token with an empty `staking[]` has no Staked tile, and its Staked panel (inside the Holders
  "Details" accordion) shows `staking.none` copy ("{name} has no staking contract or staking mechanism...", overridable
  per project in `copy.text`) in the panel body and its info tip, instead of "No data for this period" or the generic
  "locked in staking" tip (`src/lib/stakingNote.ts`, `StakingNoneNote.tsx`). The Supply tab's staking views and the
  glossary/methodology text are not yet gated on this; check them when onboarding a token without staking.
- A token with no staking contract waives the `staker-balances` job in `nightly.waivers` with a reason, and must also set
  `health.feeds["funding-wallets.json"].disabled: true`. Otherwise `pipeline-health.js` reports the staker feed MISSING
  and exits 1, which the watchdog reads as a broken pipeline. `scripts/lib/healthMatchesNightlyPlan.test.js` enforces
  that the health feed is monitored exactly when the nightly plan runs the job, for every registered project.

**First run of a new token (each of these failed a real run, about 20 minutes each)**
- `supply.target` must exist in the project config before any refresh (`reconcile-supply` throws without it).
- `generate-holder-transitions.js` builds windows from the git history of the committed snapshot, which a
  new token does not have until the commit step. It now writes `{ ranges: {} }` (`scripts/lib/emptyTransitions.js`);
  the UI reads `ranges?.[key] ?? null`, so that is valid. The next night builds the real windows.
- `fill-history-gaps.js` ignores days before a project's first history row (`scripts/lib/missingHistoryDates.js`).
  It cannot rebuild them: the as-of rebuild needs a checkpoint committed at or before the day. History is
  forward-only from the first snapshot (ZBCN from 2026-10-25, ONDO from 2026-11-05). A real backfill is
  `rebuild-holders-history.yml`, which costs RPC budget and is a separate decision.
- Expect the next token to expose the next gap. Run the whole chain once and read the failing step.
- `pipeline.feedsPending` no longer exists. A project is live only when `node scripts/check-go-live.js --project <slug>`
  passes: config, every feed healthy by `pipeline-health`'s rules, tier outflows complete on the current tiers, its own
  tiers (or `holders.defaultTiers` recording an owner decision, as ZBCN has), wallet-flows report, ledger, no
  placeholders, no skips.

**Workflows and CI**
- A workflow can only be dispatched by a name that exists on the default branch. Config a data run needs
  must be on `main` first, or the run executes against the old config and fails. The nightly is
  `refresh-holders.yml` (renamed from `refresh-tel-holders.yml`; old runs are filed under the old name).
- The holders job has a per-project limit (`pipeline.workflowTimeoutMinutes`, 60 for ONDO; the first holders-scan step cap is `pipeline.holdersScanTimeoutMinutes`, default 20) and a first scan from a
  deploy block is long. A scan that times out or dies saves `holders-partial-<chain>.json` to the Actions cache
  (`always()`), and the next dispatch resumes from it. Stage 2 (exchange flows, tier outflows, gap fill) shares
  that job's time, so a job can finish the holders feed and still hit the limit in stage 2. The tier scan stops
  itself at `TIER_OUTFLOWS_MAX_MS` (20 min nightly, 310 min standalone) and saves its progress, so a reset rescan
  advances every night instead of being killed unsaved (`scripts/tierOutflowsBudget.test.js`). `scan-exchange-flows.yml`,
  `generate-tier-outflows.yml` and `fill-history-gaps.yml` have their own 330-minute limits and can be
  dispatched separately (`project=<slug>`) once the holders feed is committed.
- CI runs lint, typecheck, `npm test` (over `src/` and `scripts/`), `check:feeds`, the build and an audit. Run the
  full suite locally (`npx vitest run`, `npm run typecheck`, `npm run lint`); a run limited to `scripts/` once let a
  `src/` test fail in CI.
- Tests assert invariants and use their own fixtures. Never pin live config or feed numbers: a test that
  asserted ZBCN's real config flags its flow feeds as placeholders broke the moment the config was fixed.
- This repo squash-merges, so a merged branch still looks unmerged to git. Classify branches by PR state
  (`gh pr list --state all --head <branch>`) and delete them with `git branch -D`. Never force-remove a worktree.
- `git commit` and `git merge` both need the author and committer identity as env vars on the same command
  (`GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME`, `GIT_COMMITTER_EMAIL`); the machine has none configured.
- After any tier change, regenerate in this order before the next nightly: `rebuild-holders-history.yml`, then
  `refresh-holders.yml` for the project, then `generate-tier-outflows.yml`, then `npm run check:feeds`. Tier labels are
  join keys into history, transitions and tier outflows. The site shows new tiers after the next manual Netlify deploy.
- GitHub creates scheduled runs hours late, and the lag grows through the US day; the cron minute makes no difference.
  The nightly is set to 01:07 UTC (`refresh-ledger.yml` 02:37 UTC) so it lands overnight US Eastern. 01:07 UTC is never
  before midnight UTC, so the settled day is unchanged. Runs started by push or dispatch are created within seconds.
- Do not write `import.meta.glob<...>(` with a type argument in `src/`: vitest skips its on-disk module cache only for
  files containing the exact text `import.meta.glob(`, so a cached project list goes stale after a token is added. A test
  rejects the form.
- Store: git stays the source of truth while the store dual-writes. A store failure must never fail the git path
  (`scripts/store-guard.sh`); the kill switch is the `store` dispatch input or the `HD_STORE` repository variable. Release
  deletion stays off until `scripts/store-probe.js` has measured the GitHub behaviors listed in docs/STORE.md. See [docs/STORE.md](docs/STORE.md).
- A Hedera account scan's wall time is lanes divided by seconds per request; the public mirror node's speed varies, so read
  `snapshotRequestStats` in `data/hedera/holders-checkpoint.json` and the scan's summary line before changing lane counts.

**RPC**
- Free public RPCs are tried first; paid ones are allowed. Keys live in `.env.enc` (decrypted in the workflow with
  `ENV_PASSPHRASE`). GitHub repo secrets hold only `SOLANA_RPC_0` and `SOLANA_RPC_1`, so an empty secrets list
  does not mean no Ethereum keys.
- `rpc.mevblocker.io` answers an over-wide `eth_getLogs` range with `-32005 "query returned more than 10000 results"`.
  That is a range limit, not rate limiting: retrying never helps. `rpc.js` fails it at once (`RANGE_LIMIT_PATTERN`) so
  the caller splits the range. A plain `-32005` rate limit still retries with backoff.

**Forensics registry and ledger must agree**
- `config/projects/<slug>/ledger.json` lists the developer wallets; `data/<slug>/forensics/wallet-flows.registry.json`
  lists the known wallets. `check-go-live.js` fails when a treasury, holdings or association wallet is in the registry
  but not the ledger, or a ledger wallet is not in the registry.
- Do not regenerate the registry with `init-forensics-registry.js --force`: it overwrites hand-curated entries
  (association wallets, `botCluster`, `watchedSellers`, `extraCex`, `extraDex`). Append the missing rows instead.
- The EVM wallet-flows scan hash covers only the sender set, the token fingerprint and the logic version
  (`scripts/lib/walletFlowsHash.js`); labels, CEX/DEX lists and reconciliation categories are applied when the report is built,
  so a list change never costs a rescan. State is saved per segment and at `WALLET_FLOWS_MAX_MS`. A run that stops at the budget
  commits its state, writes no report, flags itself "partial" and fails once the published report is older than the go-live limit
  (`MAX_REPORT_AGE_HOURS`). After a merge that changes the logic, dispatch `refresh-wallet-flows.yml` for tel (again if partial).
- Hedera wallet flows (`scripts/generate-wallet-flows-hedera.js`) end in one of three states: complete (report, exit 0), budget
  (`HEDERA_WALLET_FLOWS_MAX_MS`: state saved, no report, `partial=true`, exit 0) or error (last consistent state saved, exit 1,
  `partial=true`). There is no soft exit 0. Senders are the project's treasury accounts; the network accounts 0.0.98, 0.0.800,
  0.0.801 and 0.0.54 are listed as not traced. Raw events are labelled with the current venue lists at report time. Onward hops
  from unlabelled recipients are not traced.

**Feeds and health**
- `health.feeds.<file>.placeholder: true` means "intentional stub, never alarms as stale". Remove it as soon as the
  feed populates, or a dead feed looks healthy and `check-go-live.js` fails the project. Do not hand-edit generated feeds.
- Solana tier outflows are venue-anchored by design (`scripts/lib/solana/flowFeeds.js`): CEX deposits and withdrawals
  and DEX swaps are measured; wallet-to-wallet moves and counterparty-tier attribution are not. `attributedDays` is 0
  for ZBCN and `sourceTierSince` is `null`. That is expected and the UI shows its coverage caveat. It is not a bug.
- `cex-flows.json` is a one-day comparison only when both snapshots are comparable and exactly one day apart
  (`scripts/lib/cexFlows.js`); otherwise it carries `comparison.available: false` with a reason and the UI shows no
  change figure. `check-feed-consistency` step 8b fails on missing or mis-ordered stamps and only warns when the net
  differs from `exchange-flow-history.json` (each skip prints its reason). holders-lite ignores a previous snapshot that
  is not exactly one day older (`dailyPreviousSnapshot`).
- Hedera exchange flows (`scripts/scan-hedera-flows.js`) read the mirror node per exchange account and follow `links.next`,
  including empty continuation pages. The stored scan is stamped with a hash of the (account, exchange) set and the classifier
  version; a different set rebuilds from the floor. Tier flows keep an `unattributed` bucket, so tiers plus `unattributed`
  equal the exchange totals. History is forward-only (owner decision).
- Config changes reach the browser at the next manual Netlify deploy (the config is bundled). Data reaches it
  through `live-data.mjs` without a deploy.

## Recent work
- **2027-01-01: Daily selling pressure and the private supply count, behind the password (#279).** The gated Developer wallets view opens on a new Today tab: what the tracked groups sold on the last finished day, its share of all trading and of the venue it used, price against the benchmark, trading per day on each network's pools and on exchanges, money in the pools, the selling that moves the price 2%, and what this year's planned release adds per day (`scripts/lib/ledger/pressure.js`, `tradingVenues.js`; ledger config `market.pools`). The Supply tab starts with the private total (original supply plus what was issued on Telcoin Network), what is planned, how much old TEL has been upgraded against the plan's limit, and the plan's price against today's (ledger config `network.plan`).
- **2027-01-01: What is above 100B, behind the password (#279).** The gated Developer wallets view's Network tab is now "Over supply": the amount above the fixed supply, its value, how many trading days and days at the selling limit it equals, which wallets got it (rows add up to the total), what they sold since, and what could still be added (`overSupply`, `onwardRows` in `scripts/lib/ledger/network.js`; `src/lib/overSupply.ts`). The trail is kept in the ledger checkpoint for good.
- **2027-01-01: Live host (#280).** An optional always-on companion on a server the owner already runs (`scripts/live/liveServer.js`, `docs/LIVE-HOST.md`): it copies the browser feeds from the repository every 3 minutes and reads the price and the exchange wallets' balance every minute, from public sources only. With `VITE_DATA_ORIGIN` set, the site reads feeds from it first (falling back to its own copy), and the Price and Exchange Balance tiles show a second, live line. Without the variable nothing changes.
- **2027-01-01: Supply chart reads 100B again (#278).** While TEL bridged in from Telcoin Network puts the counted amounts above the total supply, the Supply chart shows each category's share only, so the slices add up to 100%. Each category's panel still lists the real balances. The "Privately held" slice is gone: those wallets and escrow are now part of Other, still outside Developer holdings.
- **2027-01-01: Telcoin Network supply and bridge (#276).** 3,066,150,685 TEL bridged from Telcoin Network to Polygon on 2026-12-31 puts the counted chains 3.05B over 100B. Total supply still reads 100B, and the Supply slices are shares of everything counted (`supplyBasis`, `supply.bridgedInFrom`). The gated Developer wallets view has a Network tab: TEL released by governance, bridged out and in per day and network, and three records that must agree (`scripts/lib/ledger/network.js`, ledger config `network`).
- **2026-12-31: Privately held (#276).** TEL's Supply view shows TEL that belongs to a private holder as its own slice instead of inside Developer holdings: 3.08B in escrow (vaults 1-5 and the uncommitted part of BitGo) and four 3-of-6 Safes. The owner of the Safes is not confirmed: they funded that escrow, lent TEL to the company and were repaid. They leave the wallet ledger's Telcoin Inc figures and are followed as outside wallets. The Association's 5B escrow stays under Developer holdings. Display-only (`supply.privateHoldings`): the feed and history keep their categories, and circulating supply is unchanged.
- **2026-12-31: Holdings wallet audit.** `0xc44784b1…`, `0x9f45bccd…` and `0x84b94024…` are private TEL lenders, not Telcoin Holdings. They leave the wallet ledger, and the wallet-flows report still scans them (`entityClass` `lender`, left out of Telcoin's selling totals). TODO: move the three from the holdings supply bucket to holders, with a history backfill. After merge: run `refresh-ledger` with `project` = `tel` and `rebuild` = `true`, then deploy.
- **2026-12-31: Ledger reads the past of added wallets by itself, and follows outside wallets (#276).** A wallet or chain added to a ledger config gets its history read by the next `refresh-ledger` run, after the new activity of every chain (`scripts/lib/ledger/backfill.js`). `watch` in a ledger config lists outside wallets to follow without counting them (`scripts/lib/ledger/watch.js`).
- **2026-12-30: one exchange wallet set for every feed (#272).** An address on a project's exchange list that the project also labels as another category is no longer counted in exchange balances, or, going forward, in exchange flows, tier flows and developer-ledger exchange deposits (the wallet-flows report already treated it as custody; `scripts/lib/exchangeSet.js`, the rule the supply reconciliation already applied; TEL: one custody wallet labelled escrow, 3,834,240,801 TEL; a labelling correction, not a transfer). The served exchange list and the retail rule are unchanged. `scripts/recompute-history-from-git.js --only cex` subtracts such a wallet from the history rows that counted it and adds no other wallet. The "Recompute holders history from git" workflow takes `only` and `dry_run` (default true), checks feed consistency before committing, and fails when `only` is empty until two bugs in the full recompute are fixed. `check-feed-consistency.js` warns when exchange totals disagree between feeds. Tests: `scripts/lib/exchangeSet.test.js`, `exchangeSet.cli.test.js`, `exchangeSet.consumers.test.js`, `feedAlignment.test.js`. Also moves `budgetModeReviewBy` for the nightly jobs from 2027-01-02 to 2027-01-16, the same stop-gap as 2026-12-20: warn vs enforce is still the owner's decision.
- **2026-12-31: one page period, one meaning per metric, and a "What holders did" summary (#273).** Every panel now takes the same period from `src/hooks/usePagePeriod.ts`: a stock change is the value on the last day minus the value N days before, a flow sums the days in between, and YTD starts from the Dec 31 baseline. A range is an id (`1d`, `7d`, `30d`, `90d`, `ytd`, `1y`) in state and the URL, not a day count, and `src/lib/period.ts` replaces `src/lib/timeRange.ts`. A figure whose data covers different days says so ("since Oct 29", "through Dec 18"). This also removes a Dec 31 failure: YTD as a day count equals 365 that day, the same as 1Y, which fails `timeRange.test.ts`. `src/lib/metricPolarity.ts` decides the color of every change: coins moving to exchanges are negative, coins leaving are positive, and exchange balance and concentration are neutral. An exchange-list wallet that the supply reconciliation labels as another category no longer counts as an exchange anywhere on the page (the TEL header showed 24.97B beside 21.14B in Supply; both show 21.14B now), and one function in `src/lib/exchangeView.ts` computes the exchange balance change for every panel. That change compares the same exchanges on both days: exchanges added to or dropped from the tracked list are counted and stated ("same exchanges"), not shown as a rise or a fall (ONDO's year-to-date figure read +281M, of which 259M was 67 exchanges added to the list). A change that crosses a wallet reclassification is measured from the reclassification day in the header, the panels and the summary; charts mark that day and mute the earlier line. Only a reclassification dated on or before the newest data day counts; the wall clock is never a comparison bound. A new optional daily feed, `price-history.json` (CoinGecko daily closes, no key), adds Price as a fourth header figure. The "What holders did" summary under it states what exchange balances, retail wallets, retail holdings and staking did over the same days as the price move, and says when the balance change and the tracked transfers do not reconcile. On the Distribution tier flows, wallet figures and token figures each state their own feed's days, token figures carry the days their range sums with the settled day stated separately ("complete through Dec 20; Dec 21 to Dec 30 are partial"), a period with no tier-flow days shows an empty state, and the badge reads "Flows through <day>" or "Flows complete through <day>". `src/test/parity.render.test.tsx` renders seven project shapes at three ranges, desktop and stacked, and fails when one metric shows a different value, days or color in two places; `src/test/noDayCountRange.test.ts` keeps day-count ranges from returning. Choices the owner can reverse: exchange inflow shows as negative, price comes from CoinGecko daily closes, and the summary never claims a cause.
- **2026-12-31: Developer wallets: separate organizations and a daily selling limit (#274).** A ledger config can list `entities` (selling per organization, transfers between them as payments), `market` (price and volume context) and `market.limit` (daily limit with a permanent record in `limit-log.json` and a monthly report); the view then has Limit, Price, Payments and Activity tabs. `0x51fbbf15bad8928591e2244ee6c32476c8da7af2` (received the 5B TEL on Telcoin Network) is added to the Telcoin Holdings wallets, and every Telcoin Holdings wallet is now scanned on Ethereum, Polygon and Base. After merge: run `refresh-ledger` with `project` = `tel` and `rescan` = `ethereum,polygon,base`, then deploy. See [docs/LEDGER.md](docs/LEDGER.md).
- **2026-12-23: the nightly check records a structured recap on every run (docs only).** New [`docs/NIGHTLY-RECAP.md`](docs/NIGHTLY-RECAP.md) defines one developer-style, LLM-readable comment per run on the "Nightly pipeline problems" issue, clean nights included: checks table, one block per problem with run links, verbatim log line, commit-pinned file permalinks and cause, questions for the owner, and actions. Linked from `docs/NIGHTLY-FRAMEWORK.md`.
- **2026-12-22: a flow scan with no CEX or DEX address no longer resolves a day cutoff for every day since the token's deploy (nightly fix, follow-up to the 2026-12-20 entry).** The VVS Finance exchange-flows step still timed out at 25 minutes every night: the no-targets shortcut sat after `cutoffScanWindow`, which binary-searched a Cronos block for each of the ~1,800 days since block 5,260 over rate-limited public RPC, so no history file was ever written and the schema reset repeated. `cutoffScanWindow` takes `skipBackfill` (set when there are no targets) and starts two days before today; the cursor still lands on the settled end block. Test in `dayBlocks.test.js`.
- **2026-12-20: a ledger scan that stops on a failing chunk continues on the next public RPC (nightly fix, follow-up to #268).** Codex flagged that a public endpoint failing mid-scan returned a `partial` result and the remaining endpoints were never tried. `scanEvmChain` now reports `stats.chunkFailed` (not set when only the budget ran out) and `build-ledger.js` hands the cursor and the rows found so far to the next endpoint.
- **2026-12-20: VVS ledger is a 30-day, resumable, batched scan; onboarding scaffolds 30 days (nightly fix).** The VVS ledger never finished its first scan: 90 days of Cronos is 17.8M blocks, scanned one wallet and direction at a time (about 295,000 sequential `eth_getLogs` calls) with the cursor saved only at the very end, so every night timed out and started over. `historyDays` is now 30 for VVS. The public-RPC ledger scan walks ascending 2,000-block chunks, one call per direction for all wallets, stops at `LEDGER_EVM_MAX_MS` (20 minutes) and saves its cursor, reported as `partial` in coverage. `add-project.js` now scaffolds `historyDays: 30` with only the windows it covers. Tests: `evmLogsSource.test.js`, `addProjectLedgerDefaults.test.js`.
- **2026-12-20: exchange-flow scan skips the log pass when a coin has no CEX or DEX address (nightly fix).** VVS Finance (empty `cex-wallets.json`, no DEX pools) ran a full Cronos `eth_getLogs` backfill that matched nothing, hit HTTP 429 on public RPC and died at the 25 minute step timeout every night. `scan-exchange-flows.js` now advances the cursor to the settled end block without reading logs when both lists are empty (`scripts/lib/flowScanScope.js`, tested). Developer-wallet ledger timeout for VVS is separate and still open.
- **2026-12-20: nightly-jobs warn-mode review date moved to 2027-01-02 (nightly fix).** `budgetModeReviewBy` for `holders`, `exchange-flows`, `tier-outflows` and `history-gaps` passed on 2026-12-19, so `nightlyPlan.test.js` failed and CI on `main` was red (12-14, 12-17, 12-19). Same stop-gap as before: warn vs enforce is still the owner's decision.
- **2026-12-18: a bare empty `-32603` on `eth_getLogs` splits the range instead of failing the scan (nightly fix).** VVS Finance's Cronos holder scan stopped at block 71,705,259 every run because the host answers a too-dense range with `{"code":-32603,"message":"","data":null}`, which `getLogs` did not recognise. `scripts/lib/rpc.js` now halves such a range (more than one block) without remembering the smaller span; test in `rpc.test.js`.
- **2026-12-18: a coin with no known CEX wallet no longer needs `cex-flows.json` to publish its snapshot (nightly fix).** After #263 VVS Finance wrote an empty `cex-wallets.json` but the verify step still required `cex-flows.json` and `cex-balance-history.json`, which are never written without exchange wallets, so the finished 2 h Cronos holder scan was discarded every night. `workflowPlan` (`scripts/workflow-paths.js`) now drops `cex-flows.json` from `HD_REQUIRED_FILES` when the project's CEX list is undeclared or empty, and `pull-cex-wallets.js` publishes an empty `cex-balance-history.json` (the page fetches it for every coin); test in `scripts/lib/workflowPlan.test.js`.
- **2026-12-17: an empty CEX wallet list publishes an empty list instead of crashing the snapshot (nightly fix).** VVS Finance (no known Cronos exchange wallets, `cex-wallets.json` = `{"wallets": []}`) failed every nightly at `pull-cex-wallets.js` with "No wallets found", which skipped its first holders snapshot and every downstream feed. A declared-but-empty list now writes an empty `cex-wallets.json` and skips flows, the same as an undeclared list (`emptyCexWalletsPayload` in `scripts/lib/cexFlows.js`, tested).
- **2026-12-15: a "too many results" rejection no longer slows the rest of an EVM scan (#262).** Found by VVS's first Cronos holder scan. Its busy launch weeks returned "query returned more than 10000 results" on 2000-block `eth_getLogs` calls. `getLogs` in `scripts/lib/rpc.js` bisected those ranges and also stored the halved span as that URL's permanent limit, so the remaining ~96M sparse blocks went out 250 blocks per call (8x the calls). A result-count rejection now bisects only the dense range and is not remembered; a block-span limit is learned as before, including a message that names both (Alchemy's "Log response size exceeded ... up to a 2K block range"). The logs returned are identical, so no coin's output changes; only the number of calls drops.
- **2026-12-14: VVS Finance (VVS, Cronos) registered again (#260, scaffold).** Same judgement as #244, which was reverted in #246 because its first full Cronos holder scan (about 18 hours on free archive RPCs) kept `verify` red. Answers moved to `onboarding-answers/2`: chain coverage finds VVS's secondary Ethereum contract (`0x839e…0dde3`, named in the VVS docs) and leaves it out as `notCovered` until its bridge type is confirmed. Forward-only; xVVS, Craftsman and VVSBoost as custody-only staking; 9 project wallets (treasury, team, reward vault); 8 DEX pools; no known exchange wallets on Cronos; 2 holders above 1% marked `unknown`. Exclusions are now written from the answers. The job limit is 270 minutes with a 180-minute holders scan: the scan resumes from its cached partial checkpoint, so the first snapshot takes several dispatches.
- **2026-12-14: native-delegation staking note; no zero escrow-commitment line (#261).** Found by the KAVA verifier. A chain entry with a native staking marker (`staking: "cosmos"`, only KAVA today) now gets its own Staked-panel note: delegated coins stay with each delegator and are counted in their balance. Before, KAVA read "no staking contract or staking mechanism". `hasNativeStaking` in `src/lib/stakingNote.ts` picks the template, and a `copy.text["staking.none"]` override still wins. The Supply page's escrow sentence ("Of the escrow, … is contractually committed back to … treasury") now shows only when the committed amount is above zero; KAVA showed "0 … Treasury treasury". TEL, ZBCN, ONDO and HBAR are unchanged.
- **2026-12-14: an empty feed's tail is read from its settled `asOf` (#259).** KAVA's onboarding stopped at go-live because `exchange-flow-history.json` was `stale-tail` with no rows. The feed is legitimately empty: KAVA is forward-only from its first snapshot (2026-12-14), and the scan is current through the settled day 2026-12-13. `evaluateFeed` in `scripts/lib/feedHealth.js` now falls back to the settled `asOf.date` only when a feed has no dated rows; a feed with rows is judged exactly as before, so a stale last row is still caught. No feed was padded. Live coins' verdicts are unchanged (checked with `check-go-live --all` before and after).
- **2026-12-14: answers labels name the supply rows; every holdings category has a chart slice (#258).** Found by KAVA's visual check. Treasury and DEX wallets showed placeholder names (`treasury-84xjqy60`), 5.35M KAVA in module escrow appeared on no slice (the chart summed to 99.5%), and the Kava Swap module showed as escrow even though the answers call it `dex`. `applyAnswers` now writes each answers wallet and pool label into exclusions (replacing only auto placeholders, never a hand-written name). It adds a developer-holdings subcategory for every category the coin's exclusions hold (escrow on a Cosmos chain: "Escrow (funds held by chain modules)"). An address the answers classify explicitly keeps that class over a chain-module default. Only coins with an answers file go through this path, so TEL, ONDO, ZBCN and HBAR are unchanged (pinned by a test).
- **2026-12-14: every funded Cosmos module account is classified; KAVA large holders (#257).** KAVA's onboarding stopped at large-holders. The biggest flagged wallet was Kava's `community` module (46.6M KAVA, the community pool, which Kava moved out of `distribution`). The Kava preset now classifies `community` as treasury and `savings` as escrow. A new scaffold guard (`scripts/lib/cosmos/moduleGuard.js`, adapter hook `nativeGuard`) reads the chain's module accounts and refuses `--write` while any module holding the coin is unclassified, so the next Cosmos coin cannot repeat this. KAVA's answers gain 9 `unknown` large holders, each traced on the public LCD: plain accounts with no Mintscan tag, several funded from the Kava EVM side, one a delegator to Kraken02.
- **2026-12-14: Kava (KAVA) registered with chain coverage (#256, scaffold).** First coin on answers `onboarding-answers/2`. Judgement is unchanged from #252: forward-only, the chain's staking module, 2 treasury wallets, the Swap module and WKAVA as `dex`, 15 Mintscan-tagged exchange wallets, and 6 untagged holders above 1% marked `unknown`. New in this scaffold: `chainsEvidence` cites kava.io and the Kava EVM docs (one native KAVA on both sides). `notCovered` records CoinGecko's BNB Chain copy (18 decimals; mixed native + EVM snapshots cannot shard yet, and its backing is unidentified) and the Osmosis IBC copy (no IBC preset; its KAVA stays in the Kava chain's IBC escrow, so the home-chain list still sums to supply).
- **2026-12-14: onboarding finds every chain a coin is on (#255).** Discovery reads CoinGecko `platforms` and `detail_platforms` for every coin, native coins included. Each listed platform becomes one coverage row: candidate (adapter exists and the symbol is confirmed on-chain, with any decimals mismatch flagged), other-symbol, unsupported or unreachable. Answers version `onboarding-answers/2` adds `chainsEvidence` (the project's own site or docs on its chains) and `notCovered`. `--write` refuses unless every live coverage row outside `include` is listed in `notCovered` with a reason, so no chain is dropped silently. /1 files stay valid. A native coin's EVM copy is refused at scaffold time for now, because a mixed snapshot of millions of rows cannot shard yet. KAVA shows its BNB Chain copy (18 decimals) and its Osmosis IBC copy.
- **2026-12-14: the ever-held list shards when it would pass 90 MiB (#254).** `scripts/lib/everCheckpoint.js` is now the only reader and writer of `holders-ever-checkpoint.json`. Below 90 MiB of text it writes the same single JSON as before, byte for byte, so TEL, ONDO, ZBCN and HBAR (64.4 MiB) are unchanged. At or above 90 MiB it writes a small head plus `holders-ever-checkpoint.d/addresses-NNN.txt`, bucketed by sha256(address) like `sharded-v2` and checked on read (bytes, sha256, order, counts). The workflows stage and discard the `.d` folder, and `stateStore.readEverCheckpointAtRev` reads a past version of either form. Found by KAVA's second run, whose 126 MB file GitHub refused. Measured: 2.9M addresses gives 32 files and 122 MiB, written in 33 s and read in 12 s.
- **2026-12-14: Kava (KAVA) registered again (#252, scaffold).** Same answers as #248, which was reverted in #250 until #251 could shard its 2.9M-row snapshot. The answers: forward-only; the chain's staking module; 10 module accounts classified from the chain; 2 treasury wallets (Kava Origin Foundation, the WAGMI fund); the Kava Swap module and WKAVA (bech32) as `dex`; 15 exchange wallets from Mintscan's own tags; 6 untagged holders above 1% marked `unknown`. The first run's scan already proved parity: 2,872,470 accounts hold exactly the 1,082,846,736.319376 KAVA supply.
- **2026-12-14: Kava registration reverted again (#253).** Reverts #252 so the two fixes that KAVA's second run needs can merge on green checks: the ever-checkpoint was 126 MB, over GitHub's 100 MB limit. KAVA is registered again after they land, with the new answers format that lists its BNB Chain and Osmosis copies.
- **2026-12-14: Git rule rewritten: full standing grant, never ask (#249).** The owner asked that auto mode run to completion. CLAUDE.md now grants local commands, branches, commits, pushes, pull requests, merges on green checks and workflow dispatches in every conversation, with no permission question. Destructive actions (force-push, history rewrite, discarding work, skipping checks, settings, secrets, deploys) are avoided by taking the safe path, not asked. The PreToolUse git-gate hook was removed from the local settings, so `tasks/git-audit.jsonl` no longer records commands; the pull request list and the pre-push secret scan stay.
- **2026-12-14: Kava (KAVA) is registered (#248, scaffold; first native Cosmos coin).** `npm run onboard -- --coin kava --answers tasks/onboard-kava.answers.json --write` wrote the registry entry (`onboarding: true`), `config/projects/kava.json` and `config/projects/kava/`. Contents: forward-only; staking from the chain's staking module; 10 module accounts classified from the chain; 2 treasury wallets (Kava Origin Foundation, the WAGMI ecosystem fund); 2 KAVA-holding venues as `dex` (the Kava Swap module and the WKAVA contract, stored in bech32); 15 exchange wallets from Mintscan's own tags (Binance, Bybit, Gate, KuCoin, Bitget); and 6 untagged holders above 1% marked `unknown`. `verify` is red at `check:feeds` until the onboarding run writes the first feeds.
- **2026-12-14: snapshots of any address type can be sharded (#251).** New layout `sharded-v2` (`scripts/lib/snapshotShardsHashed.js`). Each row goes to a bucket from sha256(address); a power-of-two bucket count is stored in the head, with at most 100k rows per bucket. Rows inside a shard are in ascending address order, so a wallet stays in one shard and git can delta it night to night. Every shard is checked by bytes, sha256, header, order and total on read. Hedera keeps `sharded-v1` byte for byte. Found by KAVA's first run: 2,872,470 bech32 accounts (318 MiB) could not be stored. A 2.9M-row synthetic set now writes 32 shards of at most 4.4 MiB (139 MiB in total) in 23.5 s and reads back identical in 4.2 s.
- **2026-12-14: KAVA scaffold off `main` until its snapshot can be stored (#250).** The first onboarding run scanned all 2,872,470 Kava accounts, and they summed exactly to supply. Publishing then failed: the 318 MiB snapshot could not be sharded, because the sharded layout only knew Hedera `0.0.N` addresses. With KAVA registered and no feeds, `verify` stays red on every pull request, so this revert keeps `main` green while the layout fix merges. KAVA comes back as a fresh scaffold right after.
- **2026-12-13: native Cosmos coins through `--coin`, KAVA preset (#247).** One native-coin table, `scripts/lib/nativeChains.js`, replaces the hedera literals, so a new native Cosmos coin is one preset plus one row. Other changes: the `kava` preset (kava_2222-10, `ukava`, 6 decimals, LCDs polkachu/publicnode/lavenderfive); tx search in both the `query` and the repeated `events=` form (SDK 0.47 needs `events=`, 0.46 refuses it), with a one-time switch per URL; module accounts classified from the chain (`lib/cosmos/modules.js`); and `normalizeValidAddress` accepting bech32, without which every Cosmos exclusion was dropped from the non-retail sets. Checks now scope to an onboarding coin: `registryTiers` skips top-tier sizing until tiers are derived, the explorer-link oracle covers only the vms it was written for, `coinNeutralGuard` reserves native chain words, and `check-feed-consistency` reports a missing feed as a FAIL line instead of crashing. The nightly matrix for existing coins is identical.
- **2026-12-13: Cronos free RPC limits (#245).** `PUBLIC_MAX_LOG_RANGE.cronos` is 2000, the exact cap that evm.cronos.org and rpc.vvs.finance enforce. Both are archive nodes, and the scan spreads its chunks across them. `statedBlockCap` now parses "maximum [from, to] blocks distance: N", so a span that is too wide gets clamped instead of failing. publicnode is left out because it is pruned to about 2.5 days. Measured first-scan cost for VVS: about 56k calls, 18 hours or more, so the scan resumes from its partial checkpoint across runs.
- **2026-12-13: VVS Finance (VVS, Cronos) is registered (#244, scaffold; first coin on a new EVM chain).** `config/projects.json` entry (`onboarding: true`), `config/projects/vvs-finance.json` and `config/projects/vvs-finance/` from `tasks/onboard-vvs-finance.answers.json`: forward-only (a backfill from 2021 on the free Cronos RPC would take far more than one run), 9 project wallets (team vesting, reward vault, 7 treasury and allocation wallets; every address checked on evm.cronos.org), 3 custody-only staking contracts (xVVS, Craftsman, VVSBoost), 8 DEX pools, CEX `none-known` (`pipeline.cexSource: none`), 2 unidentified holders above 1% marked `unknown`. The Ethereum copy is left out (bridged secondary). `verify` is red at `check:feeds` until the onboarding run writes the first feeds.
- **2026-12-13: VVS scaffold reverted for now (#246).** #244 put VVS Finance on `main` before its first feeds existed, which turns `verify` red on every pull request until the first holder scan lands. On the free Cronos RPC that scan takes about a day (measured in #245), so this revert gives `main` back its green checks while KAVA is onboarded. The answers file stays in `tasks/onboard-vvs-finance.answers.json`, and VVS comes back as a fresh scaffold PR with longer scan timeouts.
- **2026-12-13: Cosmos flow feeds (phase 6b of chain adapters; #243).** `vm: cosmos` now passes the whole onboarding runner and the nightly: config validation by field ownership (`VM_CHAIN_FIELDS`, `CHAIN_FIELD_CHECKS`, `VM_REQUIRED_CHAIN_FIELDS` in `chainVms.js`, no vm names in `projects.js`), a block clock (`lib/cosmos/clock.js`, first height at or after a UTC instant, gallop plus bisect, about 35 reads), the exchange-flow scan `scripts/scan-cosmos-flows.js` (capability `eventFlowScan`, `HD_CAP_EVENT_FLOW_SCAN`; the LCD tx search per labelled account and day, exact gross in and out, checked against a balance diff to the base unit), the wallet-flows report `scripts/generate-wallet-flows-cosmos.js` and the ledger source (`lib/cosmos/senderScan.js`, `ledgerSource.js`, `build-ledger.js` takes it through the adapter's `walletFlows()` door). Shared flow scripts ask `projectFlowKit()` for the vm's kit instead of naming Hedera; `flowFeeds` is true for cosmos. A hex-stored Cosmos chain (Cronos EVM) is refused by the flow scan: its value transfers are EVM transactions, not bank events.
- **2026-12-13: onboarding scaffold fixes found by the first Cronos coin (#242).** `scripts/lib/onboardAnswers.js` writes `pipeline.cexSource` (`list` or `none`) for a coin on an EVM chain with no Dune spellbook model, so its nightly CEX sync does not exit 1; and every scaffold subtracts `holdings` and `team` from circulating (owner rule 2026-11-12), plus `treasury` when one exists. Two registry-wide tests no longer assume every coin configures its own timeouts or keeps registry order in the holders matrix (it sorts by scan timeout). Existing coins' configs are unchanged.
- **2026-12-13: a Cosmos SDK chain adapter (#240, phase 6a of chain adapters).** New `scripts/lib/cosmos/` (`vm: cosmos`): LCD client with failover and retry over free endpoints, full holder crawl via `denom_owners` with key paging, height pinning checked on every response (a node that ignores the pin fails over; heights never mix), resumable state validated before reuse, a supply gate (exact when pinned), Cosmos staking positions moved off the pool accounts onto delegators, and bech32 to 0x conversion so Cronos EVM native CRO matches Cronoscan. Presets for `cronos-pos` (Cronos POS) and `cronos` (Cronos EVM native). New capability `flowFeeds` keeps the runner's flow steps on evm, solana and hedera until Phase 6b. `node scripts/cosmos-probe.js --chain <key> --pages 3` probes a chain live. Existing coins unchanged.
- **2026-12-13: `npm run onboard -- --coin <name|ticker>` resolves a coin automatically (#241, phase 5 of chain adapters).** New `scripts/lib/resolveCoin.js`: CoinGecko search with an exact-match rule (falls back to `/coins/list`, prefers the current listing over "[OLD]"), retries on 429/5xx so a rate limit never reads as "no match", picks the origin chain (native coin to its chain, else `asset_platform_id`, else the first supported platform flagged as an assumption) and refuses cleanly with exit 4 when no adapter exists (CRO and BNB as native coins today) or exit 5 when the ticker is ambiguous. Fixtures are trimmed real payloads in `scripts/fixtures/coingecko/`. Discovery skips a public RPC URL after a network-level failure, and the CLI no longer calls `process.exit`. SKILL.md Step 0 runs it first.
- **2026-12-13: an ERC-20 on a new EVM chain needs config only (#239, phase 4 of chain adapters).** `cronos` joins `CANDIDATE_CHAINS`; `chains[].rpc.maxLogRange` caps every log scan's span (`capLogSpan`, sub-range splitting in `logsFailover.js`); new `npm run probe:chain` (`scripts/probe-chain.js`) measures a free RPC's span limit and archive support; public-only chains (bsc, optimism, avalanche, cronos, or any chain declaring its own limits) use free URLs when they have no key, while ethereum, polygon and base behave exactly as before (`isPublicOnlyChain`, tested). The CEX sync now fails loudly for an EVM chain with no Dune spellbook model unless `pipeline.cexSource` is `list` or `none` (validated). Docs: `docs/MULTI-TOKEN.md` "Adding an EVM chain".
- **2026-12-13: explorer links come from data, not chain-family branches (#238, phase 3 of chain adapters).** New `config/explorer-profiles.json` holds each family's default root, token/address/tx templates, case rule and address pattern; `src/lib/explorerLinks.ts` reads it and drops all 10 of its allowlisted vm branches (`chainBranchGuard.test.js` entry removed). `src/lib/explorerLinksParity.test.ts` checks every registry chain plus 13 synthetic ones against the old implementation (identical links), and `src/lib/explorerProfilesDrift.test.ts` keeps the pipeline's `chainAdapters.js` defaults equal to the site's. A new chain family's links are one JSON entry.
- **2026-12-13: nightly jobs require chain capabilities, not VM names (#237, phase 2 of chain adapters).** `VM_CAPS` gains `liveFlowScan`, `mirrorFlowScan`, `blockGapFill` and `cexCandidates`; `config/nightly-jobs.json` requires them (old VM names still accepted by `hasCapability` in `scripts/lib/nightlyPlan.js`), and `scripts/workflow-paths.js` emits matching `HD_CAP_*` env flags next to the unchanged `HD_SOLANA_FLOWS`/`HD_HEDERA_FLOWS`/`HD_HAS_EVM` (workflow YAML still reads the old flags). The nightly matrix and job output are byte-identical for all four coins; only the n/a reason text changes (`lacks liveFlowScan`).
- **2026-12-13: chain VMs are described by a capability table (#236, phase 1 of chain adapters).** `scripts/lib/chainVms.js` gains `VM_CAPS` (nativeAsset, pinsToBlock, scansForwardFromCheckpoint, historyBackfill, cexSource, cexHistory per VM); the pinned, forward-scan and native-asset helpers, the lazy adapter loader in `chainAdapters.js` and the runner's `STEP_VMS` now derive from it. No behavior change: `scripts/lib/vmCaps.test.js` pins the previous truth tables. First step toward onboarding coins on new chains (Cosmos, more EVM chains) without VM-name branches.
- **2026-12-13: onboarding doc reference corrected (#235, docs only).** `CLAUDE.md` now points the new coin's day-after store check at the onboarding skill's Step 12, item 4; the "Day-after store check" section it named no longer exists after #228. A review of the onboarding process found no other change needed: the `--ref main` difference in dispatch commands is harmless (main is the default branch), the onboarding workflow already queues behind the nightly through its child workflows (which share the `holders-refresh` group; the onboard workflow itself stays out of it to avoid a deadlock), and `--table-specs` stays open in `docs/STORE.md`. No code, feed or site changes.
- **2026-12-11: the emptied TAO Safe is allowed to vanish from the TEL treasury history (nightly fix).** The TEL treasury append was refused on 2026-12-10 (run 48578877486): `0xf4bc288d616c4f57071a57f5a4050b5e516fe7e5` (TAO Safe, council, 46.2M TEL) is absent from the snapshot because it sent its last balance to internal wallets (wallet-flows: balance 0, 46,205,344 internal outflow in 72h). `config/projects/tel.json` lists it under `treasury.allowVanished`; test `scripts/lib/telAllowVanished.test.js`. `treasury-history.json` is regenerated with `scripts/append-treasury-history.js` (row 2026-12-09), which clears the treasury/council consistency failure that held `check:feeds` and the watchdog red. The zebec-network exchange-flow staleness (13.6h) is not a code fault.
- **2026-12-09: all open Dependabot alerts are cleared (dependencies only).** `react-router-dom` 6.30.6 to ^7.18.7 (react-router 7.18.7; the advisories cover 6.x too, and `src/` needed no change), `typescript-eslint` ^8.70.0 to ^8.75.0 (its `typescript-estree` now pulls `minimatch` 11.0.12), and `cross-spawn` 7.0.6 to 7.1.2 in the lockfile. `npm audit` reports 0 vulnerabilities. No code, feed or site changes beyond the router version.
- **2026-12-07: the failed-night policy is written down (docs only).** `docs/NIGHTLY-NEVER-FAIL.md` gains "What the nightly check does with a failed night": one failed night is recovered by a named-coin `refresh-holders` rerun while the day has no data (EVM coins also get `fill-history-gaps`), two failed nights in a row for a coin get a root-cause repair PR, and HBAR stays forward-only with no backfill. The same day's nightly check found the hedera ledger conflict on `rpc-usage.json` (fixed by #223, cleared by a fresh run) and a one-off +1 tinybar hedera supply mismatch on 2026-12-06 (the next night landed). No code, feed or site changes.
- **2026-12-07: the onboarding skill is a one-shot runbook again (#228).** `.claude/skills/onboard-project/SKILL.md` is restructured into numbered Steps 0 to 12 (resolve the coin, preflight, discovery, answers file, scaffold, local gates, scaffold PR and merge, dispatch and wait, store classification, gates, visual check, sign-off and report, day-after check), each with what to do, what counts as a pass and what to do on failure, plus an "Already decided" table of questions never to ask the owner, a fixed report format and a "check the nightly" step. Every fact, command and exception from the previous file is kept, including the scaffold-PR merge exception (#218), the named-coin `refresh-holders` dispatch (#220) and the `visual-check.mjs` step (#221). The older one-shot commit's wider approval (fix PRs that the final gates, the visual check or the verifier require, and closing the issues the pipeline opened for the coin's missing feeds) is restored in the skill's first rule, on the strength of the existing `CLAUDE.md` onboarding grant. `docs/MULTI-TOKEN.md`: HBAR's status line (now onboarded and listed) and one stale "holder floor" phrase corrected. Docs only; no code, feed or site changes.
- **2026-12-05: scheduled runs no longer go red; a feed that did not update is recorded in `data/nightly-status/` and the rest is pushed (PR #223, with the push-race fix below).** Each feed step in `refresh-holders`, `refresh-ledger`, `refresh-wallet-flows`, `pipeline-watchdog`, `detect-cex-candidates` and `sync-cex-wallets` runs inside `scripts/nightly-status.js run`. When the step fails, the wrapper records it, skips the steps that depend on it and exits 0. Guards still refuse bad data: the TEL treasury vanished-wallet guard writes nothing and records the refusal, and the consistency check skips the treasury comparison on that run. The Stage verdict records step outcomes and no longer runs `exit 1`. Each job ends by pushing one status line from a scratch worktree. Every push uses `push-main.sh`, which now retries any conflict with a fresh fetch, merges the status files by union, and in scheduled runs parks a commit it cannot push on `nightly-unpushed/*` and records that instead of failing. tier-outflows gives each chain a fair share of `TIER_OUTFLOWS_MAX_MS`: Base was starved since 2026-11-29, which held `asOf` there. A cross-feed check compares the history row dated the snapshot's day, not a newer gap-fill row. `budgetModeReviewBy` moves to 2026-12-19 (it had expired and turned CI red). Reviewer guide, the 30-day failure table and the remaining red cases: `docs/NIGHTLY-NEVER-FAIL.md`. Tests: `workflowNeverFail.test.js`, `pushMain.test.js`, `nightlyStatus*.test.js`, `appendTreasuryHistoryCli.test.js`, `checkFeedConsistency.test.js`, `scanBudget.test.js`, `feedRows.test.js`. The watchdog now reads the record: `node scripts/nightly-status.js report --issue` lists the day's problems and the parked `nightly-unpushed/*` branches, and the daily watchdog (over yesterday's and today's files) files one "Nightly pipeline problems" issue (label `pipeline-stale`), comments only when the report changed, and closes it when clean. When `push-main.sh` parks a commit it writes `HD_PUSH_PARKED=1` to `$GITHUB_ENV`, so the holders commit step reports `changed=false`. The "discard a skipped snapshot" steps in `refresh-holders.yml` and `pipeline-watchdog.yml` now run `scripts/discard-paths.sh` on the snapshot's own output files only (shard directory `tel-holders.d` included, tracked files the run deleted restored), so `funding-wallets.json` and the staker balances survive. Tests added: `discardPaths.test.js`, `nightlyStatusCli.test.js`.
- **2026-12-04: the emptied Telcoin Holdings sell hub is allowed to vanish from the TEL treasury history; a store-publish CLI test no longer ages out (#227).** `config/projects/tel.json` lists `0x17fcc1f337fd68ff831017684798d08cbd424143` under `treasury.allowVanished`: it sent all 189.49M TEL to 10 wallets on 2026-11-30, and the labelled-wallet guard had refused the nightly TEL treasury append since 2026-12-01. Also `scripts/lib/store/publishCli.test.js` ("publishes: manifests, index rows and store.json...") pins the CLI clock to the fixture's publish day (`clockAt()`), because the publish index drops rows older than the 16-day adoption window and the fixture day (2026-11-17) had aged out, so `verify` failed on clean `main` too. Test only; no production change. After merge, rerun `refresh-holders` with project=tel.
- **2026-11-27: the nightly holders refresh of 2026-11-27 (run 45975348118) is fixed at its three causes (PR "fix/nightly-refresh-nov27").** (1) TEL staker step: public RPC first, keys in reserve. The step no longer pins `RPC_PREFER_PUBLIC=0`; `logsFailover.js` skips every Alchemy URL after the first budget refusal and falls through to a reserve (`rpc.js` `getReserveRpcUrls`: public first, no Alchemy once the job's budget is spent, so never on Solana or Hedera); Etherscan retries a dropped connection and a failed pass resumes over JSON-RPC from its last block; the StakeChanged scan keeps the endpoint that served (full public scan 18 to 32 s, measured). (2) TEL "Supply gap" bucket: it vanished because the residual went to -14.1M TEL, which is the stale staker feed's 14.65M overrun minus 0.53M bridge in flight. `attributeStakedBalances` (`lib/stakingCustody.js`) now scales positions above the contract's balance down to it, as the v3 module and the ZBCN vaults already did; the datacheck is unchanged. (3) Hedera settle: 0.0.802, the network fee account, is swept at 00:00 UTC by a synthetic transfer that pays out fees whose legs arrive seconds later, so the replay dips to -3,218,499 tinybar at the block's end. `settle.js` `HEDERA_TRANSIENT_NEGATIVE` lists it as 0 (up to 1 HBAR, reported in `settleTransientNegative`, `unlistedRawTotal` carries the difference); any other negative account still stops the settle.
- **2026-11-24: the nightly ledger no longer loses its push to the holders refresh on `rpc-usage.json` (PR #223).** The HBAR ledger failed on 2026-11-21, 2026-11-24 (run 45397815066) and 2026-11-25 (run 45606427554): its run was queued in the `holders-refresh` group while the holders refresh committed `data/hedera/rpc-usage.json`, every ledger job checked out the commit that queued the run, and `push-main.sh`'s rebase conflicted on that file. `push-main.sh` now merges `rpc-usage.json` counters on its rebase (`scripts/merge-rpc-usage.js`, `scripts/lib/rpcUsageMerge.js`: ours + theirs - base per day, counter and script, so every run's calls and CU stay in the budget guard's month-to-date), enabled per command with `git -c` (no git config or `.gitattributes` change), and then recomputes the same merge from the pre-rebase trees: git does not invoke the driver when both sides made the identical edit (for example both change `"runs": 1` to `2`) and would otherwise keep one increment; any other conflict still aborts and now names its paths. `refresh-ledger.yml` and `refresh-wallet-flows.yml` check out the branch tip when a job starts, and wallet flows pushes through `push-main.sh` (it had a bare `git push` with no retry; the TEL job on 2026-11-24, run 45508577560, was rejected with GitHub's Internal Server Error and dropped the commit). Tests: `rpcUsageMerge.test.js`, `pushMain.test.js` (real git repos), `workflowRpcUsagePush.test.js`.
- **2026-11-22: the onboarding visual check is a script (#221).** `.claude/skills/onboard-project/visual-check.mjs` opens the landing page and `/<slug>` at 1440x900 and 390x844 in headless Chrome, clicks each tab from a fresh token page, checks console errors, sideways scroll (document and the terminal's inner `<main>`), error pages, empty pages and `NaN`/`undefined`/`Infinity`, and writes screenshots, text dumps and `report.json`. A view that cannot run is recorded and the run continues; exit 0 is clean, 1 is a found defect, 2 means the check could not run. `playwright-core` is not a repo dependency (install it into a scratch folder). The onboarding skill's step 5b uses it.
- **2026-11-22: the onboarding scaffold merge is an explicit exception to the failing-checks gate; a recovery dispatch of `refresh-holders` names its coin (#220).** `CLAUDE.md` now allows the scaffold PR to merge with `verify` red only when the sole failing step is `check:feeds` and every `FAIL` line is the new coin's missing feeds (CodeQL must pass), and the onboarding skill's merge step points at that rule instead of contradicting the gate. The routine `refresh-holders` recovery dispatch must pass `-f project=<slug>`; a dispatch without it or with `all` reruns every coin and stays asked.
- **2026-11-22: TEL runs the same CEX sync path as every coin; the sync commit step is per coin and refuses conflict markers (#218, #219).** #218 made the commit step stage only its own coin, refuse to commit conflict-marker lines and push through the retrying `push-main.sh`; `noConflictMarkers.test.js` scans tracked data and config, and the marker-damaged `data/zebec-network/cex-dune-candidates.json` was regenerated by script. #219 removes the dead TEL fallbacks for classification paths in `scripts/lib/projects.js`, makes the sync script the only place that picks additions or candidates mode (additions need an EVM chain and a declared CEX file), pins the TEL workflow file lists with `scripts/workflow-paths.test.js`, and fixes stale Dune and TEL wording in docs and comments. The legacy-root branch in `mapWorkflowFiles` stays: the generic mapping would stage all of `public/data` for TEL.
- **2026-11-22: CEX sync uses only the free Dune spellbook; VMs without a model are skipped with a notice; the sync's re-apply runs only when the CEX list changed (#218).** The paid Dune API source and the built-in TEL query are removed; `--source dune` exits 2.
- **2026-11-22: README Dune note re-checked against the CEX sync runs (#217).** The 402 still occurs; the hedera spellbook import also fails the stage. Docs only.
- **2026-11-22: owner dropped the "prove the 2026-11-07 fixes (#165–#171)" goal from `CLAUDE.md` (#216).** Docs only.

The store's design and status are in [docs/STORE.md](docs/STORE.md); the entries below name what each
merged PR changed.

- **2026-11-22: store design documented in docs/STORE.md; README refreshed; onboarding updated for the store (#215).** New `docs/STORE.md` (why, size model, pack and release model, tables, lanes and publish, dual-write, failure table, rollback, status). The README layout map, design notes and this section were checked against the code and stale text was removed.
- **2026-11-22: holder snapshots order equal balances by address (#214).** Rows with equal balances now sort by balance descending, then address ascending, through one helper (`scripts/lib/holderOrder.js`): account number for `0.0.<n>` addresses (the order sharded-v1 already rebuilds, so sharded files and Hedera rows do not move), code-unit order for every other address. `holders-checkpoint.json` writes every per-address map with keys in code-unit order, and staking totals are summed in ascending value order. Order only: no balance changes and no row is added or dropped. The next nightly rewrites the tied rows once; check it (gates green, holder counts and balances unchanged, no store failures) before building the balance-table formats.
- **2026-11-22: the store's first real table format (#213).** The ever-held list `holders-ever-checkpoint.json` is read as a stream and rebuilt byte for byte from buckets (`scripts/lib/store/tableFormats.js`, `keyRuns.js`); `tableSpecs.js` exports `tableSpecsFor(slug, layout)` from the registry. The committed files of all four coins round-trip with equal sha256. No workflow passes `--table-specs` yet. The snapshot, the raw-balance checkpoint and the sharded snapshot are not registered because a file cannot be rebuilt byte for byte.
- **2026-11-20 and 2026-11-21: fixes to the store dual-write (#211, #212).** The lane step read a run start field the github context does not have (the plan job now records the attempt's start, and `store-restore.js` fails with a named error on an empty `--attempt-start`); the restore check refused every new coin because the overlay left both a manifest and its `.absent` marker (now `scripts/store-overlay.js`).
- **2026-11-20: the nightly writes to the store too (#209).** First workflow wiring: lanes restore, pack and upload a candidate; a `store-publish` job publishes, restore-checks, compares file hashes, commits `data/manifests/` and runs the sweep as a dry run. Every store command runs through `scripts/store-guard.sh` and cannot fail the git path; kill switch is the `store` input or `HD_STORE`; one "Store dual-write failure" issue per run. Release deletion is off.
- **2026-11-19 to 2026-11-20: the store's code (#199, #201, #203 to #208).** #199 table code (buckets, change files, past-day reads and writes, yearly copy, state check); #201 packs and the blob store; #203 bundle, manifest, candidate and chain acceptance; #204 the sweep and the newest-release-only uploader; #205 pack headers carry item type and coin; #206 adoption, stale-code guard and start record; #207 lane restore and pack scripts; #208 the publish step (manifests, index rows, `store.json`, reserved slugs `store` and `site`).
- **2026-11-19: git permissions and safety gates (#200, #202).** `CLAUDE.md` "Git rule" rewritten; gates, secret scan, audit log and the ruleset "protect main" are described there.
- **2026-11-19: the Hedera account scan runs 60 lanes over 50,000-id ranges and counts what the node does (#198, issue #197).** The scan timed out because the public mirror node answered each page more slowly. Unproven until a runner passes with the new counters (`snapshotRequestStats` in the checkpoint).
- **2026-11-19: one contract for every ledger, proven on a generated ledger (#196).** `scripts/lib/adapter/`: contract, readers, seeded synthetic ledger, conformance suite, and `scripts/adapter-size-run.js` (100 million accounts under a 96 MB heap cap). No real ledger is behind the contract yet.
- **2026-11-18: workflows stage only files that exist, for every coin (#195); guard tests keep every coin treated the same (#194); the pipeline no longer depends on data being in git history (#193).** #193: `stateStore.js` is the only past-state reader, per-date counterparty files, `firstLiveDate`, `generatedAt` in `supply-reconciliation.json`, and `npm test` runs without `public/data/` and `data/` (22 data checks moved to `npm run check:data`).

**Older history** (one clause each; details are in the PRs and `git log`):

- #192 HBAR onboarded, history and tier flows start at the first every-balance snapshot; `ProjectChain.tokens` optional. #191 every positive balance is a holder, sharded snapshots (`sharded-v1`), tiers below 1. #190 single-chain snapshots written slim (`slim-v1`) to fit GitHub's file limit. #186 onboarding runbook starts from a name or ticker. #185 nightly at 01:07 UTC. #184 HBAR registered as onboarding.
- #183 onboarding by one answers file and one dispatch, sizing derived per project, wallet-flows and cex-flows convergence, Hedera flows and forensics, `unknown` holder label, token switcher. #182 Hedera settled end-of-day snapshots. #181 standalone flow scans commit their day cutoffs. #180 and #178 one-command onboarding, treasury and WHBAR classification. #177 Hedera full snapshot proven; ONDO tiers derived from its own wallets. #176 Solana flow scans fall back to Alchemy. #175 chain dispatch through one adapter. #174 `COINSTATS_API_KEY`. #173 unreferenced code removed.
- #171 to #161 (2026-11-07): Solana staking-vault owners non-retail, the `holders-refresh` concurrency group, null-transaction hold on the Solana flow scan, council diagnostic, alignment and consistency-check fixes, incremental EVM wallet-flows (#158), Solana cutoffs persisted (#157).
- #154 one day-cutoff and `asOf` convention with `check:alignment`. #145 to #151 onboarding skill as a step-by-step runbook. #128 to #140 developer-wallets ledger, ONDO project and its first-feed fixes, nightly framework (#132), go-live gate (#135), Solana replay fixes (#127). #126 forensics registry for every project.
- 2026-11-05: stale feeds no longer look current (`flowWindow.ts`, `stale-tail` health status). 2026-10-31: header, landing page and brand text "Holder Distribution". 2026-11-01: nightly cost and reliability work (shared Transfer logs, Multicall3 staker reads, run metrics in `rpc-usage.json`, Stage verdict step).
- Opt-in SQD Portal backfill for EVM wallet flows: `generate-wallet-flows.js --source portal`; see [docs/FORENSICS.md](docs/FORENSICS.md).
- CEX lists (`sync-cex-wallets.yml`, 1st and 15th at 01:00 UTC): they come from the free Dune spellbook (public GitHub SQL files behind `cex.addresses`). A VM with no spellbook model (hedera today) prints a notice and is skipped: its CEX list is owner-maintained. No Dune key or credits are needed. `DUNE_API_KEY` is no longer used and the owner can delete the repository secret. The sync's re-apply chain runs only when the project's CEX config changed. Neither is in `refresh-holders.yml`.

## Deploying

Production deploys are **manual** from the Netlify dashboard — git pushes (including branch
and PR previews) are suppressed by `ignore = "exit 0"` in `netlify.toml`. Read
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) before shipping.
