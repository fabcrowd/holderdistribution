# Nightly runs never go red; a feed that did not update is recorded

Reviewer guide for PR #223 (`fix/nightly-push-race`). Owner rule (2026-12-04): "Runs should never fail, but if a certain feed doesn't update then it needs to be sent here with the rest pushed." The rule covers every scheduled workflow: `refresh-holders`, `refresh-ledger`, `refresh-wallet-flows`, `pipeline-watchdog`, `detect-cex-candidates` and `sync-cex-wallets`.

## What a scheduled run does now

1. **Each feed step runs inside a wrapper.** The wrapper is `node scripts/nightly-status.js run --feed <feed> --label <text> [--severity warn|fail] [--skip-env VAR] -- <command>`. It streams the command's output. On a non-zero exit it records the feed, the exit code and the error lines in the run's entry file, prints a `::warning title=Feed not updated: <feed>` annotation, writes `VAR=1` to `GITHUB_ENV` so the later steps that depend on the feed skip, and exits 0. A guard still refuses bad data: for example, `append-treasury-history.js` still refuses a vanished wallet and writes nothing, but the refusal goes into the record and the rest of the coin's feeds still commit.
2. **Steps that already use `continue-on-error` or that time out** are recorded from `steps.<id>.outcome` by `nightly-status.js outcome` in the Stage verdict step, or in the "Record ... outcomes" step for the other workflows. The Stage verdict no longer runs `exit 1`.
3. **Every push goes through `scripts/push-main.sh`.** Scheduled workflows set `PUSH_MAIN_SOFT=1`. On each try the script fetches, rebases and pushes, up to `PUSH_MAIN_ATTEMPTS` (5) times. A rebase uses the `rpc-usage.json` counter merge driver plus `merge=union` for `data/nightly-status/*.ndjson`. Any other conflict aborts that try, fetches again and retries. If the last try fails, soft mode parks the commit on `nightly-unpushed/<run>-<attempt>-<job>-<feed>`, records the failure, resets to `origin/main` and exits 0. Hard mode (manual dispatches) still exits 1. No workflow has a raw `git push` or `git pull` left.
4. **Each job ends with a "Publish nightly status" step (`if: always()`).** It writes one line to `data/nightly-status/<UTC date>.ndjson` on `main`. It commits from a scratch `git worktree` of `origin/main`, so the job's own checkout is never touched, and pushes with the message `Nightly status: <workflow> / <job> (<project>): <status> [skip netlify]`. This step and the plan job are the only places a scheduled run still turns red; see below.

## The status record

- **Path:** `data/nightly-status/<YYYY-MM-DD>.ndjson`, where the date is the UTC day the line was written. Files older than 60 days are pruned when the next line is written.
- **Line (schema 1):** `{schema, recordedAt, workflow, workflowName, job, project, runId, runAttempt, event, runUrl, status: "ok"|"warn"|"fail", problems: [{feed, severity, label, message, step?}]}`. An `ok` line has `problems: []`. A later line for the same `workflow|job|project` replaces an earlier one, for example after a re-run.
- **Messages are redacted before they are written.** A URL keeps only its scheme and host. The value of any environment variable whose name looks like a secret (KEY, TOKEN, SECRET, PASS, RPC, ...) is replaced.
- **Read it:** `node scripts/nightly-status.js report --date 2026-12-05 --problems [--json]`, or `gh api repos/fabcrowd/holderdistribution/contents/data/nightly-status/2026-12-05.ndjson -H 'Accept: application/vnd.github.raw'`.
- **Alerting:** the daily `pipeline-watchdog` step runs `node scripts/nightly-status.js report --issue --parked <branches>` over yesterday's and today's day files (the latest line per workflow, job and project counts) and the `nightly-unpushed/*` branches, then files one issue titled "Nightly pipeline problems" (label `pipeline-stale`). It comments only when the report changed (hash marker in the comment), and comments and closes the issue when the report is clean. The report window is two UTC days: a job that failed three or more days ago and has not run since drops out of it, and the issue can then close (the issue body says so). The marker hashes only the problem content (not the date or run URL), and the watchdog compares it with the newest comment that carries one, so a human comment does not cause a repeat. If the report step crashes, the issue step is skipped, never read as clean. A job's red line clears only when the same job records ok; a watchdog self-heal does not clear it. A discarded snapshot covers its shard directories (`tel-holders.d`) as well.

## When a run is still red, and why

| Case | Why it stays red |
|---|---|
| The plan job cannot list any project (`config/projects.json` unreadable) | Nothing ran, so there is no job to write a record. |
| The status record itself cannot be pushed after 5 tries | Otherwise a missing feed would go unreported. Red is the only signal left. |
| Setup breaks (checkout, `npm ci`) or the runner fails to start | Nothing ran. The watchdog records billing or startup failures as `actions-startup`. |
| Manual (`workflow_dispatch`-only) rebuild and backfill workflows | A person started them and is watching; they use hard-mode `push-main.sh`. |

The other choices:
- Data checks (`datacheck`, ledger verify, wallet-flows verify) are severity `fail` but stay green: the data is already pushed.
- `rpc-usage` and `pipeline-status` are `warn`: bookkeeping, not a feed.
- The skipped-projects job records `project:<slug>` and stays green.
- "Notify on failure" issues are now filed only for the red cases above.
- The store-publish job is unchanged: it was already non-blocking through `store-guard.sh`.

## What the nightly check does with a failed night (owner, 2026-12-07)

| Situation | Action |
|---|---|
| One coin's night failed | Recover it: rerun `refresh-holders` with `-f project=<slug>` while that UTC day has no data for the coin. For an EVM coin, `fill-history-gaps` then covers any missed day. A day that already has data is never rerun. |
| The same coin failed two nights in a row | Diagnose and repair the root cause: a `fix/nightly-<date>-<topic>` branch, a test that fails before the fix, a PR, merge on green, then the recovery above. |
| HBAR (hedera) missed a day | No backfill. HBAR history is forward-only (owner decision 2026-11-11, the `history-gaps` waiver in `config/projects/hedera.json`); the gap stays and is reported. Decision confirmed 2026-12-07. |

## Failures from the last 30 days (2026-11-04 to 2026-12-05) and what covers each

| Cause | Runs | Change |
|---|---|---|
| Ledger "Commit if changed" rebase conflict on `data/hedera/rpc-usage.json` | 11-21, 11-24, 11-25, 12-04, 12-05 | Counter merge driver in every pushing workflow, plus retries with a fresh fetch, plus soft give-up |
| TEL treasury vanished-wallet guard (`append-treasury-history.js` exit 1) | refresh 11-14, 12-01 to 12-04; watchdog self-heal 12-02 to 12-04 | Wrapper with `HD_TREASURY_REFUSED`. `check-feed-consistency.js` skips the treasury comparison on a refused run, and the rest of the snapshot commits |
| Watchdog consistency: a gap-filled `holders-history` row newer than a stale snapshot | 11-24, 12-01 | `scripts/lib/feedRows.js` `rowForSnapshot` compares the row dated the snapshot's day and skips a newer row |
| Hedera holders scan retry failed | 11-19, 11-27, 11-28 | Retry is wrapped with `HD_SKIP_SNAPSHOT`. Stage 1 is gated, a skipped snapshot's own files are discarded (`scripts/discard-paths.sh`), and the other feeds still commit |
| Stage verdict red (stakers, datacheck, ONDO) | 11-05, 11-27, 11-28 | Verdict records and does not fail |
| wallet-flows push "Internal Server Error" | 11-24 | Retried by `push-main.sh` |
| wallet-flows Hedera ENOENT supply-reconciliation | 11-14 | Already fixed. It would now be a recorded `fail` for that coin only |
| detect-cex RPC HTTP 499 | 11-08, 11-15 | Wrapped, and commit gated on it |
| sync-cex spellbook | 11-15 | Wrapped. The conflict-marker guard records the problem and exits 0 instead of 1 |

## tier-outflows `asOf` stuck at 2026-11-29

TEL `public/data/tier-outflows.json` showed `asOf 2026-11-29`, `latestDate 2026-12-04` and `complete: false`. The scheduled run of 2026-12-05 (47501742753) did not move `asOf` either. `TIER_OUTFLOWS_MAX_MS` (20 minutes) was one wall-clock budget for all chains, scanned in order. Ethereum spent most of it on endpoint timeouts and Polygon used the rest (500-block caps), so Base got nothing ("base: time budget ... reached; stopping at 64032121", the end of 2026-11-29). `asOf` is the minimum over chains, so it could not advance.

The fix is `scripts/lib/scanBudget.js` `chainScanDeadline`: each chain gets an equal share of the time that is left. Unused time carries over to the chains after it. Base needs about 1 minute per day of blocks, so the 6-day backlog should clear in 1 to 2 nights.

ZBCN's incomplete tier-outflows has a different cause: a Solana backlog of 32k signatures after the 2026-12-04 activity spike, about 14.6k processed per night. No change was made; it clears on its own.

## Tests (failure paths simulated)

- `scripts/workflowNeverFail.test.js`: a static gate over every workflow. No raw push or pull. Every scheduled push is soft and names its feed. Every recording job ends with Publish `if: always()`. No unwrapped `exit 1`, `process.exit(1)` or `core.setFailed` in a scheduled workflow.
- `scripts/pushMain.test.js` (real git repos): a forced conflict in soft mode parks the commit, records it and exits 0. A race is retried. Three status appenders merge by union. Publish from a worktree leaves a dirty checkout untouched.
- `scripts/lib/appendTreasuryHistoryCli.test.js`: a forced treasury guard refusal through the wrapper exits 0, leaves the file unchanged, records the message and writes `HD_TREASURY_REFUSED=1`.
- `scripts/checkFeedConsistency.test.js`: refused treasury, newer history row, and same-day mismatch still failing.
- `scripts/lib/nightlyStatus.test.js`, `scripts/nightlyStatusCli.test.js`, `scripts/lib/scanBudget.test.js`, `scripts/lib/feedRows.test.js`, `scripts/lib/stageVerdict.test.js`.

## Open decisions for the owner

- `config/nightly-jobs.json`: `budgetModeReviewBy` for `holders`, `exchange-flows`, `tier-outflows` and `history-gaps` (budget mode `warn`) passed on 2026-12-05, which turned `nightlyPlan.test.js` and CI red for every branch. This PR moves the date to 2026-12-19. It does not decide warn vs enforce.
- The ZBCN Solana flow log says "Alchemy backup for flow scans enabled". That conflicts with the rule that Solana never uses Alchemy. It is not changed here.
- Old `nightly-unpushed/*` branches are not cleaned up automatically.
- Whether to keep filing GitHub issues for the remaining red cases.
