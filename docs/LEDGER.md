# Developer-wallet ledger

A gated, per-project ledger of every token and stablecoin move by a project's
developer wallets, over 24h / 72h / 30d / 90d windows.

## Files

| What | Where |
| --- | --- |
| Transaction types (labels, meaning, how identified) | `config/ledger-tx-types.json` (shared by scripts and UI) |
| Per-project config | `config/projects/<slug>/ledger.json` |
| Generator | `scripts/build-ledger.js` → `data/<slug>/ledger/ledger.json` + `ledger-checkpoint.json` + `limit-log.json` |
| Bot proceeds trace | `scripts/trace-bot-proceeds.js` → `data/<slug>/ledger/bot-proceeds.json` |
| Nightly workflow | `.github/workflows/refresh-ledger.yml` (02:37 UTC, after the 01:07 holders slot, shares the `holders-refresh` concurrency group, `[skip netlify]`) |
| Gate keys | `project-ledger`, `bot-proceeds` (`netlify/functions-src/ledgerSource.ts`) |
| UI | Supply → **Developer wallets** tab (`capabilities.projectWallets`), `src/components/projectWallets/` |

`data/` is never served publicly; the gate reads the committed file from GitHub
with `LIVE_DATA_GITHUB_TOKEN` after the password / admin check.

## Rules

- **Developer selling** = developer-wallet DEX sales + exchange deposits + the
  **developer-funded share** of bot-cluster sales (pro-rata by funding). `botCluster.sharePeriods` dates a change of funding source.
- **Separate organizations** (`entities` in the ledger config, optional): each developer wallet and the bot cluster
  name their organization in `entity`. The view shows each one's selling apart, and a transfer from one to the other
  is `entity_payment`: a payment, never a sale or an internal shuffle.
- **Price and volume** (`market` in the ledger config, needs `entities`): each run fetches daily CoinGecko prices and
  volume (all `volumeIds` added) and a benchmark. The Price tab compares days when `focusEntity` sold more than the daily limit
  with the other days. It reports timing only; the wording must never claim cause. A failed fetch keeps the last days.
- **Daily selling limit** (`market.limit`, optional; `scripts/lib/ledger/limits.js`): the lower of `share` of the average
  daily token volume over the `days` days before, and `maxToken`. Each organization is measured alone and together. `limit-log.json` is the permanent record: a
  finished day's limit is frozen when first written, and a day counts as within the limit only after every chain was
  read past its end (`checked`). `--rebuild` does not touch it. To change the rule, edit the config: only new days use it.
- **Holdings** (`scripts/lib/ledger/holdings.js`): what each organization's tracked wallets and bots hold, every token generation,
  plus `nativeChains` where the token is the native coin (TEL on Telcoin Network). Balances only: transfers and sales on a
  native chain are not read yet. A failed read keeps the last snapshot.
  The view shows it for `focusEntity` only: the Association's TEL on Telcoin Network sits in the issuance safe with bridge backing.
- **Network** (`network`, optional; `scripts/lib/ledger/network.js`): checks and balances for the network where the token is the
  native coin. Reads what left the governance reserve and every bridge transfer (LayerZero OFT events) from the network's RPC,
  and compares three records: transfer log, bridge balance, and the extra supply on the counted chains. Gated Over supply tab.
  `over` splits what is above the fixed supply by who got it: wallets that bridged out 1% or more of it are followed one step
  further through the ledger's events, and those rows stay in the checkpoint (`network.onward`) after the events age out.
- **Trading venues** (`market.pools`, optional; `scripts/lib/ledger/tradingVenues.js`): per chain, the token's DEX pools from
  GeckoTerminal (money in the pools; volume per UTC day of the three largest) and every exchange market from CoinGecko tickers
  (24h volume, spread, 2% depth). Both are keyless: about 17 calls, one every 6.5 seconds. Days stay in the checkpoint (`venues`),
  and a chain that cannot be read keeps its earlier days.
- **Pressure** (`scripts/lib/ledger/pressure.js`): the Today tab. Per day: what each organization and the watched wallets sold,
  on which venue (a DEX sale counts on its chain, an exchange deposit on Exchanges), price, all trading, trading per venue
  (Exchanges = all trading minus the pools) and all holders' net transfers to exchanges (public exchange-flow feed).
- **Supply plan** (`network.plan`, optional): the private count of the supply. Total = `network.supply` plus what left the
  governance reserve; `parts` without `done` are still planned. `upgradeLimit` is how much old token may be upgraded before the
  plan no longer nets out (read from `supply-reconciliation.json`, logged per day for the pace); `price` and `budget` are the
  plan's own assumptions, shown next to today's price. Entered by hand from the proposal.
- **Watched wallets** (`watch`, optional; `scripts/lib/ledger/watch.js`): outside wallets followed next to the organizations, for example
  ones an organization borrowed from. Shown on the Payments tab, never part of any selling total or the limit.
- **Deals** (`deals`, optional): one-off agreements between the organizations, entered by hand and never added to payments.
- **Layout**: a project with `entities`, `market` and `market.limit` gets one question per tab: Limit (answer, calendar, report),
  Price, Payments, Activity (everything else). Other projects keep the single page.
- `venues.zeroAddress` labels mints and burns as bridging for a token whose supply never really burns.
- A wallet or chain added to the config needs no extra step on EVM chains: the next run reads new activity first, then that
  wallet's whole history window (`scripts/lib/ledger/backfill.js`), over several nights if the time budget runs out. Until it
  is done the chain shows as partial and no new day counts as checked. `rescan` stays for repairs.
- Moves between developer wallets are `internal_shuffle`: listed, never in headlines.
- BitGo / Anchorage and escrow contracts are `custody`, not sales.
- Every event and every proceeds hop carries a tx hash.

## Providers

EVM: Alchemy `alchemy_getAssetTransfers` (keys from `.env.enc` via
`ENV_PASSPHRASE`, or `<PREFIX>_RPC_n`), Etherscan free tier as a count
cross-check (`ETHERSCAN_API_KEY`). Solana: `SOLANA_RPC_0` (Helius) then
`SOLANA_RPC_1` (public). A chain that fails keeps its previous data and is
marked stale in `coverage`; runs are incremental from the checkpoint.

## Running locally

```
node scripts/build-ledger.js --project tel --dry-run          # nothing written
node scripts/build-ledger.js --project zebec-network --max-tx 40 --dry-run
node scripts/trace-bot-proceeds.js --project tel --dry-run
```

Never commit `data/*/ledger` from a laptop; CI owns those files.

## Adding a project

```
node scripts/add-project.js --slug foo --name "Foo" --ticker FOO \
  --chain ethereum:0xTOKEN:18 --wallet 0xDEV:Treasury:treasury --dry-run
```

Writes the registry entry, `config/projects/<slug>.json`,
`config/projects/<slug>/ledger.json` and an empty wallet registry, validates
them, and prints the remaining manual steps. The nightly workflows pick the
project up from `config/projects.json`.

## Onboarding a new token in one prompt

```
node scripts/add-project.js --slug foo --name "Foo Network" --ticker FOO \
  --chain base:0xTOKEN:18            # or --chain solana:<MINT>:<decimals>
  --wallet <address>:<label>[:treasury|holdings|association]   # repeatable
```

That one command writes everything a token needs. No per-token code edits:

| Piece | Where | How it is picked up |
|---|---|---|
| Registry entry | `config/projects.json` | Route `/<slug>`, gate allowlist (`gatedSlugsFrom` in `netlify/functions-src/gatedProjects.ts`), workflow matrix (`workflow-paths.js matrix`) |
| Project config | `config/projects/<slug>.json` with `capabilities.projectWallets: true` | Supply → Developer wallets tab (`showsProjectWallets`), deep link `#supply/project-wallets`; explorer links from `chains[].explorer` (Solscan for Solana) |
| Ledger config | `config/projects/<slug>/ledger.json` | `refresh-ledger.yml` runs `build-ledger.js` + `trace-bot-proceeds.js` for every matrix project that has one |
| Wallet registry | `data/<slug>/forensics/wallet-flows.registry.json` | Wallet flows report |
| Gate keys | `project-ledger`, `bot-proceeds` → `data/<slug>/ledger/*.json` | Same for every project |

`scripts/add-project.e2e.test.js` scaffolds a fake EVM and a fake Solana token and asserts all of the above.

## EVM / Solana parity

Both VMs produce the same `ledger.json` and `bot-proceeds.json` schema and the same UI:

- **Transfers:** EVM via `alchemy_getAssetTransfers` (with the Swap-in-receipt flag). Solana via token-balance deltas: a seller that lost the token and gained a stablecoin or wSOL in the same transaction swapped.
- **Bot proceeds:** EVM uses `proceeds.js` (`traceSale`). Solana uses `solanaProceeds.js` (`traceSolanaSale`), which decodes wallet-held legs the same way the sales journal does. Native SOL and wSOL are folded into SOL. It follows up to `trace.maxHops` hops to a labelled stop. Both feed `summarizeProceeds`.
- **No mapped cluster:** the report is still complete. It has `status`, `evidence: null`, `chains: []`, an empty `summary` and `detection`.
- **Detection:** `botDetect.js` lists unlabelled wallets that developer wallets fund repeatedly. These are candidates only and never counted. Confirm one by adding a `botCluster` with its funding split.
- **Summary bullets:** every figure links to a type+window filter of the transaction list, with an `[n tx]` proof popover. Named entities link to their explorer address, with the chain shown. A claim backed by a single transaction links straight to it (`src/lib/ledgerClaims.ts`).

## Hedera (HBAR)

HBAR is registered as onboarding (2026-11-13); this branch is built and tested locally and has not run on GitHub.
`build-ledger.js` reads Hedera chains through `scripts/lib/hedera/ledgerSource.js` and the mirror node
(provider `hedera-mirror`), with the same `ledger.json` schema and UI.

- **Developer wallets** are the project-controlled treasury accounts of `exclusions.json`, the same sender
  set as the wallet-flows report (`docs/FORENSICS.md`, "Hedera"). 0.0.98, 0.0.800, 0.0.801 and 0.0.54 are not traced.
- **Event model:** each HBAR transfer into or out of a developer wallet becomes one ledger row, keyed by
  `<consensus stamp>:<in|out>:<wallet>:<counterparty>:<tinybar>`. A transfer between two developer wallets
  is kept once, as the sender's outflow, and classified `internal_shuffle`. A transfer to a CEX-list account
  is `cex_deposit`. Fees, staking rewards and failed transactions are not rows.
- **Not modelled:** swap decoding (WHBAR is a DEX venue with no look-through), a bot cluster and USD values on
  token rows.
- **Resume:** one cursor per stream of contiguous account ids, stamped with a hash of the sender set and the
  classifier version (a different set or version rebuilds). `LEDGER_HEDERA_MAX_MS` (default 40 minutes)
  stops cleanly; coverage then reports a partial chain and the next run resumes. Stored rows merge by `uniqueId`.

## TODO

- Move `data/<slug>/ledger/`, `data/**/forensics/`, the wallet lists in `config/` and the write-ups in `src/data/` out of this
  public repo.
