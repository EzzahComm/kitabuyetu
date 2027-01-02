# Build filters

Set the Vercel Ignored Build Step on Ukooyetu and Kitabuyetu WhatsApp staging only. Use the equivalent of scripts/ops/vercel-ignore.sh in the project setting, or run sh scripts/ops/vercel-ignore.sh after this file lands. Set FORCE_BUILD=1 for a manual override. Missing history builds normally. The script also supports isolated Kitabuyetu preview testing.

Keep the root vercel.json free of ignoreCommand to preserve the separate main branch production promotion gate. Rotary has an isolated configuration in its own project directory. Subira retains its existing command. Test with node --test scripts/ops/*ignore.test.mjs.

## Protected production job

The production job keeps the required CI checks and branch freshness checks. On the first attempt, `production-diff.mjs` looks up both public aliases with the existing Vercel deployment permission. Both must resolve to the same ready production deployment, project, repository and main SHA. The job skips the remote build only for a nonempty Markdown-only diff under `docs/` or changes to the root README.md and AGENTS.md. It still runs live smoke checks.

The comparison starts at the serving commit, so a documentation push after a failed runtime release cannot conceal that release. Unavailable history, unexpected metadata, conflicting aliases or API errors fall back to building. Re-run the workflow for the current main commit to force the normal deployment path, including after a configuration-only change. Do not use documentation paths as runtime inputs without first narrowing the allowlist.
