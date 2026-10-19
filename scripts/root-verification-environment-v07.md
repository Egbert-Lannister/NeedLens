# Root verification child environment — preparation only

This small module constructs an environment; it has **no install, generate, build, audit, process-stop or root-write CLI**. The separate root integration still needs source/package/lock/installed pins, a quiet runner/lease window, backups, exact approved dependency delta and operator approval. Do not use this wrapper as proof those gates passed.

`rootVerificationEnvironment({root,sandbox,phase,nodeEnv,inherited})` returns `{env,inventory,diagnostic}`. Only pass `env` directly to a reviewed `spawn(process.execPath, argv, {cwd:root, env, windowsHide:true})`; **never print or persist the env object**. Keep only the names/body-free diagnostic and inventory hashes. Caller must create a new sandbox with `home`, `appdata`, `localappdata`, `tmp`, `npm-cache`, and two zero-byte `empty.npmrc` / `empty-global.npmrc` files.

## Environment boundary

- Locally parse every `.env*` filename in root and its Prisma schema directory with Node and dotenv parsers; return only union key names, file paths/sizes/hashes, never values. Do not rename/edit/copy those files.
- Put every discovered key in childenv as an explicit empty string, then apply only reviewed OS/synthetic settings. Unknown settings stay empty; a resulting missing-configuration failure is not permission to restore live values.
- Drop **all** inherited values, including PATH/COMSPEC/SystemRoot, arbitrary NODE_OPTIONS/NODE_PATH, npm auth/config and proxies. PATH contains only the verified real directory of `process.execPath` and the fixed, verified `C:/Windows/System32`; COMSPEC is that directory's regular `cmd.exe`, SystemRoot/WINDIR are verified `C:/Windows`, and PATHEXT is fixed. The wrapper refuses another host layout rather than trusting an ambient path. Other tools need an explicit reviewed allowlist. Set independent home/cache/config, TLS verification, disabled install lifecycle scripts, unconfigured model, disabled live probes and an explicit sandbox SQLite sentinel URL. A discovered NODE_OPTIONS is replaced by the controlled preload, not inherited.
- Non-secret model controls have explicit verification defaults: `RESEARCH_MODEL_TIMEOUT_MS=120000` and `RESEARCH_MODEL_PRICES_JSON={}`. The 2026-10-15 full regression exposed that blanking a configured numeric timeout produces `MODEL_TIMEOUT_CONFIG_INVALID` before mocked model tests run. These fixed defaults do not restore any live credential, endpoint or price, and the original failed regression remains recorded.
- `DATABASE_URL` always points to `schema-only-do-not-create.db`; validate/generate/build are not allowed to create it. This wrapper itself does not perform or authorize those commands. Tests use Prisma **validate only** on a new temporary synthetic schema.
- Reject case-ambiguous dotenv keys, symlinks/nonregular files, oversized env files, and project `.npmrc` requiring separate review. Parent/child environments are distinct; the caller's process.env is not mutated.
- Preload validates dotenv file inventory/hash again before application imports. Sync/callback/promise file reads validate the actual returned bytes; newly added or changed env files abort before the framework can load unshadowed keys. A failure sets a nonzero process exit even when a framework catches the read error. A late project `.npmrc` is also refused. File bodies never enter the audit log.
- The preload checks shadowed environment values remain unchanged on process exit. Logs contain changed **key names**, never values. Use absolute Node/CLI binaries with separately reviewed hashes; this is not an OS sandbox for arbitrary hostile dependency code or arbitrary file-descriptor readers.

## Network phases

| Phase | Allowed transport |
|---|---|
| `checks` | Loopback and local Windows named-pipe IPC only; no fonts, model, source, npm or engine public hosts |
| `npm` | HTTPS/443 `registry.npmjs.org` only |
| `engines` | HTTPS/443 `binaries.prisma.sh` only |
| `build` | Explicit opt-in: HTTPS/443 `fonts.googleapis.com` / `fonts.gstatic.com` for the existing Next Google Font, plus loopback/local IPC; no model, source or package hosts |

Fetch, HTTP(S), sockets and DNS entry points are guarded. Logs contain time/PID/phase, a known destination label or `unapproved-host`, numeric port and allowed/denied; never URL paths, queries, headers, request/response bodies or credentials. The pinned SheetJS CDN is **not** silently added to this request's npm-only policy. A compatible incremental install need not touch the unchanged SheetJS package; if a future install lacks the official tarball/cache and requests it, fail and record the limitation. Stop and obtain a reviewed explicit extension if necessary; this module does not authorize that request.

The `build` phase was added explicitly on 2026-10-15 after the no-public-network build correctly failed to fetch the existing DM Sans font. That failed build remains recorded; this is not a claim that it ran offline. The default `checks` phase still refuses fonts, and npm/engine phases are unchanged. Live research credentials remain shadowed in every phase.

No positive registry/engine/font download was made in these tests. Positive destination matching is pure policy validation; denied network paths are checked before transport. This is not a substitute for a future actual online audit or build.

## Offline canary tests

```text
node --test --experimental-test-isolation=none scripts/root-verification-environment-v07.test.mjs
```

All filesystem writes are new `n2c-root-env-canary-*` temporary directories containing unmistakably synthetic values. Tests load the installed real Next `@next/env`, run the installed Prisma CLI **validate** against a synthetic SQLite schema with existing engine paths (no DB connection/generation/migration), and run real Vitest with dotenv loading deliberately enabled. They prove unknown/multiline/expanded/schema keys, model key, live-looking DB URL and injection settings cannot enter the effective environment. Network, stale inventory, async-read and npmrc guards are independently covered. Temporary fixtures are cleaned only after asserting their absolute path remains inside the intended temp namespace.

Root real `.env`, root dependency files, installed tree, business/benchmark DBs and frozen research are not changed or included as canary input. Child stdout/stderr may be retained by the future reviewed executor only after environment isolation succeeds; do not log an unsanitized process environment to diagnose a failure.
