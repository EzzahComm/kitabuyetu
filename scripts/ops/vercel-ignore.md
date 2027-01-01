# Build filters

Set the Vercel Ignored Build Step on Ukooyetu and Kitabuyetu WhatsApp staging only. Use the equivalent of scripts/ops/vercel-ignore.sh in the project setting, or run sh scripts/ops/vercel-ignore.sh after this file lands. Set FORCE_BUILD=1 for a manual override. Missing history builds normally. The script also supports isolated Kitabuyetu preview testing.

Keep the root vercel.json free of ignoreCommand to preserve the separate main branch production promotion gate. Rotary has an isolated configuration in its own project directory. Subira retains its existing command. Test with node --test scripts/ops/*ignore.test.mjs.
