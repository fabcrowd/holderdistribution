#!/usr/bin/env bash
# Rebase the current HEAD onto origin/main and push it, retrying on a lost race.
#
# The daily refresh runs one matrix job per project, and the watchdog, manual
# backfills and humans push to main too. A plain `fetch && rebase && push`
# fails with non-fast-forward whenever another push lands between the fetch and
# the push; this retries the whole sequence.
#
# rpc-usage.json files (data/rpc-usage.json, data/<slug>/rpc-usage.json) are
# counters that several jobs add to on the same day (holders refresh, wallet
# flows, ledger). The rebase merges them with scripts/merge-rpc-usage.js as a
# git merge driver, so both runs' counts are kept and the budget guard still
# sees every call. After the rebase, the same three-way merge is computed
# again from the pre-rebase trees (base, our HEAD, origin/main) and written
# back: git does not invoke the driver when both sides made the identical
# edit, and would otherwise keep one increment. If that leaves a change, the
# tip commit is amended, or a new commit is made when the rebase dropped an
# empty replay.
#
# data/nightly-status/*.ndjson (the nightly run records, scripts/nightly-status.js)
# are append-only line files: they merge with git's built-in `union` driver, so
# two jobs appending to the same day never conflict.
#
# Any other rebase conflict or a rejected push is retried with a fresh fetch
# and rebase, up to PUSH_MAIN_ATTEMPTS times (default 5): the other writer may
# have landed a later commit that resolves it. The conflicted paths are printed
# on every attempt. When every attempt fails:
#   - default: exit 1 (a manual run, a human is watching);
#   - PUSH_MAIN_SOFT=1 (the scheduled workflows): never exit red. The unpushed
#     commit is parked on a branch nightly-unpushed/<run>-<attempt>-<job>-<feed>
#     so nothing is lost, the failure is written to the run's nightly status
#     record (scripts/nightly-status.js record; feed PUSH_MAIN_FEED, default
#     "push", label PUSH_MAIN_LABEL), the checkout is reset to origin/main so
#     the job's later steps work from what main really holds, and the script
#     exits 0, after appending HD_PUSH_PARKED=1 to $GITHUB_ENV (so the calling step can tell that
#     nothing reached main). The job's "Publish nightly status" step then pushes the record.
#
# The driver and its attribute line are set per command (`git -c`), never in
# git config or .gitattributes, so other clones keep git's line merge. The
# driver files are copied out of HEAD first: during a rebase the work tree
# holds origin/main, which may predate them.
#
# Run: bash scripts/push-main.sh
set -euo pipefail

MAX_ATTEMPTS="${PUSH_MAIN_ATTEMPTS:-5}"
RETRY_SLEEP="${PUSH_MAIN_RETRY_SLEEP:-5}"   # seconds x attempt between attempts (tests set 0)
SOFT="${PUSH_MAIN_SOFT:-0}"
FEED="${PUSH_MAIN_FEED:-push}"
LABEL="${PUSH_MAIN_LABEL:-Push to main}"
# Target branch: main unless PUSH_MAIN_BRANCH names another (a manual run dispatched on a branch).
BRANCH="${PUSH_MAIN_BRANCH:-main}"

TOOLS="$(mktemp -d)"
trap 'rm -rf "$TOOLS"' EXIT
# Union merge for the nightly status records, always on.
echo "data/nightly-status/*.ndjson merge=union" > "$TOOLS/attributes"
MERGE_ARGS=(-c "core.attributesFile=$TOOLS/attributes")
USAGE_MERGE=0
if [ -f scripts/merge-rpc-usage.js ]; then
  USAGE_MERGE=1
  mkdir -p "$TOOLS/scripts/lib"
  cp scripts/merge-rpc-usage.js "$TOOLS/scripts/"
  cp scripts/lib/rpcUsageMerge.js scripts/lib/runMetricsSummary.js "$TOOLS/scripts/lib/"
  echo "rpc-usage.json merge=rpc-usage" >> "$TOOLS/attributes"
  MERGE_ARGS+=(
    -c "merge.rpc-usage.name=rpc-usage.json counter merge"
    -c "merge.rpc-usage.driver=node $TOOLS/scripts/merge-rpc-usage.js %O %A %B"
  )
fi

apply_merged_usage() {
  local p
  [ "$USAGE_MERGE" = "1" ] && [ -f "$TOOLS/merged/paths.txt" ] || return 0
  while IFS= read -r p || [ -n "$p" ]; do
    [ -z "$p" ] && continue
    mkdir -p "$(dirname "$p")"
    cp "$TOOLS/merged/$p" "$p"
    git add -- "$p"
  done < "$TOOLS/merged/paths.txt"
  if git diff --cached --quiet; then
    return 0
  fi
  if [ "$(git rev-parse HEAD)" = "$(git rev-parse "origin/$BRANCH")" ]; then
    if [ ! -s "$TOOLS/last-msg.txt" ]; then
      echo "Merge rpc-usage.json counters [skip netlify]" > "$TOOLS/last-msg.txt"
    fi
    git commit -q -F "$TOOLS/last-msg.txt"
  else
    git commit --amend --no-edit -q
  fi
}

# Every attempt failed (or a failure that cannot change on retry). $1: why.
give_up() {
  local reason="$1"
  if [ "$SOFT" != "1" ]; then
    echo "::error::$reason"
    exit 1
  fi
  echo "::warning title=${LABEL} not pushed (${FEED})::$reason"
  local branch="" parked=""
  branch="nightly-unpushed/${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}-${GITHUB_JOB:-job}-${FEED}"
  branch="$(printf '%s' "$branch" | tr -c 'A-Za-z0-9._/-' '-')"
  if git rev-parse -q --verify HEAD >/dev/null && git push -q origin "HEAD:refs/heads/$branch" 2>/dev/null; then
    parked=" The unpushed commit is parked on branch $branch."
  else
    parked=" The unpushed commit could not be parked on a branch."
  fi
  if [ -f scripts/nightly-status.js ]; then
    node scripts/nightly-status.js record --feed "$FEED" --severity fail --label "$LABEL" \
      --message "${reason}.${parked}" || echo "::warning::could not write the nightly status record"
  fi
  # Tell the calling step (and later steps) that nothing reached main: the workflow's commit step
  # reads GITHUB_ENV to report changed=false instead of changed=true.
  if [ -n "${GITHUB_ENV:-}" ]; then echo "HD_PUSH_PARKED=1" >> "$GITHUB_ENV"; fi
  # Later steps work from what main really holds (the parked commit is not on it).
  git rebase --abort >/dev/null 2>&1 || true
  git fetch -q origin "$BRANCH" || true
  git reset -q --hard "origin/$BRANCH" || true
  exit 0
}

last_reason=""
for attempt in $(seq 1 "$MAX_ATTEMPTS"); do
  if ! git fetch origin "$BRANCH"; then
    last_reason="git fetch origin $BRANCH failed"
    echo "fetch failed (attempt $attempt/$MAX_ATTEMPTS); retrying"
    sleep $((attempt * RETRY_SLEEP))
    continue
  fi
  PRE_HEAD="$(git rev-parse HEAD)"
  if [ "$USAGE_MERGE" = "1" ]; then
    rm -rf "$TOOLS/merged"
    mkdir -p "$TOOLS/merged"
    git log -1 --format=%B > "$TOOLS/last-msg.txt"
    if ! node "$TOOLS/scripts/merge-rpc-usage.js" --from-git "$(git merge-base HEAD "origin/$BRANCH")" "$PRE_HEAD" "origin/$BRANCH" "$TOOLS/merged"; then
      # A usage file that is not valid JSON never becomes valid on retry.
      give_up "could not merge rpc-usage.json counters; not retrying"
    fi
  fi
  if ! git "${MERGE_ARGS[@]}" rebase "origin/$BRANCH"; then
    conflicted="$(git diff --name-only --diff-filter=U | paste -sd, - || true)"
    echo "conflicted paths:"
    git diff --name-only --diff-filter=U || true
    git rebase --abort || true
    last_reason="rebase onto origin/$BRANCH conflicted in ${conflicted:-unknown paths} after $attempt attempt(s)"
    echo "rebase conflicted (attempt $attempt/$MAX_ATTEMPTS); retrying with a fresh fetch"
    sleep $((attempt * RETRY_SLEEP))
    continue
  fi
  if [ "$USAGE_MERGE" = "1" ]; then
    if ! apply_merged_usage; then
      git reset --hard -q "$PRE_HEAD" || true
      give_up "could not recompute rpc-usage.json counters after rebase; not retrying"
    fi
  fi
  if git push origin "HEAD:$BRANCH"; then
    exit 0
  fi
  last_reason="push to $BRANCH rejected after $attempt attempt(s)"
  echo "push rejected (attempt $attempt/$MAX_ATTEMPTS); retrying"
  sleep $((attempt * RETRY_SLEEP))
done

give_up "could not push to $BRANCH after $MAX_ATTEMPTS attempts: ${last_reason}"
