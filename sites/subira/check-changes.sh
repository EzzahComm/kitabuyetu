#!/bin/sh
# Vercel skips the deployment on exit 0. Run a build if the base is
# unavailable or a release is explicitly rebuilt at the same revision.
base=${VERCEL_GIT_PREVIOUS_SHA:-}
case "$base" in
  ''|*[!a-fA-F0-9]*) exit 1 ;;
esac
previous=$(git rev-parse --verify "$base^{commit}" 2>/dev/null) || exit 1
head=$(git rev-parse --verify HEAD) || exit 1
[ "$previous" != "$head" ] || exit 1
git diff --quiet "$previous" "$head" -- ':(top)sites/subira'
