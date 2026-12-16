# Remix 3 HMR Dev Server — Adoption & Debugging

**Source:** `remix3-hmr-dev-server`

**Extracted:** 2026-08-10
**Revalidated:** 2026-12-16 against preview release `v0.0.20261216-main-55862949` / source `55862949` (#12543 adds fetch-mode browser HMR via `runner.fetch(request)` and `publicUrl`, and both the CLI template and app own their `hmrEventServer`; #12558 moves the proxy to `serve()` with async shutdown; #12559 makes the node-hmr child exit on graceful shutdown via `process.channel?.unref()` and the signal-listener check; #12472 moves the proxy `listen()` before the child spawn; #12471 adds the 30 s SSE heartbeat; the 2026-11-13 findings below were checked against `v0.20261113.33720-main-5af14d52` / source `5af14d52`: `@remix-run/node-hmr` 1.0.0, `@remix-run/assets` and `@remix-run/component-hmr` from that release; `hmr.ts` delegates to `createHmrReadyFetch()`; #12290 fixes nested-closure forward references).
**Context:** This app adopted the opt-in HMR dev server from `@remix-run/node-hmr` + `@remix-run/component-hmr`. `npm run hmr` runs `hmr.ts`, which spawns `server.ts` as a child behind a readiness-gated loopback proxy (proxy :44100, SSE :44101, child :44102). These are the app-specific pitfalls hit while wiring and smoke-testing it; re-grep the installed `@remix-run/node-hmr` / `@remix-run/assets` before trusting a line number after a bump.

## Current API anchors (release `v0.0.20261216-main-55862949`)

- `run(entry, options)` overloads at `@remix-run/node-hmr/dist/index.d.ts:160-167`; `RunOptions` at `:4` with `browserHmrChannel` at `:11`, plus `cwd`/`entryArgs`/`env`/`nodeArgs`/`watch`; fetch mode narrows the result to include required `fetch(request)` (`:160-166`), and `NodeHmrRunner.fetch?` is present only when the runner owns HTTP endpoints.
- `createHmrReadyFetch(runner, fetch, options)` at `dist/index.d.ts:148`; `dist/index.js:16-17` uses `shouldRetrySafeUnavailableRequest` (`:78`) for GET/HEAD on `502/503/504` **or** a thrown error.
- `createBrowserHmrChannel`/`emitServerReady` at `dist/runtime.d.ts:17`/`:25`.
- `browserHmrChannel` modes: server (default; standalone internal server, default host `127.0.0.1`/path `/hmr`, or custom `port`/`host`/`pathname`) or fetch (`mode: 'fetch'`, default pathname `/__remix_hmr`, served through `runner.fetch(request)`; `createBrowserHmrFetchChannel` at `dist/lib/runner.js:867`, default pathname `dist/lib/browser-events.js:4`). `publicUrl` overrides the advertised EventSource URL/path in either mode; `register.ts` accepts a leading-`/` path or HTTP URL.
- `REMIX_NODE_HMR` is injected by the runner itself (`dist/lib/runner.js:17`, `buildChildProcessEnv` at `:1063`) — never set it yourself.
- The `fingerprint cannot be used with watch mode` guard is at `@remix-run/assets/dist/lib/asset-server.js:811` (source `src/lib/asset-server.ts:1342`).
- The browser HMR channel is an **EventSource** at `http://127.0.0.1:<HMR_PORT>/hmr` (`@remix-run/assets/dist/lib/hmr.js:90`; channel default host `127.0.0.1`, port `proxy + 1`), not a WebSocket on the proxy port. The app runs fetch mode on its own `hmrEventServer` at `/hmr`, so the EventSource URL stays `http://127.0.0.1:<hmrEventServer.port>/hmr`.
- `componentHmr` setup-state rewriting lives in `@remix-run/component-hmr/dist/lib/transform.js` (`createHmrImplementation` at `:777` builds the retained setup source; `rewriteReferences` at `:860`; arrow-function components/client entries are supported since #12570, and the former `createSetupSource` helper is gone, at source `55862949`).

## Problem

Hooking the upstream HMR template into this app produced four non-obvious failures:

1. **`fingerprint` × `watch` conflict** — `@remix-run/assets` throws `TypeError: fingerprint cannot be used with watch mode` at `createAssetServer` when both are set. The app enables content fingerprinting outside development, so enabling `watch: isDevelopment` (required for HMR) crashes the dev server at boot unless fingerprinting is gated to non-dev.
2. **IPv6/IPv4 loopback mismatch** — the child inherits the app's `HOST = 'localhost'` default and binds `[::1]:<appPort>`, while `createFetchProxy('http://127.0.0.1:<appPort>')` dials IPv4. Result: `ECONNREFUSED 127.0.0.1:<appPort>`, proxy answers 500, and curl to the child returns `000`.
3. **Ready-gate wedge** — `runner.ready()` blocks until the child calls `emitServerReady()`. If the child crashes at boot (DB init at `server.ts` top-level, or a `REQUIRED_ENV` throw, both happen *before* `listen()` → before `emitServerReady()`), `ready()` never resolves and **every** proxy request hangs indefinitely — the browser just spins.
4. **SIGKILL-orphaned child** — `kill -9` of the hmr proxy leaves the child holding the app port; the next `npm run hmr` child then `EADDRINUSE`s and drops into the wait-for-file-change state (the port is effectively bricked until manually cleaned).

## Solution

### 1. Gate fingerprint (and minify) to non-dev, `app/assets.ts`

```ts
import { componentHmr } from 'remix/component-hmr/assets'

const isDevelopment = process.env.NODE_ENV === 'development'
const isHmr = Boolean(isDevelopment && process.env.REMIX_NODE_HMR)

export const assetServer = createAssetServer({
  ...config.assets,
  watch: isDevelopment,
  ...(isHmr
    ? {
        hmr: {
          channel: async () =>
            (await import('remix/node-hmr/runtime')).createBrowserHmrChannel(),
          moduleImporter: 'remix/multiple-import-maps-polyfill',
        },
      }
    : {}),
  ...(isDevelopment ? {} : { fingerprint: true }),
  ...(isDevelopment ? { sourceMaps: 'external' } : {}),
  minify: !isDevelopment,
  scripts: {
    define: { /* existing */ },
    ...(isHmr ? { loaders: [componentHmr()] } : {}),
  },
})
```

The object `hmr` form (`{ channel, moduleImporter }`) is what the authored §11 chapter documents; `app/assets.ts` uses it with `remix/multiple-import-maps-polyfill`, matching the app entry's `processClientEntryPreloads` polyfill. The loader import is `componentHmr` (the pre-split `uiHmr` name is gone), and fingerprinting is the boolean `fingerprint: true` outside development.

### 2. Pin the child to IPv4 loopback, `hmr.ts`

Put `HOST: '127.0.0.1'` **after** `...process.env` in the runner's child env so any production `HOST=0.0.0.0` in `.env` can't leak into the dev child:

```ts
hmrRunner = run('server.ts', {
  env: {
    ...process.env,
    PORT: String(appPort),
    HMR_PROXY_PORT: String(hmrProxyServer.port),
    HMR_EVENT_PORT: String(hmrEventServer.port),
    HOST: '127.0.0.1',
  },
  nodeArgs: ['--import', 'remix/node-tsx', '--import', 'remix/component-hmr/node'],
  browserHmrChannel: {
    mode: 'fetch',
    pathname: '/hmr',
    publicUrl: `http://127.0.0.1:${hmrEventServer.port}/hmr`,
  },
})
```

The assignment runs after `await serve(...)` returns in §2a. `HMR_PROXY_PORT` uses `hmrProxyServer.port` so an ephemeral `PORT=0` reports the actual bound port to the child. The app uses `remix/component-hmr/node` directly; the pre-`55862949` local no-source-map hook is retired (§6).

### 2a. Listen before spawning the child (#12472, #12558, #12543)

Since `9345dc17` the CLI template listens on the proxy port, awaits `listening`, and only then calls `run()`. Since #12558 both the template and the app use `serve()` from `remix/node-fetch-server`, which returns a `FetchServer` after `listen` and exposes the bound `.port`; since #12543 they also own the `hmrEventServer` and pass fetch mode (default server mode still exists, but the template avoids it so event port/CORS/shutdown are explicit). The app keeps its custom pieces (`configuredPort`, `HMR_EVENT_PORT`, `HOST: '127.0.0.1'`, and the `createHmrFetch` timeout wrapper):

```ts
let hmrProxyServer: FetchServer | undefined
let hmrEventServer: FetchServer | undefined
let hmrRunner: ReturnType<typeof run> | undefined
process.on('SIGINT', () => { void shutdown() })
process.on('SIGTERM', () => { void shutdown() })
try {
  let hmrProxyFetch: ((request: Request) => Promise<Response>) | undefined
  hmrProxyServer = await serve({
    port: hmrProxyPort,
    hostname: '127.0.0.1',
    fetch(request) {
      if (!hmrProxyFetch) return new Response(null, { status: 503 })
      return hmrProxyFetch(request)
    },
  })
  hmrEventServer = await serve({
    port: hmrEventPort,
    hostname: '127.0.0.1',
    fetch(request) {
      let response = hmrRunner?.fetch?.(request)
      if (!response) return new Response(null, { status: 404 })
      response.headers.set('Access-Control-Allow-Origin', '*')
      return response
    },
  })
  if (!shuttingDown) {
    let eventPort = hmrEventServer.port
    hmrRunner = run('server.ts', {
      env: { /* child env, including HMR_EVENT_PORT: String(eventPort) */ },
      nodeArgs: ['--import', 'remix/node-tsx', '--import', 'remix/component-hmr/node'],
      browserHmrChannel: {
        mode: 'fetch',
        pathname: '/hmr',
        publicUrl: `http://127.0.0.1:${eventPort}/hmr`,
      },
    })
    hmrProxyFetch = createHmrFetch(
      hmrRunner,
      createFetchProxy(`http://127.0.0.1:${appPort}`, { xForwardedHeaders: true }),
      { readyTimeoutMs },
    )
  }
} catch (error) {
  console.error(`Failed to start HMR on http://127.0.0.1:${hmrProxyPort}:`, error)
  await shutdown(1)
}
async function shutdown(exitCode = 0) {
  if (shuttingDown) return
  shuttingDown = true
  try {
    await Promise.allSettled([hmrProxyServer?.stop(true), hmrEventServer?.stop(true)])
    await hmrRunner?.close()
  } finally {
    process.exit(exitCode)
  }
}
```

An occupied proxy port fails with one `EADDRINUSE` error and exits 1 before a child exists, instead of an unhandled `error` event plus a child `EPIPE`. `hmrProxyServer`/`hmrEventServer`/`hmrRunner` are optional during shutdown, and the catch's `await shutdown(1)` preserves the nonzero exit code. Do not move `run()` back to module top level; `await serve(...)` is the gate. `hmr-startup.test.ts` spawns the real `hmr.ts` against a busy ephemeral port and asserts the single-error, exit-1, no-child contract; `hmr-shutdown.test.ts` spawns it with `PORT=0`, parses the reported ephemeral proxy port, fetches `/health` through it, fetches `/hmr` on the event port and asserts SSE content type plus `Access-Control-Allow-Origin: *`, sends `SIGTERM`, and asserts exit 0 plus all three ports bindable. Both skip under `npm run test:bun`, where `remix/node-tsx` cannot register Node's loader hooks.

**Re-audit on every bump that moves `@remix-run/cli`:** diff `node_modules/.pnpm/@remix-run+cli@*/node_modules/@remix-run/cli/template/hmr.ts` against this app's `hmr.ts`. The app's copy is a deliberate fork (custom `configuredPort`, `HMR_EVENT_PORT`/`HOST`, `createHmrFetch` timeout), so template fixes never install automatically; #12543, #12472, and #12558 are the current examples (#12543 moved both template and app to fetch-mode browser HMR with an app-owned `hmrEventServer` at `/hmr`; #12558 moved the proxy to `serve()` + async `shutdown()`). #12559 fixes the node-hmr child's graceful-shutdown hang via `process.channel?.unref()` (Node refs the IPC channel on the first `'message'` listener) plus the signal-listener check before `process.exit()`, which lets `hmrRunner.close()` finish on SIGINT/SIGTERM.

### 3. Readiness timeout → 503 instead of hanging, `hmr.ts`

`runner.ready()` has no not-ready response path, and vendor `createHmrReadyFetch()` waits on it without a bound. `hmr.ts` calls `createHmrFetch()` (`hmr-ready.ts`), which builds `createHmrReadyFetch(withReadyTimeout(runner, 30_000), proxyFetch)`; `withReadyTimeout` rejects with `HmrReadyTimeoutError` after 30s (covers the app's slow first boot with DB seed) and `createHmrFetch` turns that into `503 "HMR server is starting or failed to start…"`. GET/HEAD `502/503/504` and thrown errors are retried only when the generation changed, and non-idempotent methods are never replayed (see `shouldRetrySafeUnavailableRequest`). The timeout wrapper is what preserves the app's 503 instead of hanging on a restart that never becomes ready.

### 4. Orphan guard in the child, `server.ts`

Under `REMIX_NODE_HMR`, shut down when the IPC channel closes so a killed parent can't strand the child, and emit readiness once `serve()` has bound:

```ts
if (isHmr) {
  process.on('disconnect', () => void shutdown('disconnect'))
}

// after `const server = await serve(...)`
if (isHmr) {
  import('remix/node-hmr/runtime')
    .then((nodeHmr) => nodeHmr.emitServerReady())
    .catch((error) => console.error('Failed to emit server-ready signal', error))
}
```

### Port validation idiom

`Number.parseInt(process.env.PORT, 10)` yields `NaN` for garbage input, and `NaN + 1` cascades through all three ports; `server.listen(NaN)` fails with a confusing `RangeError`. Validate before using:

```ts
function configuredPort(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback
  let port = Number.parseInt(value, 10)
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new TypeError(`Invalid ${name} port: ${value}`)
  return port
}
```

### 5. Trust the dev proxy under HMR (`trustProxy: isHmr`), `server.ts` — upstream #11897

The HMR proxy forwards `X-Forwarded-Proto`/`Host`/`Port` (`xForwardedHeaders: true` in `hmr.ts`). The app server hardcoded `trustProxy: false`, so under HMR the request URL kept the loopback origin (`http://127.0.0.1:<appPort>`) instead of the browser-facing origin — breaking cookie/redirect auth flows. Upstream #11897 moved the template to `{ trustProxy: isHmr }`, and the app now mirrors it:

```ts
const isHmr = process.env.REMIX_NODE_HMR === '1'
const server = await serve({
  port,
  hostname: host,
  trustProxy: isHmr,
  fetch: (request, client) => handleRequest(request, client.address),
})
```

`serve()` creates the listener via internal `createRequestListener`; since #12558 the HMR proxy in `hmr.ts` also uses `serve()` (with `createHmrFetch()` as its fetch wrapper) rather than `http.createServer()` + `createRequestListener` directly. `REMIX_NODE_HMR` is injected by the node-hmr runner itself. Production (`npm run start`) never sets it, so `trustProxy` stays `false` there — the app's no-trusted-reverse-proxy stance (`X-Client-Ip` from the TCP socket, `app/utils/server-handler.ts`) is preserved. Also reuse `isHmr` for the `emitServerReady`/`disconnect` guards. The full `serve()` options (TLS, `onError`, shutdown) are in `remix-controllers/request-middleware.md`.

The Bun entry (`server.bun.ts`) does not use `serve()`/`createRequestListener` or the HMR proxy, so it needs no equivalent. #11902 also changed `fetch-proxy` to strip hop-by-hop/`Connection`-listed headers and `Content-Length`, and `request-listener` to reject conflicting HTTP/2 `Host`/`:authority` with a 400 — no app change required.

## `componentHmr` setup-state rewrite order (fixed upstream in #12290)

**Behavior (since preview release `5af14d52`, #12290):** `rewriteReferences` receives the full setup-variable set as `deferredStateNames`; identifiers inside any nested function (function declaration, function expression, or arrow function) are rewritten even when the setup `let`/`const`/function declaration comes later. Code that runs immediately — top-level setup statements and initializers — still only sees already-initialized state, so the declare-before-use rule remains for that code. Do not add forward declarations for HMR; the app's pre-#12290 `lists-client.tsx` workaround was removed. To audit a suspect module, fetch its transformed asset (`/assets/<path>`) and look for bare references in code that runs during setup — every setup-state reference there must be `__s__.name`; nested-function bodies may now reference later declarations. An older pin that reports `assignment to undeclared variable <name>` has the pre-#12290 transform bug — upgrade rather than adding declarations.

## Browser HMR CSP must allow the EventSource port

**Symptom:** the page loads but browser HMR never applies updates; Firefox console shows `Content-Security-Policy: … blocked … (connect-src) at http://127.0.0.1:44101/hmr` and `Firefox can't establish a connection to the server at http://127.0.0.1:44101/hmr`. Server restarts still work, so the failure looks like “HMR does nothing”.

**Cause:** `node-hmr` coordinates browser updates with an EventSource hosted by the parent on `HMR_PORT` (default proxy port + 1, host `127.0.0.1`). The app's CSP was written for an earlier WebSocket design and only allowed `ws://localhost:44100`, which matches neither the scheme nor the port.

**Fix:** `hmr.ts` passes `HMR_EVENT_PORT` into the child env; `security-headers.ts` adds `http://127.0.0.1:<port>` and `http://localhost:<port>` to `connect-src` only when `REMIX_NODE_HMR === '1'`. Do not allow it in plain dev, and do not restore the retired websocket source. `security-headers.test.ts` covers both the default and a custom event port.

## Browser entry must reload the top frame on `server:update`

`node-hmr` publishes `{ type: 'server:update' }` once a hot server update completes or a restarted child calls `emitServerReady()`. The assets browser HMR client dispatches that event through `import.meta.hot.on('server:update', ...)`; if no module listens, an open page silently keeps stale server-rendered HTML/controller/data output. Browser module updates handled by `componentHmr()` do not cover server-only changes.

Subscribe in the browser entry (`app/assets/entry.tsx`), after the runtime exists:

```ts
import { registerServerUpdateReload } from './server-update.ts'

registerServerUpdateReload(app, import.meta.hot)
```

`app/assets/server-update.ts` waits for `app.ready()` before calling `app.frames.top.reload()`, so a restarted server finishes hydrating before the top frame fetches fresh HTML; reload failures are caught and logged instead of becoming unhandled rejections. Guards: `app/assets/server-update.test.ts` (ordering/no-op/error path) and `app/assets.test.ts` (the entry's asset graph includes the compiled helper carrying `server:update` and `frames.top.reload`).

## Idle browser HMR streams now heartbeat

Since #12471 (source `0bf53f10`) the parent's browser HMR EventSource writes an SSE `: heartbeat` comment every 30 seconds; the interval is `unref()`'d and cleared when the client closes. That keeps `createFetchProxy()` and other proxies from closing a stream that is quiet for about five minutes (the app's `hmr.ts` proxies through `createFetchProxy`, so this is the production path). Do not add an app-level keepalive or reconnect loop: silence between file changes is expected, and the heartbeat is an SSE comment, not an HMR event.

## `component-hmr/node` source maps — no local hook

The pre-`55862949` app-owned `component-hmr-server.ts` no-source-map hook is retired; `@remix-run/component-hmr` 1.0.3 at that pin precomputes source-map positions and costs ~0.3 s across all app modules, so `hmr.ts` uses `remix/component-hmr/node`. Do not reintroduce a local hook unless the vendor mapper regresses.

## Smoke-Testing the HMR Loop

- **Restart vs update markers** — a server-module content edit logs `restart <file>` (child re-emits ready); a `.browser.*` edit logs `hmr update <file>` (no restart, event goes to the browser channel). Assert on these to prove which path fired.
- **Chokidar ignores mtime-only `touch` on Linux** (`IN_ATTRIB`, no `IN_MODIFY`) — a real content change is required to trigger a restart. If your smoke test "doesn't restart", that's why.
- **Dev-only IP collapse** — `X-Client-Ip` is the socket address (`client?.address`); under the loopback proxy every dev client is `127.0.0.1`, so `connectionIp()`/`isLocalhost()`-gated logic (rate limiting, the `/callback` localhost guard) cannot distinguish client IPs in HMR mode. Dev-only, expected, no production leak: prod runs `npm run start`, not `hmr.ts`, and the proxy binds loopback only.
- **grep/ss cleanup gotcha** — when killing hmr processes from an agent shell, `pkill -f '<pattern>'` can match and kill your own shell if the literal pattern text is in your command line; use the bracket trick (`pkill -f 'hm[r].ts'`) or kill by PID from `ss -ltnp | grep -oP 'pid=\K\d+'`.

## When to Use

- Adding or changing the HMR / asset-server / dev-server config in this app
- Debugging `npm run hmr` symptoms: requests hang (ready-gate), proxy returns 500 (`ECONNREFUSED` path), `EADDRINUSE` on the app port (orphan/`HOST` leak), or "Failed running server.ts. Waiting for file changes before restarting..." stalls
- A page renders the error card with `assignment to undeclared variable <name>` on a pin older than `5af14d52` (component HMR setup-state rewrite order; fixed by #12290), or the browser console reports a CSP `connect-src` block for `http://127.0.0.1:<HMR_PORT>/hmr` (browser HMR EventSource not allowed)
- Writing dev-server smoke tests and wondering why a `touch`-only change doesn't restart the server
