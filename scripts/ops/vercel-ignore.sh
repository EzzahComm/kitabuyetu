#!/bin/sh
# Vercel skips on zero. Unknown input, empty diffs and manual rebuilds must build.
case "${VERCEL_PROJECT_ID:-}" in
  prj_nPuciumAJv8M4Xjko4QXQoeraUqK|prj_QMY9yiFikWgFJxsUz6kOEutfDciw|prj_tbYirC3teytAysYQkHHlbYo6zGKZ) ;;
  *) exit 1 ;;
esac
[ "${FORCE_BUILD:-}" != 1 ] || exit 1
base=${VERCEL_GIT_PREVIOUS_SHA:-}
case "$base" in ''|*[!a-fA-F0-9]*) exit 1 ;; esac
[ "${#base}" = 40 ] || exit 1
cd "$(git rev-parse --show-toplevel)" || exit 1
[ -f scripts/ops/vercel-ignore.sh ] || exit 1
head=$(git rev-parse --verify HEAD) || exit 1
git merge-base --is-ancestor "$base" "$head" || exit 1
git diff --quiet "$base" "$head" --
[ "$?" = 1 ] || exit 1
# These standalone sites have their own dependencies and are excluded by tsconfig.
git diff --quiet "$base" "$head" -- . ':!sites/rotary/**' ':!sites/subira/**' ':!sites/jessy-trends/**' ':!docs/archive/**' ':!docs/audits/**' ':!README.md' ':!AGENTS.md' || exit 1
exit 0
