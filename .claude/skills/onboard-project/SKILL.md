---
name: onboard-project
description: One-shot runbook to put a new token (EVM, Solana, HBAR) on Holder Distribution from a name, ticker, contract address or mint. Follow the numbered steps in order, with no process questions to the owner. Covers resolving the coin, the answers file, the scaffold PR, the onboarding workflow, the gates, the visual check, the final report and the day-after check. Use when the owner names a coin and wants it on the site, or says "check the nightly" after an onboarding.
---

# Onboard a token

**Input:** a name, ticker, contract address or mint. **Output:** a `/<slug>` page where `npm run onboard:check -- --project <slug>` passes, a real visual check, and one report that tells the owner whether to deploy.

## How to use this file
Owner, 2026-11-14: "the next time we onboard, it's a one shot where I just tell you the name or ticker and you know how to do it all." This file is the how.
1. Do Steps 0 to 12 in order. Each step has **Do**, **Pass** and **If it fails**. Do not skip a step and do not reorder them.
2. Do not ask the owner how to do any of it. Naming the coin is the go-ahead for everything the onboarding needs (first rule under "Rules that hold in every step"): its scaffold PR and merge, the workflow dispatches, the fix PRs that the runner, the final gates, the visual check or the verifier require for that coin (merged on green), and closing the issues the pipeline opened for its missing feeds once they are fixed. Before you ask anything, look in "Already decided".
3. Stop and ask the owner only in these cases:
   - Step 0 finds two different coins that fit the name equally well.
   - Staking is `"unresolved"` (Step 3): a staking mechanism exists and you cannot verify its address.
   - The one owner-question pass in Step 3, for what discovery could not settle.
   - Anything outside the onboarding.

   A defect in another token, a pipeline or UI improvement or a schedule change is outside the onboarding. Do not fix it and do not stop for it: it gets one line in the report under "Not part of this onboarding".
4. Everything else that is uncertain is an assumption: it goes under "What I decided for you" in the report (Step 11).
5. Keep going while runs are in flight (Step 7 says how to wait). Do not end your turn with an offer to continue.
6. Research (wallets, pools, exchange lists) goes to Sonnet helpers, one per topic. Every address is verified character by character by you. A helper's finding is a claim: reproduce it in code or browser before acting.

Do not dispatch `refresh-holders.yml` by hand for a token whose nightly has already run that day: on 2026-11-14 a second run on the same day published `cex-flows.json` with no comparison (it has no previous snapshot). Check `gh run list --workflow refresh-holders.yml` first.

## Already decided (never ask the owner)
| You are about to ask | The answer |
|---|---|
| What label does this large holder get? I cannot identify it. | `"unknown"`. Never ask the owner for a label. |
| The scan is slow or the snapshot is large. Add a balance floor or a filter? | Never. Every address with a positive balance is listed. Slow scan: raise `pipeline.holdersScanTimeoutMinutes` and `pipeline.workflowTimeoutMinutes` in `config/projects/<slug>.json` (`scripts/workflow-paths.js` checks them). Large file: the writer shards it by itself from 50 MiB. |
| Is the new token part of the nightly? | Yes, automatically: the nightly matrix is built from `config/projects.json`, and `config/nightly-jobs.json` decides which jobs apply to it. Confirm with the commands in Step 11 and state it in the report. |
| GitHub starts the scheduled nightly hours late. Is that a problem? | No. One run per day is the rule, and when it lands does not matter. Raise it only if a UTC day gets no run at all. |
| Should I start now, or wait for the nightly? | Apply the timing rule in Step 1. If you wait, say so in one line and keep watching. |
| Which class is this project wallet? | Use the name rule under "wallets" in Step 3. Project-controlled wallets are never retail. |
| History backfill or forward-only? | EVM: the deploy date. Every other chain: `"forward-only"`, unless the owner asked for a backfill. |
| May I open the scaffold PR, merge it, dispatch the workflow, open and merge a fix PR that the runner, a final gate, the visual check or the verifier requires for this coin, and close the issues the pipeline opened for its missing feeds? | Yes. The first rule under "Rules that hold in every step" and `CLAUDE.md` approve exactly that. |
| `verify` is red on the scaffold PR. Merge anyway? | Only under the "Scaffold PR exception" in `CLAUDE.md` (Step 6). A fix PR merges on green only. |
| I found a problem in another token while working. Fix it? | Neither fix nor ask. One line in the report under "Not part of this onboarding". Known non-defect: TEL has no Base exchanges, so TEL has no Base rows in exchange-flow history. |
| Should I deploy? | Never. Deploys are the owner's manual step in the Netlify dashboard. The report says whether `main` is ready. |

## Rules that hold in every step
- When the owner names a coin to onboard, that request approves the scaffold PR and its merge, the workflow dispatches, the fix PRs that the runner, the final gates (Step 9), the visual check (Step 10) or the verifier (Step 11) require for that coin (merged on green checks), and closing the issues the pipeline opened for that coin's missing feeds once they are fixed. `CLAUDE.md` grants it: "A request to onboard a coin is itself the grant for everything the onboarding needs (`.claude/skills/onboard-project/SKILL.md`)." Keep a fix PR to what the failure needs, name the failing check in its body, and update `README.md` in it. A fix that touches shared code must leave the other tokens' outputs unchanged apart from timestamps. Anything outside the onboarding still needs a separate go-ahead, and the gated actions in `CLAUDE.md` stay gated.
- Every commit: author and committer `fabcrowd` + the GitHub noreply email through env vars, no Claude trailer, one PR that also updates `README.md` (project list, layout map, "Recent work").
- The holder balance must match what blockchain explorers show, for every token (owner, repo-wide, 2026-11-14). Never fix a size, speed or display problem by changing a wallet's balance. Every address with a positive balance is listed: no minimum-balance floor, and a contract is a holder unless a classification list says otherwise. A snapshot that is too large is fixed by its storage layout, never by fewer rows.
- Only verified addresses. Never guess a wallet, label or confidence. Every decision gets evidence (a URL or one sentence).
- Never use `--force` (needs `ONBOARD_FORCE=<slug>`; it rewrites every scaffold file).
- Never use the slugs `store` or `site` (reserved).
- Never print RPC URLs, keys or secrets. Name env vars only.
- No `npm run dev` or `npm run build` (they rewrite `public/sitemap.xml`). Use `npx vite --port <n>` and `VITE_LIVE_DATA=off npx vite build --outDir <scratch>`.
- Never hand-edit `public/data/`. Regenerate by script or workflow.
- No `pipeline.feedsPending`, `placeholder` flag, `breaksSeries` event or skip to hide a gap. Fix the cause.
- Dispatch only after the code is on `main` (a dispatch runs `main`). TEL stays byte-identical apart from `generatedAt`.
- Branch on `chains[].vm`, never on a slug.
- When the permission check refuses a command (a `gh workflow run`, a `gh run cancel`), do not work around it. Tell the owner and give the exact command to run with `!`.
- The answers file is the ONLY place judgement goes. Never hand-edit `config/projects/<slug>.json`, the ledger, exclusions, CEX list or wallet registry for anything the answers file covers: edit the answers and run Step 4 again (it merges, no `--force`). Every stop prints a `Fix:` block. Follow it literally.

## Store inputs (state them in the report; no questions)
The nightly also writes the coin to the store (dual-write since 2026-11-21; `docs/STORE.md`). Git stays the data path. The store needs two inputs from onboarding: H (holders estimate from the first snapshot) and the list of files the coin writes. The store handles size itself: the ever-held list is split into buckets by H once the workflow passes `--table-specs` (not yet; today every file is stored whole), every other file is stored whole, and there are no per-coin cases (`docs/MULTI-TOKEN.md` "Store dual-write for a new coin"). Reserved slugs `store` and `site` are refused (`SLUG_RE`); never use them. During the first nights the store may report pack failures until table formats cover the coin's files; that never blocks the git data path and is not a reason to hold the onboarding.

## Step 0. Resolve the coin
**Do:**
1. Run `npm run onboard -- --coin <name or ticker>` first. It does the CoinGecko lookup (exact name or symbol, best `market_cap_rank`), applies the origin rule (native coin, else CoinGecko's `asset_platform_id` when an adapter exists, else the first supported platform, flagged as an assumption) and prints the origin chain and address, the `include` candidates and any assumptions. On success it continues as `--address <origin> --chain <chain>` (or `--chain hedera` for HBAR). Exit 4 means refused (the coin lives only on chains with no adapter, or is a native coin of one); exit 5 means ambiguous (it lists the candidates).
2. Cross-check the printed address on the project's own site or docs before using it; an address from one source is not verified. Say which coin you picked and why (the output says).
3. Chains: most projects are on several. Open the project's own site or docs (a "chains", "networks", "bridge" or "contracts" page) and write down every chain it names, with the contract or denom where given. This is the second source for `chainsEvidence` (Step 3); CoinGecko alone is one source. A chain the project names that CoinGecko does not list still goes in the coverage (`notCovered`, Step 3).
4. The tool's origin is CoinGecko's view. If the project's docs say the token was first issued elsewhere (a bridged copy is a mirror), use that chain: rerun with `--address <addr> --chain <origin>`. The other chains' addresses are `include` candidates (Step 3).

**Pass:** you can say in one line which coin, which address, which origin chain, and why, and you have the project's own list of chains from its site or docs.
**If it fails:**
- Exit 5 (ambiguous), or two different coins are equally plausible: ask the owner which.
- Exit 4 (refused): say the reason in one line and stop.
- It cannot be onboarded yet: any other native coin (BTC, ETH, SOL itself), a Hedera token (`0.0.N`), a token on a VM with no adapter. Say so in one line and stop; building a new adapter is a separate job the owner decides. What can be onboarded: an EVM token (chains in `config/chains.json`), a Solana SPL or Token-2022 mint, and HBAR (`npm run onboard -- --chain hedera`, see "Hedera").
- It is already in `config/projects.json`: this is a rerun. Do Step 1, then go to Step 7.

## Step 1. Preflight
**Do:**
1. `git status` clean, on `main`, `git pull --ff-only`. If the tree is not clean, say what is modified and work around it without reverting anything.
2. `gh run list --limit 10`: nothing may be running or queued in the `holders-refresh` group (holders, ledger, watchdog, wallet flows, CEX sync, rebuilds and scans all share it; GitHub keeps one running and ONE pending run per group, and a third arrival cancels the pending one). An onboarding run holds that group for its whole length.
3. `gh pr list --state open`. Do not merge a change to `refresh-holders.yml` inputs or to `scripts/lib/onboardRun.js` while an onboarding run is in flight (it uses the runner it started with).
4. Timing rule. The nightly slot is 01:07 UTC and GitHub creates it hours late (it has landed 05:00 to 10:00 UTC). `gh run list --workflow refresh-holders.yml --limit 3` shows whether today's scheduled run (event `schedule`, today's UTC date) has completed.
   - Completed today, and the onboarding run will end before 01:07 UTC: go on.
   - Not created yet, queued or running: do Steps 2 to 6 now (they are local plus one PR), then wait for the nightly to complete before Step 7.
   - Length of a run: HBAR's two full balance scans take about 67 to 93 minutes each (measured locally), so an HBAR-size token (millions of holders) takes about 3 to 4 hours. An EVM or Solana token has not been timed on the runner; assume 3 hours.

**Pass:** clean tree on current `main`; you know whether Step 7 can start right away or must wait for the nightly.

## Step 2. Discovery
**Do:** `git status` and say what is already modified. Run `npm run onboard -- --address <addr>`. Add `--chain <origin>` if it cannot find the chain. It writes an answers template to `tasks/onboard-<slug>.answers.json` and nothing tracked. Unsupported address shapes stop with a message (`0.0.N` is a Hedera token, not supported; HBAR itself is `npm run onboard -- --chain hedera`, see "Hedera").
**Pass:** it prints slug, name, ticker, decimals, `supply.target`, deploy block, CoinGecko id, chains, the chain coverage table, and says `Wrote the answers template`. The coverage table has one row per platform CoinGecko lists for the coin (a native coin too), with status `candidate` (an adapter exists and the on-chain probe confirmed the symbol; `DECIMALS MISMATCH` means the copy's decimals differ from the origin's, so it may be a different asset), `contract-other-symbol`, `unsupported` (no adapter for that platform) or `unreachable` (probe failed or found no contract). Nothing CoinGecko lists is dropped. Decimals and supply are on-chain reads, so they are the project's own facts, but they have one source. Cross-check both against one independent source: Solana Solscan, SolanaFM or explorer.solana.com; EVM the chain's Etherscan-family explorer; CoinGecko for supply. If an explorer blocks fetches, use the next one on the list. If none is reachable, write "decimals/supply unverified (on-chain read only)" in the report and go on; do not stop.
**If it fails:** decimals or supply cannot be read. If public nodes fail (SSL or 429), set `PUBLIC_RPC_URLS_<CHAIN>=<url>` and rerun. Copies on other chains are listed in `$includeCandidates`; the full table is `$chainCoverage` in the template.

## Step 3. Fill the answers file
**Do:** first the owner-question pass below (only if something is unsettled), then fill every `FILL_ME` in `tasks/onboard-<slug>.answers.json` by the field rules below. Complete example: `config/onboarding.answers.example.json` (fictional addresses). Check it with `npm run onboard -- --address <addr> --answers <file>` (dry run, prints the validation errors).
**Pass:** the dry run says `Answers are valid`.
**If it fails:** each validation error names the field and the allowed values. Fix the answers and rerun. Staking `"unresolved"`: stop and ask the owner for the address or a source.

### Owner questions (one pass, before the fields below)
If nothing is unsettled, ask nothing. Otherwise one AskUserQuestion call, max 4 questions, recommended default first, only for what discovery could not settle: slug, name or ticker if ambiguous; which chains go in `include`; every `low` confidence row (see wallets below). Everything else is an assumption in the report. Ask once, before `--write`. If nobody can answer, leave `low` rows out of the answers file and list them in your final report. Any that hold more than 1% of supply come back through the `large-holders` step.

### The answers file (reference for Step 3)
Delete the `FILL_ME` example row in `wallets`. Fields starting with `$` are ignored. Evidence means a URL or a sentence naming what you searched.

**historyStart:** `"YYYY-MM-DD"` or `"forward-only"` (no backfill). EVM: the answers template already holds the deploy date if discovery found one (discovery prints only a deploy block). If the template holds `FILL_ME`, read the contract-creation transaction date on the chain's explorer and write it. Solana and every other non-EVM chain: if the template holds `FILL_ME`, write `"forward-only"`. Use a date on a non-EVM chain only if the owner asks for a backfill. A backfill runs `rebuild-holders-history-solana.yml`: it replays every transaction from the token's first one (the date only trims the published rows), up to 330 minutes per run, resuming over several dispatches, so a busy token needs many runs. A chain deployed after the date cannot have rows that early: use the latest deploy date.

**staking:** open the project docs or app and search for "stake", "staking", "vault", "lockup", "vote-escrow". Then open the token's top holders on the explorer and look for a contract holding a large balance. Three decisions:
- `"contracts"`: you found the mechanism and verified its address. List each (`kind` `stakeChanged` needs the integer `deployBlock` from the explorer's creation tx; `zebecStakeV1` is Solana only; `custody-only` is a vault with no staker adapter).
- `"none"`: only after three checks all show no staking: (1) the project's own site and docs, (2) the token's top 20 holders on the explorer (no contract labelled stake, lock, vault, escrow or reward), (3) the token's CoinGecko page. Evidence names all three checks. The site then states the token has no staking, and a nightly waiver quotes your evidence.
- `"unresolved"`: any check shows staking but you cannot find the contract address. Set it, put what you found in `evidence`, and STOP. `--write` refuses it until the owner gives the address or a source. Ask the owner. Once the owner answers, use `"contracts"` (kind `custody-only` if no adapter exists for that mechanism).

**wallets (at least one is required):** sources in order: the project docs or tokenomics page, a published wallet-disclosure post, the explorer's labelled top holders. A wallet needs `source` and `confidence`:
- `high`: the project's own site, docs or official post, or a verified explorer label, names the address.
- `medium`: a third party names it (explorer community tag, analytics site, CoinGecko).
- `low`: inferred from behavior only (funding pattern, similar name). Ask the owner about every `low` row (see Owner questions).

Never use an address that was truncated, abbreviated or reconstructed: copy the full address from the source and compare it character by character. A burn or dead address is not a wallet row. Class by name: a wallet called community, ecosystem, foundation or DAO treasury (a project-controlled allocation) is `treasury`; team, contributors or investors vesting is `team`; an operating company's reserve is `holdings`. A contract that the docs or explorer call rewards, emissions or incentives is `reward-vault`; no owner question is needed. Pick one class per address:

| class | meaning | subtracted from circulating | shows on the site |
|---|---|---|---|
| `treasury` | project treasury or foundation | yes | Supply: "Treasury & association wallets" |
| `association` | association or company wallet, also labelled non-retail in exclusions | yes | same slice |
| `team` | team, vesting, allocation wallets | yes | Supply: "Team & holdings wallets" |
| `holdings` | other project holdings | yes | same slice |
| `escrow` | escrow, migration, lock contracts | no | Supply: "Escrow"; forensics registry only (not in the ledger) |
| `reward-vault` | staking reward vault | no | Supply: "Reward vaults"; ledger group "Reward vault" |

Validation errors: an address in both `wallets` and `cex.wallets` on one chain; a list field given as null or a non-list.

Standing owner rules. A project-controlled wallet is always `treasury`, `association`, `team` or `holdings`, never retail; pick by the name rule above and do not ask the owner which (owner, 2026-11-07). The site shows them as the two rows in the table. Treasury wallets are subtracted from circulating supply on every token; team and holdings wallets on every token except TEL (owner, 2026-11-12); escrow and reward vaults are not subtracted. TEL alone keeps Telcoin Holdings as circulating.

**dex:** open `https://dexscreener.com/<chain>/<token address>` and list the pools; cross-check the CoinGecko markets tab. If DexScreener blocks fetches, use GeckoTerminal (`https://www.geckoterminal.com/<network>/tokens/<token address>`). `decision "pools"` with each pool and its page as `source`; `"none"` only if no pool exists, with evidence of where you looked.
- EVM: the pool contract address.
- Solana: the address that appears as the OWNER of the pool's token account in the token's holder list (Solscan: token page, Holders tab, "Owner" column). Not the pool/AMM state address and not the token account itself ("Account" column). Why: the flow scan calls `getTokenAccountsByOwner(<listed address>, {mint})` and matches transfers by token-balance owner (`scripts/lib/solana/flowScan.js`, `flowConfig.js`), so only an owner address finds the pool's flows. A listed token account is also marked non-retail (its owner is resolved from `tokenAccountOwnersByChain`, `roleAccountOwner` in `scripts/lib/projects.js`), but it yields no flows.
- How many: the top 5 pools by liquidity on the DEX listing, plus any pool address that appears in the token's top 100 holders.

**cex:** EVM-only token: `decision "spellbook"` (the free Dune spellbook sync fills the list). Mixed EVM + Solana token: `"spellbook"` is refused and the `cex-review` step does not run; `"list"` is the only option. Any non-EVM chain, in two passes:
- First pass (this file): `"list"` with each exchange wallet you can verify (`exchange`, `source`, `confidence`; Solscan or Arkham label, or an exchange proof of reserves). On Solana choose `"none-known"` only when the token's CoinGecko markets list shows no centralized exchange; write what you checked as evidence.
- Second pass (after the first snapshot): for Solana the runner builds a candidate list itself (the Dune spellbook's labelled exchange wallets that hold the token) and stops at `cex-review` until every candidate is under `cex.wallets` (accepted) or `cex.rejected` (`{chain, address, note}`). `none-known` is done only when that list is empty or fully rejected. Hedera has no spellbook list, so it keeps its adapter-seeded list (owner-maintained; see `docs/hedera-cex-candidates.md`). A VM with no spellbook model is skipped by the sync with a notice; wiring a new chain/VM is one record (`url` + `minRows`) in `SPELLBOOK_CEX_MODELS` in `scripts/lib/duneCex.js`. Never ask the owner for a Dune query id: none is used.

**largeHolders:** may be empty now. The runner stops after the first snapshot only for a wallet above 1% of supply that has no usable `largeHolders` row. For each one, check the explorer label, then the wallet's first inbound transfer of the token:
- Labelled exchange, contract or project wallet: `"labelled"`, and add it to `cex.wallets` or `wallets` with that class. (A `"labelled"` row is valid only if the wallet is also under wallets, dex.pools, cex.wallets or staking.contracts.)
- First funded by a wallet already in your answers: same class as that wallet.
- Otherwise `"retail"`, and the note says what you checked.
- Traced, but the identity cannot be established and it is not an exchange/treasury/team wallet: `"unknown"`. It counts as a holder exactly like `"retail"` (the runner raises `megaHolderThreshold` the same way); use it when you cannot vouch it is an ordinary holder. Never ask the owner for a label.

Wallets already labelled non-retail never reach the review.

**chainsEvidence (required, new scaffolds):** a URL or one sentence saying where the project's own site or docs list its chains, and how that list compares with `$chainCoverage` (same chains, or which differ). Never "CoinGecko" alone.

**notCovered (required, may be `[]`):** `[{platform, reason}]`. The template pre-fills every `unsupported` or `unreachable` row of `$chainCoverage`; validation refuses the file if one is missing. Re-check each `unreachable` row once (the explorer, another RPC) and either `include` it or keep it with the reason. Add every chain the project's own site names that CoinGecko lacks (platform = the chain name, reason = no CoinGecko listing and no adapter, or whatever applies). The final report (Step 11, item 7) lists every `notCovered` row as left out.

**include:** a chain key only for addresses that the project's docs, or the CoinGecko contracts list for the same coin, give for this token (`$includeCandidates`). A candidate with `DECIMALS MISMATCH` needs the project's docs to say it is the same token. For a native coin (Kava, Hedera) `include` is refused at scaffold time: a native snapshot plus an EVM copy would be one mixed snapshot, and `snapshotShards` and `snapshotShardsHashed` are single-chain only. Keep such a copy out of `include`; the template already lists it in `notCovered`. Otherwise leave it out and say so in the report.

**Disagreeing sources:** if sources disagree on decimals or supply, the on-chain value from discovery wins. Record the disagreement in the evidence text.

## Step 4. Scaffold
**Do:** `npm run onboard -- --address <addr> --answers <file>` (dry run, must say `Answers are valid`), then `npm run onboard -- --address <addr> --answers <file> --write`. It writes the registry entry (`onboarding: true`), `config/projects/<slug>.json`, ledger, exclusions, CEX file, wallet registry, chains inventory, `config/projects/<slug>/onboarding.answers.json` (the record the runner reads), and the token image under `public/tokens/`. `--wallet` and `--history-start` cannot be combined with `--answers`.
`--write` refuses staking `"unresolved"` (see staking above) and stops before writing anything. With `--root <dir>` the printed paths and the "Next" commands carry it.
**Pass:** no validation error; `git status` shows the new files. The scaffold prints the next steps: run `npx vitest run scripts/lib` and `npm run typecheck`, show the diff, the owner merges one PR that updates `README.md`, then `gh workflow run onboard-project.yml -f project=<slug>`, then `npm run onboard:check -- --project <slug>`. It also prints what is still manual: verify every address, add the token image if discovery found none, an optional `botCluster` in `config/projects/<slug>/ledger.json`, and a `nightly.waivers.<jobId>` reason or the missing capability for any nightly job it lists as "n/a". Do those now. The runner does everything else (Developer wallets tab, go-live, clearing `onboarding`).
Re-applying a changed answers file prints `reclassified <addr>: <old> -> <new>`, `removed <file>: <addr>` and `WARNING kept hand-written <file>: <addr>`. A hand-written row is never overwritten: fix the answers or the hand-written row.
**If it fails:** validation lists errors (each names the field and allowed values). Fix the answers, rerun.

## Step 5. Local gates
**Do:** `npx vitest run`, `npm run typecheck`, `npm run lint`, `npm run check:feeds`, `npm run check:store-files -- --project <slug>`, `npm run check:data`.
**Pass:** the first three pass. `check:feeds` must pass for every existing token and fail ONLY for the new slug with `ENOENT` on its feeds (it has none yet). `check:store-files` and `check:data` pass; CI skips them once `check:feeds` fails, so they must be green here before the red merge. For `check:store-files`, every file the coin writes must be stored or excluded by `scripts/lib/storeFiles.js` (exit 1 and one `UNCLASSIFIED` line per offending file; hand-kept files go in the coin's `excludedFiles`, stray files are removed).
**If it fails:** any other failure is real; fix it before the PR. If `src/lib/projects.test.ts` fails with a stale project list, see Known traps.

## Step 6. PR and merge
**Do:**
1. Branch `feat/onboard-<slug>` from `main`.
2. Update `README.md` in the same commit: project list, layout map, first bullet under "Recent work" with the PR number. The next number is the highest issue or PR number plus one: `gh api "repos/fabcrowd/holderdistribution/issues?state=all&per_page=1&sort=created&direction=desc" --jq '.[0].number'`. The pipeline opens issues that use up numbers, so check the number again after `gh pr create` and correct the README if it moved.
3. Commit identity through env vars on the command (`GIT_AUTHOR_NAME=fabcrowd GIT_AUTHOR_EMAIL="226306925+fabcrowd@users.noreply.github.com"` and the same two `GIT_COMMITTER_*`), never `git config`, no Claude trailer, no Claude line in the PR body. Push, `gh pr create`. The PR body says that `verify` is expected red at `npm run check:feeds`.
4. Wait for the checks. This is the one merge with a red check that the "Scaffold PR exception" in `CLAUDE.md` allows, and only under its condition. `verify` is red; merge only when all of these hold: `gh run view <id> --log-failed` shows the only failing step is `npm run check:feeds` and every `FAIL` line names the new slug's missing feeds; the PR diff only adds the slug's registry entry, config and answers files and the README change (no shared code); CodeQL passed; and `npm run check:store-files -- --project <slug>` and `npm run check:data` were green locally in Step 5 (ONDO #130 and HBAR #184 merged this way). If any condition fails, fix it first; `gh pr merge --admin` stays gated.
5. `gh pr merge <n> --squash --delete-branch`.

**Pass:** the scaffold is on `main`.
**Fix PRs use this step too, with one difference:** only the scaffold PR may merge with a red check; a fix PR merges on green checks only.
**If it fails:** `main` moved (data commits land all day): `gh pr update-branch <n>`, or merge `main` into the branch; a `README.md` conflict under "Recent work" is resolved by keeping both bullets, newest first. A plain rerun of the checks reuses the old merge commit and does not help.

## Step 7. Dispatch and wait
**Do:**
1. Check Step 1's timing rule again. Then `gh workflow run onboard-project.yml --ref main -f project=<slug>` (dispatch with `--ref main`). Watch with `gh run list --workflow onboard-project.yml --limit 3`.
2. Get the run id: `gh run list --workflow onboard-project.yml --limit 1 --json databaseId,status,createdAt`.
3. Wait with one light background command: `gh run watch <id> --exit-status --interval 300`. Do not poll faster. Do not run a full local scan of a large token as "proof" while you wait (an HBAR scan needs 4 to 5.5 GB of memory and this machine stops background processes when memory runs short). If the harness stops your watcher, check once with `gh run view <id> --json status,conclusion` each time you are woken, and tell the owner that saying "check the onboarding" makes you look again.
4. If one step sits for more than an hour, `gh run list --status in_progress` must show a child run. If it shows none, read the runner's log; it is waiting on something (see the ghost-run trap).
5. `npm run onboard:run -- --project <slug> --dry-run` prints the checklist and next step from `origin/main` at any time (uncommitted local config is invisible to it). Add `--local` (dry run only) to evaluate the same plan on the working tree instead: `npm run onboard:run -- --project <slug> --dry-run --local`. `npm run onboard:check` runs the gates on local state.

**Pass:** the run ends with `<slug> is onboarded`. The runner removes `onboarding: true` once `check-go-live` passes.
**If it fails:** every stop prints `Fix:`. Find the stop in "When the runner stops", do what it says, and put the fix on `main` through Step 6 (its own small PR), then dispatch again. The runner resumes at the first unfinished step. After the same stop twice with the same fix, stop patching and find the root cause.

### What the runner does (in order)
answers check (schema plus config on main still matches the answers) -> CEX list (EVM: `sync-cex-wallets.yml`) -> snapshot (`refresh-holders.yml`) -> CEX candidate review (Solana only) -> large-holder review -> derive tiers and sizing (committed) -> `mega-threshold` (raises `holders.megaHolderThreshold` above wallets you marked retail; committed) -> snapshot on those tiers -> history (`rebuild-holders-history.yml` per EVM chain, Solana `rebuild-holders-history-solana.yml`; skipped for `forward-only`) -> exchange flows -> treasury/CEX history (EVM) -> tier outflows -> staker balances (runs only if the answers list a `stakeChanged` contract; `zebecStakeV1` and `custody-only` do not trigger it) -> wallet flows -> ledger -> Developer wallets tab (committed) -> strict alignment -> go-live -> `list-on-site` (clears `onboarding`; committed). Each step is read from files on `main`, so a rerun resumes. Exit codes: 0 done, 1 workflow failed, 2 blocked on a person, 3 a config edit awaits review. `refresh-wallet-flows.yml` may end "partial" (the scan is still catching up and no report is written yet). The runner dispatches it again, up to 6 runs per step. A partial run that leaves an existing stale report fails with "re-dispatch this workflow".

### When the runner stops
Every stop ends with `Fix:`. Do what it says, merge to `main`, dispatch again.

| Stop | Meaning | Fix it prints (summary) |
|---|---|---|
| `answers` | answers invalid, or main's config no longer matches them | correct the named fields, rerun Step 4, merge, dispatch |
| `cex-wallets` blocked (non-EVM) | no verified source syncs CEX wallets for that VM | set `cex` to `list` (verified wallets) or `none-known` (with evidence), rerun Step 4 |
| `cex-review` (Solana) | labelled exchange wallets hold the token and are in neither `cex.wallets` nor `cex.rejected` | open each link; accepted ones go to `cex.wallets` with `decision "list"`, the rest to `cex.rejected` with a note; rerun Step 4. If the list could not be fetched, rerun, or run `node scripts/sync-cex-wallets-dune.js --project <slug> --source spellbook --candidates` locally |
| `large-holders` | wallets above 1% of supply have no `largeHolders` row | open each explorer link, decide by the `largeHolders` rule in Step 3, add a row (`labelled` also needs the wallet under wallets, dex, cex or staking), rerun Step 4 |
| `mega-threshold` | wallets marked retail sit above `holders.megaHolderThreshold` (they would be dropped from counts) | the runner raises the threshold itself (exit 3 without `--commit`: review and merge). It stops only when it cannot raise it; follow the printed `Fix:` |
| tiers blocked | one derived tier holds over 90% of wallets, or `supply.target` is unset | set `holders` fields in `config/projects/<slug>.json` as printed |
| `history` blocked | `historyStart` missing or differs from config | set it in the answers, rerun Step 4 |
| `history` or `treasury-cex-history` stuck | a chain deployed after `historyStart` | set a later date or `forward-only` in the answers |
| `wallet-flows` blocked | forensics registry has no wallets | add a wallet to the answers, rerun Step 4 |
| `alignment` stuck | feeds do not share `asOf` and day cutoffs | `node scripts/build-cutoffs.js --project <slug> --from <first holders date>`, commit `date-blocks.json`, merge, dispatch |
| `go-live` | `check-go-live` problems | each problem has a `fix:` hint with file and field; a problem without one is a stale report: dispatch the named refresh workflow |
| workflow failed (exit 1) | a dispatched workflow ended not-success | `gh run view <id> --log-failed`, fix the named file, merge, dispatch |
| not built for vm | a step has no workflow for that VM (`STEP_VMS` in `scripts/lib/onboardRun.js`; for hedera a dated `historyStart` would need `history` and `treasury-cex-history`, which hedera lacks) | set `historyStart` to `forward-only` (HBAR's recorded decision) |
| still not done after 6 runs | a scan keeps not finishing | read the printed log commands; fix; dispatch |
| exit 3 | the runner edited config (tiers, tab) without `--commit` | review, commit, merge, dispatch |

## Step 8. Store classification
**Do:** as soon as the runner's first snapshot is on `main`: if the runner stopped before "onboarded", run it then; otherwise run it right after "onboarded", before the report: `npm run check:store-files -- --project <slug>`. The runner does not check store classification itself, so this step is the gate.
**Pass:** exit 0. Every file the coin writes is stored or excluded by `scripts/lib/storeFiles.js`. The onboarding is not signed off until it passes; if the runner has already listed the coin, the fix goes in a fix PR before Step 11.
**If it fails:** one `UNCLASSIFIED` line per offending file. Hand-kept files go in the coin's `excludedFiles`; stray files are removed.

## Step 9. Gates
**Do:** `git pull --ff-only`, then `npm run onboard:check -- --project <slug>`. It runs, one after another, vitest, typecheck, lint, `check-feed-consistency --all --strict`, `pipeline-health` and `check-go-live --alignment strict`, and prints PASS/FAIL per gate with a log path under `tasks/`. `--skip-tests` drops the first three. Then check CI on `main`: `gh run list --workflow ci.yml --branch main --limit 1 --json headSha,conclusion` and `git rev-parse origin/main`. Confirm `npm run check:feeds` is green on `main` again.
**Pass:** all six gates pass on the current `main`; none may be skipped or allowlisted. The `ci.yml` run for that same commit succeeded. `ci.yml` does not run for a commit that touches only `data/**`, `public/data/**` or `.md` files, so its latest run can belong to an older commit (even the red scaffold merge). When the `headSha` is not `origin/main`, the six local gates on `origin/main` are the proof: say in the report which commit CI last ran on and that the later commits were data-only.
**If it fails:** this step is mandatory even after the runner said "onboarded": the runner's go-live step does not run the strict feed check or vitest on the config it derived. Find the cause; do not hand-edit a feed. A fix that needs a change to a tracked file goes on `main` as a fix PR through Step 6; then run this step again. After the same failure twice, change approach.

## Step 10. Visual check (mandatory; gates do not catch UI problems)
**Do:**
1. Start the preview in the background: `npx vite --port 5197 --strictPort --host 127.0.0.1` (never `npm run dev` or `npm run build`; they rewrite `public/sitemap.xml`). Use another port if 5197 is taken.
2. Run `node .claude/skills/onboard-project/visual-check.mjs --slug <slug> --out <scratch dir>` (add `--base http://127.0.0.1:<port>` if the preview runs on another port). It drives the landing page and `/<slug>` in headless system Chrome at 1440x900 and 390x844, clicks each tab, and writes a `.png` and a `.txt` text dump per view plus `report.json`, printing PASS/FAIL per view. Exit codes: 0 clean, 1 defects found (console error, sideways scroll, error page, NaN/undefined, near-empty page, missing tab), 2 could not run (nothing on `--base`, playwright-core or Chrome missing, a navigation failed). Other options: `--tabs A,B,C`, `--chrome <chrome.exe>`. playwright-core is not a repo dependency: install it into a scratch dir (`npm install --prefix <scratch dir> playwright-core`) and pass `--playwright <scratch dir>/node_modules`. Never install it into this repo.
3. The script does not compare numbers. Read the `.txt` dumps against the feed files for each of these: landing tile, header, chain picker; Supply tiles sum to supply; tier counts, no all-wallets-in-one-tier; holders history range; Exchange Net Flow changes across 1D, 7D, 30D, 90D, YTD; tier flow has no NaN or blank cells; Staked panel or the no-staking note; explorer links (case-exact base58); no "Staked <ticker>" text for a token without staking; gated wallet-flows panel has no empty cards and onward totals never exceed received.
4. Stop the preview.

**Pass:** the script exits 0 and every number on the page equals the feed value at the displayed precision (rounding only); anything else is a failure to report, not to fix by hand. Include a screenshot path per page and width.
**If it fails:** a mismatch or a render error is a defect to fix in code or pipeline, never by hand in a feed. Put the fix on `main` as a fix PR through Step 6, then run Steps 9 and 10 again. A native coin's chain has no `tokens` list; unguarded reads of it rendered the error page for `/hedera` and no gate saw it.
**Never** report a visual check you did not run. If you could not render the page, say so.

## Step 11. Sign-off and report
**Do:**
1. Spawn the `verifier` agent with the Step 9 and Step 10 results; it is read-only. Reproduce each finding yourself. A finding you reproduced that needs a tracked-file change gets a fix PR through Step 6, then rerun Step 9. A finding you could not reproduce goes in the report, not in a PR.
2. Confirm the nightly will carry the token: `node scripts/workflow-paths.js matrix all --job holders` must list the slug with its `timeout` and `holdersTimeout`. Keep the output for the report. Then `node scripts/write-pipeline-status.js --project <slug> --no-write` must print `<slug>: healthy`. The committed `public/data/<slug>/pipeline-status.json` can still say `healthy: false` at this point (written mid-run, before the last reports existed); the next nightly rewrites it. Say so in the report.
3. Find the issues the pipeline opened for the new slug's missing feeds while it had none (`gh issue list --state open`). Once Step 9 passes, close each one: `gh issue close <n> --comment "Feeds written by run <id>"`. Close only issues about this slug's missing feeds; leave every other issue open. Name every issue you closed and every one you left open in the report.
4. Write it down: this file (anything that was different from what it says), `README.md`, `docs/MULTI-TOKEN.md` if a step changed, `.claude/HANDOFF.md`, `tasks/lessons.md` for any mistake caught.
5. Tell the owner the Netlify deploy is theirs: config and UI reach the browser only then; data reaches it through `live-data.mjs`.

**The report.** One report for a reader who saw none of the work: plain words, full sentences, the result first. Use these headings in this order and write "None" where there is nothing:
1. **Result.** "<TICKER> is onboarded and `main` is ready to deploy" or "<TICKER> is not ready: <the one reason>".
2. **Ready to deploy: yes or no.** If yes, the deploy is the owner's step in the Netlify dashboard, and it publishes everything on `main` since the last deploy, not only this token.
3. **What you will see on day one.** Panels that are empty or partial until the next nightly. A forward-only token shows "History is still building" and tier flows with zero moves until its second daily snapshot.
4. **Nightly.** The token is in the nightly (the matrix line from item 2), and its job limits.
5. **Evidence.** The six gates with their result, the visual check (views clean, screenshot folder as a full path), the verifier's verdict, the `ci.yml` run and the commit it ran on, the PR numbers.
6. **What was automatic and what was manual.**
7. **What I decided for you.** The coin and address picked and why, origin chain, `include` chains, the chains left out (every `notCovered` row with its reason, and `chainsEvidence`; `npm run onboard -- ... --report <file>` writes them as `notCovered`), staking decision, each wallet and its class, large holders marked `"unknown"`, `low` rows left out, the store inputs (H and the file list), anything unverified, files changed.
8. **Left to fix.** Open defects in this onboarding, or "None".
9. **Your decisions.** Each one with the exact words that approve it (for example "merge 187"). It ends with: say "check the nightly" tomorrow.
10. **Not part of this onboarding.** Findings about other tokens or the pipeline, one line each, not fixed.

## Step 12. The day after ("check the nightly")
One scheduled nightly must run with the new token before the onboarding is proven. You cannot wait for it in the same session. When the owner says "check the nightly" (or it is the day after the onboarding):
1. `gh run list --workflow refresh-holders.yml --limit 3`: today's scheduled run (not a dispatch; one run per day) completed with success. If it has not been created yet, say so (it is created 4 to 9 hours after 01:07 UTC) and stop; do not dispatch it by hand.
2. `git pull --ff-only`, then `npm run onboard:check -- --project <slug> --skip-tests`.
3. `public/data/<slug>/holders-history.json` has one more row, with a normal day-over-day change. `public/data/<slug>/holder-transitions.json`: the ranges run from the previous day to the new one and are not empty. `public/data/<slug>/pipeline-status.json`: `healthy` is true and every job's `health` is `ok`, `waived` or `n/a`.
4. Store check, in that same run: each holders lane and the `store-publish` job are green (`gh run view <id>`); `data/manifests/<slug>.json` and `data/manifests/index/<slug>.json` exist on `main` (`git pull`, then look); no open issue titled "Store dual-write failure" (`gh issue list --search "Store dual-write failure" --state open`).
5. If one fails, report it with the log lines; do not edit the pipeline to hide it. To switch the store off without touching data, the owner sets the repository variable `HD_STORE=off` (a repository setting, gated); it takes effect from the next scheduled night. The `store=off` input applies only to a dispatch that is allowed anyway, such as a recovery run for a failed night. Never dispatch only to turn the store off: that is a second run for every coin that already has the day's data.
6. Report in the Step 11 format, shortened to what changed.

## Hedera (HBAR, the native coin)
HBAR was onboarded and listed on 2026-11-15. It has no contract, so it has no answers file and no owner question pass. Proven on GitHub (2026-11-15): the every-balance scan in the nightly (65.5 minutes of a 120-minute step; 4,839,308 rows), the push of the sharded snapshot (11 shard files, 83.3 MiB in total, largest 10.5 MiB; `holders-ever-checkpoint.json` 64.4 MiB as one file), and the runner from tiers to list-on-site in one 8-minute run (13 tiers, three below 1 HBAR).
Holder rule (owner, 2026-11-14): every account with a positive balance is a holder, contracts included; accounts holding only HTS tokens (0 HBAR) are not. That is about 4.84M accounts, 86% of them under 1 HBAR. The adapter refuses a snapshot whose rows do not add up to total supply. A snapshot this large is stored as a small head file plus shard files (`tel-holders.d/`, `scripts/lib/snapshotShards.js`); read and write it only through `scripts/lib/snapshotIo.js`.
1. Steps 2 to 4 are one command: `npm run onboard -- --chain hedera` (dry run), then the same with `--write`. `0.0.N` addresses are Hedera tokens and are refused. The scaffold reads supply and decimals from the mirror node and writes the registry entry (`onboarding: true`), the project config, ledger config, exclusions (network treasury accounts, 0.0.98, 0.0.800, 0.0.801), WHBAR as role `dex`, the CEX list (24 seeded accounts, `scripts/lib/hedera/cexAccounts.js`; research in `docs/hedera-cex-candidates.md`), the forensics registry, `treasury.categories ["treasury"]`, the job limits (`pipeline.workflowTimeoutMinutes` 270, `pipeline.holdersScanTimeoutMinutes` 120) and the image. Owner decisions (`historyStart` forward-only, `largeHolders` rows) live in `scripts/lib/hedera/nativeDecisions.js`, not in the config.
2. Steps 5 to 12 as written: PR and merge (Step 6), then `gh workflow run onboard-project.yml --ref main -f project=<slug>`.
3. Runner steps that apply: snapshot, large-holders, tiers and sizing, mega-threshold, snapshot on those tiers, exchange flows, tier outflows, wallet flows, ledger, Developer wallets tab, strict alignment, go-live, list-on-site. They do not apply: CEX sync (list comes from the scaffold), CEX candidate review (Solana only), history and treasury/CEX history (forward-only), staker balances.
4. A `large-holders` stop for HBAR says to add a row to `HEDERA_LARGE_HOLDERS` in `scripts/lib/hedera/nativeDecisions.js` (a code edit, then merge). Use decision `"unknown"` when the account cannot be identified.
5. In the nightly HBAR's job runs with a 270-minute limit and a 120-minute scan step. The nightly runs one project at a time (`max-parallel: 1`, `fail-fast: false` in `refresh-holders.yml`), ordered by `holdersTimeout` from shortest to longest with ties in registry order (`scripts/workflow-paths.js`). So the longest scan runs last, the other tokens publish at their usual time, and a failure in HBAR's job does not stop them.

## Sizing is derived, never copied
Tiers, balance ranges, `retailThreshold` (lower bound of the second-lowest tier) and `concentrationBuckets` come from the token's own first snapshot, retail wallets only (`scripts/lib/deriveHolderTiers.js`, run by the runner; `node scripts/derive-holder-tiers.js --project <slug>` prints them). Balances below 1 are left out of the ladder unless folding them into the bottom tier would put more than 90% of wallets there; then tiers below 1 are added (`0.001-1`, `<0.001`; HBAR: `0.1-1`, `0.01-0.1`, `<0.01`), a `<1` range is added to `balanceRanges`, and `retailThreshold` still comes from the at-or-above-1 ladder. `megaHolderThreshold`: the scaffold writes supply.target / 5 (and a `retailThreshold` at half of it if that is not above the default 1,000). The runner derives `max(supply.target / 5, 1.2 x the largest wallet acknowledged as retail, rounded up to 1 / 2.5 / 5 x 10^k, capped at supply.target)`, never lowers it, and later raises only that field. Never set it by hand: the next step overwrites it. Answers write `treasury.categories` as `treasury` only, and only when a treasury or association wallet exists (a bucket that can empty aborts the daily treasury history). Wallet-flow seller and swap thresholds and the CEX-candidate floor scale with supply (`scripts/lib/projectSizing.js`; 0.005%, 0.001%, 0.0001% of `supply.target`); a `sizing` block in the config overrides them (ONDO is pinned to the old values). Never copy another project's values. The runner treats `holders.defaultTiers` as already sized, but go-live requires explicit `megaHolderThreshold` and `retailThreshold` for own `distributionTiers`. Go-live also fails when one tier holds over 90% of wallets.

## Known traps
- Replay vs snapshot holder definition (18-decimal dust): the rebuild passes `dropRoundedDust`; confirm decimals before a rebuild.
- Never label a snapshot row with the run time. Row D is the state at the end of D.
- Solana flow feeds stamp from slot cutoffs: an incomplete scan stamps `date: null, settled: false`. Solana holder snapshots are live reads (`live: ["<chain>"]`); alignment allows 1 day.
- A rebuild that wrote `T00:00` rows: `node scripts/relabel-midnight-history.js --project <slug>` (dry run), then `--apply`.
- A feed's last row used as "now" hides a stale feed: gate on `stale-tail`.
- `breaksSeries` daggers every Distribution Change cell: never use it to explain a bug.
- A helper-run rebuild crossing UTC midnight writes a row that disagrees with the snapshot: regenerate through the workflow.
- CI after data commits on `main`: `gh pr update-branch <n>`; a plain rerun reuses the old merge commit.
- `verify` is red on `main` from the scaffold merge until the token's first feeds are committed (`check:feeds` finds no feeds for it). Expected; it must turn green after the onboarding run. The pipeline may open issues for the missing feeds in that window (Step 11 lists them).
- A stale project list in local tests after adding a token (`projects.test.ts` fails, CI passes): vitest's on-disk module cache skips only files containing the exact text `import.meta.glob(`. Never write `import.meta.glob<T>(`; a test rejects it under `src/`.
- Two holders runs for one token on one day: the second has no previous snapshot (`<x>-holders-previous.json` is a same-run scratch file), so before the same-day gate it published `cex-flows.json` with `comparison.available: false` and `check:feeds` still passed. GitHub's scheduled run can arrive hours after a manual one. Check `gh run list --workflow refresh-holders.yml` before any manual dispatch.
- A "labelled wallet absent from today's snapshot" failure in "Append today's treasury balances" is not proof of a drain: check which previous snapshot the guard read (2026-11-14: a stale tracked `public/data/tel-holders-previous.json` on a second same-day run). Do not add the address to `treasury.allowVanished` without an on-chain check.
- An onboarding run in flight uses the `onboardRun.js` it started with. Do not merge a change to `refresh-holders.yml` inputs or to the runner while one is running.
- A ghost run blocks a step: GitHub can leave a scheduled run "queued" with no jobs for days (2026-11-14: a wallet-flows run from 11-11; the runner waited on it for 2.5 hours at `wallet-flows`). The runner now ignores a run that has been active for more than 24 hours and prints the `gh run cancel <id>` for it. A runner that sits on one step with no child run in `gh run list --status in_progress` is waiting on something: read its log.
- The auto-mode classifier can refuse a `gh workflow run`. Do not work around it: tell the owner and give them the command.
- GitHub rejects any file of 100 MiB or more, at the push, after the scan has run. Check the size of a locally built snapshot before the first dispatch; `writeSnapshotFiles` switches a single-chain snapshot to shards from 50 MiB and refuses at 95 MiB. Never answer a size problem with a balance floor (2026-11-14: HBAR's first run scanned for 72 minutes, then could not push 137.79 MB).
- A script that reads `tel-holders.json` with a bare `JSON.parse` sees no `wallets` in a sharded snapshot and publishes zeros. `scripts/lib/snapshotReadGuard.test.js` fails on such a read; use `readSnapshot`.
- Resetting a token's history while its old snapshot stays on `main`: any workflow that runs `generate-holders-history.js` before the next holders run (the Dune CEX sync, for one) writes a row from the old snapshot (2026-11-15: HBAR got a 681,597-holder row in front of its first 4,838,755 row, and `check:feeds --strict` reported a 609.9% move). Delete `holders-history.json`, run `node scripts/generate-holders-history.js --project <slug>` on the new snapshot, and commit the result.
- The runner's go-live step runs `check-go-live` with strict alignment; it does not run `check-feed-consistency --strict` or vitest against the config it derived (2026-11-15: HBAR was listed while a registry-wide tier test and the strict feed check both failed). `npm run onboard:check` runs both; run it after the runner says "onboarded" and before telling the owner to deploy.
- A native coin's chain has no `tokens` list (`ProjectChain.tokens` is optional). Site code that reads `c.tokens` unguarded renders the error page for that token only (2026-11-15: `/hedera`, found by the visual check, not by any gate).
- `generate-holder-transitions.js` finds past snapshots by commit date, and a settled day's snapshot is committed the next day. It never uses a base snapshot dated before the first `holders-history.json` row (`scripts/lib/transitionBase.js`), so a token whose history was restarted is not compared against its old snapshots.
- Judge a new token by its own section of `check:feeds` and by `check-go-live --project <slug>`; a warning in another token's section is not this token's failure.
- Tests that copy numbers from a feed go red within hours: assert shape.
- Not built yet: one address-array scan per chain across EVM projects, EVM sales tracing, a Solana CEX detector, a per-project budget block, a mixed EVM+Solana forensics merge (both generators write one report path), and for Hedera: DEX/WHBAR look-through, swap decoding, onward-hop tracing of unlabelled recipients, history before the first snapshot, tracing of 0.0.54 and the protocol accounts.

## Unproven
`onboard-project.yml` has carried one token to go-live (HBAR, 2026-11-15), but in two runs with a holder-rule change between them; a new token in one uninterrupted run is unproven, and so is any EVM or Solana token through the runner. The sharded layout is proven for `0.0.N` addresses only. EVM discovery over real RPC is unit-tested only on this machine (its network blocks most public Ethereum RPC hosts). `visual-check.mjs` has run for `/hedera` only.
