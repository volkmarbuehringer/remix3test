# Bun Runtime Gotchas

**Source:** consolidated from `remix3-bun-runtime` notes (entrypoint, MIME, pnpm shim, runner, SSR signal, TS scoping, validation)

**Extracted:** 2026-09-19; Bun HMR section added 2026-12-16 at preview release `v0.0.20261217-main-9514c0df` / source `9514c0df` (Bun 1.4.5); Bun 1.5.0 re-check 2026-12-19; previous vendor re-check 2026-12-08 at `v0.0.20261210-main-d0a8767a` / source `d0a8767a`
**Context:** Running this app under Bun (`server.bun.ts`, `test:bun`) and the Node/Bun divergences that don't show up in the Node suite.

## Entrypoint shares the router and handler

`server.bun.ts` and `server.ts` must share one request pipeline. Bun accepts Fetch handlers directly (no Node adapter), so the only difference is how the trusted socket address is read. Extract the try/catch + `X-Client-Ip` stamping into `createServerHandler(router)`; take the IP from Bun's second `fetch` argument:

```ts
const server = Bun.serve({
  port,
  hostname,
  development: !isProduction,
  ...(isProduction
    ? { tls: { key: fs.readFileSync('key.pem'), cert: fs.readFileSync('cert.pem') } }
    : {}),
  fetch(request, runtime) {
    return handleRequest(request, runtime.requestIP(request)?.address ?? '')
      .then(toBunCompatibleResponse)
  },
})
```

`server.requestIP()` is the TCP socket address, so `X-Client-Ip` stays unspoofable (see `security-gotchas` → `references/security-gotchas/security-middleware.md`). Bun auto-loads `.env` — no `--env-file` flag.

**Bun 1.5 production default.** Since Bun 1.5, `Bun.serve()` runs in production mode unless the process is started with `--hot`/`--watch` or the server passes an explicit `development` option; setting `NODE_ENV=development` no longer turns development mode on. `server.bun.ts` passes `development: !isProduction`, so `dev:bun` (also `--watch`), `hmr:bun`, and `start:bun` keep their previous modes. Do not drop it: `NODE_ENV` still decides which `.env` files load and the app's `isProduction` branches, but it is no longer the mode switch for `Bun.serve()`. Also, `development: false` no longer implies `reusePort`; this app is single-process and does not rely on it.

## Bun HMR (`npm run hmr:bun`)

`hmr.bun.ts` runs under Bun and supervises `server.bun.ts` via `@remix-run/bun-hmr` (do not pass `--hot`/`--watch` in `bunArgs`; the runner rejects them). It uses `serve()` from `remix/node-fetch-server` for the loopback proxy, `browserHmrChannel: 'fetch'` to host `/__remix_hmr` same-origin, and `transforms: ['remix/component-hmr/bun-hmr']` for server component HMR. `run()` injects `REMIX_BUN_HMR=1` into the child; `app/assets.ts` branches on `REMIX_NODE_HMR` vs `REMIX_BUN_HMR` to import `remix/node-hmr/runtime` or `remix/bun-hmr/runtime`, and `server.bun.ts` emits `emitServerReady()` after `Bun.serve()` and shuts down on IPC `disconnect`. `Bun.serve()` has no `trustProxy`, so `server.bun.ts` calls `rewriteTrustedProxyOrigin()` (`app/utils/hmr-proxy-origin.ts`, guarded by its test) to rebuild the request URL from `X-Forwarded-Proto`/`X-Forwarded-Host` set by `createFetchProxy({ xForwardedHeaders: true })`; without it same-origin CSRF/redirect checks see the child port instead of the proxy port. The child logs the proxy port via `HMR_PROXY_PORT`. `hmr-shutdown.test.ts` (which also asserts the `/` SSR header renders) and `hmr-startup.test.ts` spawn `hmr.bun.ts` when `bun` is installed (skipped otherwise; under `test:bun` `process.execPath` is Bun).

**Bun automatic JSX import bypasses the HMR loader (root fragments vanish).** `@remix-run/bun-hmr`'s module loader rewrites static imports in its source transform, but Bun's automatic JSX transform injects `import ... from "<jsxImportSource>/jsx-runtime"` *after* that transform. The injected import resolves natively and loads a second copy of `@remix-run/component`, so JSX's `Fragment` is not identity-equal to the server renderer's `Fragment`; the renderer treats it as an ordinary component that returns null, and any component whose root is a fragment disappears — notably `MainNav`, so `hmr:bun` renders pages with no navbar. The app works around it by passing `bunArgs: ['--tsconfig-override', path.join(import.meta.dirname, 'tsconfig.bun-hmr.json')]`; that override sets `jsxImportSource: "./scripts/bun-hmr-jsx"` whose `jsx-runtime.ts` imports `remix/component/jsx-runtime` through `globalThis.__remixBunHmrLoader.createMeta(...).__import(...)`, keeping one module graph (source maps and the component-hmr transform stay untouched). The override affects only the supervised child's Bun TSX compile; browser assets still compile from `tsconfig.json`. Guarded by the home-page `<header>` assertion in `hmr-shutdown.test.ts`; remove the shim if upstream makes the injected JSX import loader-aware.

## `FastResponse` must be materialized at the Bun boundary

`FastResponse` from `remix/node-fetch-server` (#12510) inherits `Response.prototype`, so `instanceof Response` is true, but `Bun.serve()` rejects the wrapper:

```
error: Expected a Response object, but received 'FastResponse { ... }'
```

Bun then serves its development fallback page with status 200. Node's `serve()` writes `FastResponse` directly, so keep `FastResponse` in the route helpers (PDF downloads, `/metrics`) and adapt only at the Bun entry via `app/utils/bun-response.ts`:

```ts
export function toBunCompatibleResponse(response: Response): Response {
  if (!(response instanceof FastResponse)) return response
  return new Response(response.body, response)
}
```

`new Response(response.body, response)` materializes the lazy native response and preserves status, headers, and streaming. Guarded by `app/utils/bun-response.test.ts`; `server-startup.test.ts` fetches `/metrics` through the Bun entry under `npm run test:bun`.

Node-side, `securityHeaders()`, `fastResponseCsp()`, and `requestId()` mutate a `FastResponse`'s headers in place instead of rebuilding it, and `/metrics` also bypasses `session()`/`loadAuth()`/`skipCsrf()` through `exceptMetrics()`: the session middleware rebuilds any response whose `Set-Cookie` it appends, which would materialize the wrapper before either server entry sees it.

## Shutdown must mirror the Node entry

`Bun.serve()`'s `server.stop()` already closes idle keep-alive connections and waits for in-flight requests, but it has no timeout or second-signal escalation. `server.bun.ts` mirrors `server.ts`: `SHUTDOWN_TIMEOUT_MS = 10_000`, a timer calls `server.stop(true)`, a second `SIGINT`/`SIGTERM` calls `server.stop(true)` immediately, and cleanup failures exit 1. `server.stop(true)` terminates in-flight requests and closes websockets. Keep the two entries in sync; `server-startup.test.ts` covers both entries (the Node case skips under Bun and the Bun case skips under Node), each asserting GET `/` → 200, SIGTERM → exit 0, and `[shutdown] SIGTERM: draining connections`.

## `File` appends `;charset=utf-8`

```js
new File(['x'], 'a.txt', { type: 'text/plain' }).type
// node: "text/plain"    bun: "text/plain;charset=utf-8"
```

An exact-match allowlist (`ALLOWED_MIME_TYPES.has(file.type)`) then rejects valid uploads with `Dateityp nicht erlaubt.`

Compare the media type only and store the normalized value:

```ts
import { ContentType } from 'remix/headers/content-type'

export function normalizeMimeType(mime: string): string {
  return ContentType.from(mime).mediaType?.toLowerCase() ?? ''
}
```

`ContentType.from()` is browser-safe (usable from `app/utils/upload-validation.ts`), handles quoted/parameterized values (#11901), and preserves the media type's case — lower-case it here. Keep the client-safe validator and `app/middleware/uploads.ts` in sync.

## `bun run <bin>` silently runs Node in pnpm projects

pnpm generates `node_modules/.bin/<bin>` as a `/bin/sh` shim ending in `exec node <entry> "$@"`. Bun runs the shim as a shell script, which hands off to Node, so `process.versions.bun` is undefined and every `IS_BUN` branch stays off — silently, with no error.

Force the runtime or bypass the shim:

```sh
bun --bun run <bin> <args>              # force Bun through the shim
bun node_modules/<pkg>/dist/<cli>.js    # invoke the real entry
```

Find the real entry in the package's `package.json` `bin` field. `bunx <bin>` resolves the same shims and is affected. A `bun run <script>` whose own command is `bun …` is fine; the trap is the resolved-bin shim.

Detection: the target prints a Node version, `process.versions.bun` is undefined, or a Bun-specific branch doesn't fire (e.g. `@remix-run/test`'s `IS_BUN` skips the Node coverage loader).

## `test:bun` must call the remix dist CLI directly

```jsonc
"test:bun": "NODE_ENV=test bun node_modules/remix/dist/cli-entry.js test"
```

Plain `bun run remix test` goes through the pnpm shim and runs the whole suite under Node; the tell is Node's `module.register()` DEP0205 warning and `IS_BUN === false`. `bun --bun run remix test` also works.

`@remix-run/test` is Bun-aware (`src/lib/runtime.ts`: `IS_BUN = typeof process.versions.bun === 'string'`): native Bun `Glob` for discovery (pnpm symlink cycles), `importModule()` skips `@remix-run/node-tsx` (Node APIs that fail in Bun if statically imported), and the Node V8 coverage loader is skipped — `--coverage` is not meaningful under Bun. Browser and e2e tests work under Bun, but upstream #12492 scopes its Bun scripts to server + e2e (`--type server --type e2e`); this app's `test:bun` follows that, leaving the browser suite to Node (`npm run test:browser`). E2E remains in the Bun job and Playwright needs no adjustment.

**Bun 1.5 test changes are unreachable here.** Bun 1.5 made async `.resolves`/`.rejects`/async `toThrow` return promises that must be awaited, hoisted `vi.mock()`/`jest.mock()`, and made `"vitest"` imports behave like Vitest. Those rules apply to tests importing `bun:test` or `vitest`; this app uses `remix/test` + `remix/assert` (and `assert.rejects` calls are already awaited), with no vitest/jest imports. Re-checked at Bun 1.5.0: server-startup and both Bun HMR tests pass (3 pass; the 3 Node-entry cases skip under Bun), a browser file also runs under Bun (ThemeToggle 22/22 on Chromium + Firefox), and `test:bun` is green at Bun 1.5.0.

## SSR `handle.signal` is not an `AbortSignal`

`@remix-run/component`'s server runtime gives every component `signal: ssrSignal`, a frozen plain object (`dist/server/stream.js`), not an `AbortSignal`. Registering `handle.frame.addEventListener(type, fn, { signal: handle.signal })` during SSR throws `TypeError: Type error` under Bun. Node duck-types the shape (it exposes `aborted` plus no-op `addEventListener`), so the Node suite stays green on unguarded code.

Frame/DOM reload events only fire in the browser, so register them after the client commit with `handle.queueTask`. A queued task is a no-op during SSR, so it replaces the `typeof document` guard:

```ts
handle.queueTask(() => {
  handle.frame.addEventListener('reloadComplete', reloadFromFrame, { signal: handle.signal })
})
```

Keep `handle.signal` on the registration for teardown: a disposed entry removes its listeners; the task's own abort signal is for work that should also stop on the next render. Use `typeof document !== 'undefined'` only for **render-time** DOM reads that need a server fallback (for example `if (typeof document === 'undefined') return null`) — not to register listeners, observers, `matchMedia`, or `EventSource` in setup. The guide (ch. 05 §"DOM work with ref and queueTask") says to schedule browser-only setup after the commit; setup-time registration is what the frozen `handle.signal` stub punishes under Bun. `render()` in `remix/component/test` calls `root.flush()`, which drains queued tasks, so a browser test that clicks immediately after mounting still observes the listener.

Audit with:

```sh
rg -n "if \(typeof (document|window) !== 'undefined'\)" app --glob '!*.test.*'
```

Every remaining hit in a `clientEntry` setup body should either move into `handle.queueTask` or be a render-time fallback; `handle.frame.addEventListener` counts too. The 2026-11-14 §04 pass converted the nav/sidebar toggles, appointment grid, lists editor, uploads dropzone and bulk actions, confirm dialog, grid announcer, and message composer this way.

Sweep every `addEventListener(..., { signal: handle.signal })` that can run during SSR. Typecheck and Node tests cannot catch it: `Handle.signal` is declared `AbortSignal`, and Node accepts the real `ssrSignal`. Run the server render under Bun — `renderToString()` executes a `clientEntry`'s setup body during SSR, so a server test rendering the entry goes red under `test:bun` when the registration is still in setup:

```tsx
// app/actions/lists/public/lists-search.test.tsx
import { renderToString } from 'remix/component/server'

it('server-renders without registering frame listeners', async () => {
  let html = await renderToString(<ListsSearch />)
  assert.ok(html.length > 0)
})
```

Confirmed at Bun 1.4.3 / Node 26.12.0: `handle.frame` is a real `TypedEventTarget`, and Node accepts that exact frozen object while rejecting `Object.freeze({})`.

## Scope `@types/bun` in a dedicated TypeScript program

Bun's global `fetch` type requires `preconnect`, so putting `"bun"` in the main program breaks every test that mocks `fetch` (`TS2322 … Property 'preconnect' is missing`).

- `tsconfig.json`: keep `types: ["node", "remix/assets/types/hmr"]`; add `"exclude": ["server.bun.ts"]`.
- `tsconfig.bun.json`: `extends` the base, `types: ["node", "bun", …]`, `files: ["server.bun.ts"]`.
- `typecheck`: `tsc --noEmit && tsc -p tsconfig.bun.json --noEmit`.
- `typecheck:bun` (opt-in): `bun check && bun check -p tsconfig.bun.json`.

`bun check` (Bun ≥ 1.4.3) uses the TypeScript 7 checker on all cores and reads the same programs; it matches `tsc --noEmit` (including `noUncheckedIndexedAccess`), runs ~1.4s vs ~16s for two `tsc` runs, only checks, exits `1` on errors (tsc exits `2`), and exits non-zero on an empty program. Keep Node-first `typecheck` as the default. Since Bun 1.5, `bun check` follows TypeScript 7.1 (matching the app's `typescript` 7.1.2) and defaults `target` to `es2026`; this app sets `target: ESNext` and neither `incremental` nor `composite`, so Bun writes no `tsconfig.bun-check.tsbuildinfo`. `@types/bun` is bumped to 1.5.0 to match the installed Bun 1.5.0 runtime.

**Bun 1.5 built-in commands yield to package scripts.** Bun 1.5 exposes built-in `bun lint`/`bun fmt`/`bun check`/`bun compile`, but an existing package script with the same name wins: `bun lint` here executes the `lint` script (oxlint + theme conformance) and appends extra CLI flags to that shell command. `bun check` runs the built-in because there is no `check` script, and `bun fmt` runs the built-in because the script is named `format`. Pass `--no-script` (for example, `bun lint --no-script`) to force the built-in tool. The repo keeps oxlint/oxfmt as the canonical Node-first commands for CI.

**Bun's global `File` rejects vendor structural file types.** Bun merges its own `File` (which adds `image()`) onto the DOM `File`, so `FileLike = File` in `remix/file-storage` rejects the streaming `FileUpload` even though the runtime only reads `name`/`type`/`size`/`stream()`:

```text
app/middleware/upload-files.ts(113,32): error TS2741:
Property 'image' is missing in type 'FileUpload' but required in type 'File'.
```

The main program accepts the same call; only the Bun program fails. Diagnose the two programs separately (`npm run typecheck` runs the Bun program only after the first passes, with no program label) by running `./node_modules/.bin/tsc -p tsconfig.bun.json --noEmit` directly. Fix with a narrow, commented cast at the storage boundary:

```ts
// Bun's global `File` adds `image()`; the backend only reads metadata and
// `stream()`, so the structural mismatch is type-level only.
await storage.set(key, upload as unknown as File)
```

Do not widen `FileUpload`, edit vendor types, or add `"bun"` to the main program.

## Validation result

Under Bun the suites match Node (server/browser/e2e all green; ~8% faster in the 2026-09-24 run). Re-checked on Bun 1.5.0 / Node 26.15.0 (2026-12-19): `npm run typecheck` and `npm run typecheck:bun` clean, focused Bun server-startup/HMR tests 3/3 with Node-only skips, ThemeToggle browser test 22/22 under Chromium + Firefox, and `test:bun` green. Keep pnpm for installs: it is what the scripts, Dockerfile, and CI use. The old blocker — `bun install` choking on the `remix@github:…#path:packages/remix` lockfile entry and 404ing — is historical. Since the 2026-11-04 preview-release migration the package specs are plain `https://github.com/remix-run/previews/releases/download/<tag>/*.tgz` URLs (the 2026-11-03 retained-tarball form resolved cleanly with `bun install --dry-run --lockfile-only`, Bun 1.4.4); re-verify the release-asset form before switching the install workflow. The supported path is still `pnpm install`.
