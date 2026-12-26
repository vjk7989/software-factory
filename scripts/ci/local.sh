#!/usr/bin/env bash
# The Mac's CI. Usage: scripts/ci/local.sh [--all | --full] [changed file...]
# With no files it takes what differs from main; without git, everything.
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 2

export FACTORY_BUILD_LOCK=${FACTORY_BUILD_LOCK:-$PWD/../run/.heavy-build.lock}
min_free_gb=15
jobs=${CARGO_BUILD_JOBS:-6}
[ "$jobs" -le 6 ] || jobs=6
export CARGO_BUILD_JOBS=$jobs

changed() {
  local base
  base=$(git merge-base HEAD origin/main 2>/dev/null || git merge-base HEAD main) || return 1
  git diff --name-only --no-renames --relative -z "$base" && git ls-files --others --exclude-standard -z
}

flags=() files=()
for arg in "$@"; do
  case $arg in --all|--full) flags+=("$arg") ;; -*) echo "unknown option $arg" >&2; exit 2 ;; *) files+=("$arg") ;; esac
done

if [ ${#files[@]} -gt 0 ] || [[ " ${flags[*]-} " == *" --all "* ]]; then
  plan=$(node scripts/ci/affected.ts ${flags[@]+"${flags[@]}"} ${files[@]+"${files[@]}"}) || exit 2
elif git rev-parse -q --verify HEAD >/dev/null 2>&1; then
  plan=$(changed | node scripts/ci/affected.ts ${flags[@]+"${flags[@]}"} -) || { echo "cannot list what changed since main; use --all" >&2; exit 2; }
else
  echo "no git history: checking everything"
  plan=$(node scripts/ci/affected.ts --all) || exit 2
fi
value() { sed -n "s/^$1=//p" <<<"$plan"; }
core=$(value core) rust=$(value rust) deps=$(value deps) full=$(value full) tests=$(value tests)
printf 'plan: core=%s rust=%s deps=%s full=%s\n' "$core" "$rust" "$deps" "$full"
if [ "$core$rust$deps" = falsefalsefalse ]; then echo "nothing to build"; exit 0; fi

logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT

# Runs one part, keeps its output, and records the result and the time.
part() {
  local name=$1 start=$SECONDS result=ok
  shift
  "$@" >"$logs/$name.log" 2>&1 || result=FAILED
  echo "$result $((SECONDS - start))s" >"$logs/$name.result"
  echo "$name: $(cat "$logs/$name.result")"
}

# A heavy part waits for the one heavy build allowed on this Mac, and needs room on disk.
heavy() {
  local name=$1 free
  shift
  free=$(df -Pk . | awk 'NR == 2 { print int($4 / 1048576) }')
  if [ "$free" -lt "$min_free_gb" ]; then
    echo "refusing: ${free} GB free, ${min_free_gb} needed" >"$logs/$name.log"
    echo "FAILED 0s" >"$logs/$name.result"
    echo "$name: refused, ${free} GB free, ${min_free_gb} needed"
    return
  fi
  mkdir -p "$(dirname "$FACTORY_BUILD_LOCK")"
  part "$name" scripts/ci/locked.pl "$@"
}

if [ ! -d node_modules ] && [ "$core$deps" != falsefalse ]; then
  part install npm ci --ignore-scripts
fi

# Light parts, all at once.
part ci-rules node --test scripts/ci/affected.test.ts &
if [ "$core" = true ]; then
  part typecheck npm run typecheck &
  part web npm run web:build &
  # shellcheck disable=SC2086 # the list is split into file names on purpose
  if [ -n "$tests" ] && [ "$full" != true ]; then part tests node --test $tests & fi
fi
if [ "$deps" = true ]; then part dependencies npm run deps:check & fi
wait

# Heavy parts, one after the other, each with a time limit in minutes. The time shown includes waiting for the lock.
# shellcheck disable=SC2086
if [ "$full" = true ]; then heavy full-suite 5 node --test $tests; fi
if [ "$rust" = true ]; then heavy rust 40 cargo test --locked --workspace --manifest-path desktop/Cargo.toml; fi

status=0
for result in "$logs"/*.result; do
  grep -q '^ok' "$result" && continue
  status=1
  log=${result%.result}.log
  printf '\n--- %s (last 40 lines)\n' "$(basename "$log" .log)"
  tail -n 40 "$log"
done
exit $status
