#!/bin/sh
# Vercel skips a build on exit 0. Respect manual redeploys and unknown history.
[ "${VERCEL_PROJECT_ID:-}" = prj_tbYirC3teytAysYQkHHlbYo6zGKZ ] || exit 1
base=${VERCEL_GIT_PREVIOUS_SHA:-}
case "$base" in ''|*[!a-fA-F0-9]*) exit 1 ;; esac
previous=$(git rev-parse --verify "$base^{commit}" 2>/dev/null) || exit 1
head=$(git rev-parse --verify HEAD) || exit 1
[ "$previous" != "$head" ] || exit 1
# Changes outside this short list still build, including schema, auth, tests,
# configuration, dependencies and every shared module.
git diff --quiet "$previous" "$head" -- . ':!docs/archive/**' ':!sites/rotary/**' ':!sites/subira/**'
