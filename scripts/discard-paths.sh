#!/usr/bin/env bash
# Put the named paths back to what HEAD holds: a tracked file is restored (even when the failed run deleted
# it), an untracked file is deleted. A snapshot shard directory (name ending .d, e.g. tel-holders.d, the
# sharded form of tel-holders.json) is restored and cleaned whole: its tracked files are put back and its
# untracked, non-ignored files removed (git clean without -x: a gitignored file inside it stays). Any other directory argument and any unknown path is skipped. Nothing else in the
# work tree is touched.
#
# The nightly's "discard a skipped snapshot" steps use it with the snapshot's own output files
# (node scripts/workflow-paths.js files --keep-missing ...), so a refused snapshot cannot publish a row or
# a half-written shard, while the staking pulls (funding-wallets.json, staker-balances) and any other
# step's output survive.
#
# Run: bash scripts/discard-paths.sh <path>...
set -euo pipefail

for f in "$@"; do
  f="${f%/}"
  if [ -d "$f" ]; then
    case "$f" in
      *.d) git checkout -- "$f" 2>/dev/null || true; git clean -fdq -- "$f" ;;
    esac
    continue
  fi
  if git ls-files --error-unmatch -- "$f" >/dev/null 2>&1; then
    git checkout -- "$f"
  elif [ -e "$f" ]; then
    rm -f -- "$f"
  fi
done
