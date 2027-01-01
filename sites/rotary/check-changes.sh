#!/bin/sh
# Preserve rebuilds on shared, deployment, and unknown paths.
[ "${VERCEL_PROJECT_ID:-}" = prj_VJnrBP4FKhG8c1EElZO7SaOzKjDn ] || exit 1
[ "${FORCE_BUILD:-}" != 1 ] || exit 1
base=${VERCEL_GIT_PREVIOUS_SHA:-}
case "$base" in ''|*[!a-fA-F0-9]*) exit 1 ;; esac
[ "${#base}" = 40 ] || exit 1
cd "$(git rev-parse --show-toplevel)" || exit 1
[ -f sites/rotary/check-changes.sh ] || exit 1
head=$(git rev-parse --verify HEAD) || exit 1
git merge-base --is-ancestor "$base" "$head" || exit 1
git diff --quiet "$base" "$head" --
[ "$?" = 1 ] || exit 1
git diff --quiet "$base" "$head" -- . ':!app/**' ':!lib/**' ':!components/**' ':!docs/**' ':!sites/subira/**' ':!sites/jessy-trends/**' ':(exclude)__tests__/**' || exit 1
exit 0
