# Request Middleware and the Server Boundary

**Source:** Installed guide `node_modules/remix/guides/03-request-handling.md` — Web request/response contract (§"The Web Request/Response contract"), `createRequestListener` options (§"createRequestListener"), middleware ordering and scopes (§"Middleware ordering"), typed context and `RouterContext` (§"Typed request context"), common middleware table (§"Common middleware: form-data, render, static files, compression, logging"). Cross-checked against the installed READMEs `node_modules/remix/src/node-fetch-server/README.md`, `node_modules/remix/src/compression-middleware/README.md`, and `node_modules/remix/src/logger-middleware/README.md`.

**Extracted:** 2026-09-26

**Re-validated (2026-12-10):** against preview release `v0.0.20261210-main-d0a8767a` / source `d0a8767a` (`remix` `3.4.0` / `@remix-run/fetch-router` `1.1.0` + `@remix-run/node-fetch-server` `1.1.0` as installed). The guide chapter is unchanged from the `ca504176` content anchor. #12531 cancels an abandoned downstream response body when middleware throws after `next()` or returns a replacement after an abort; #12539 detects closed/destroyed HTTP/2 streams and cancels unconsumed bodies. #12450/#12451's single-pass listener and #12447’s async no-return behavior still hold: `runMiddleware()` waits for downstream work before rejecting an aborted request, and `throwIfRequestAborted()` does not follow a Promise response. Current listener anchors: `RequestLifecycle.isAbortError` at `request-abort.ts:84`, the aborted-response skip in `sendResponseForRequest` at `request-listener.ts:227`, `reader.cancel()` at `:1215`/`:1221`/`:1226`/`:1297`, and `createClientAddress` at `:432-441`.

**App server entry (2026-12-03):** `server.ts` now starts through `serve()` from `@remix-run/node-fetch-server` (#12491), which creates the `createRequestListener` internally; the anchors below are updated to `server.ts:66-73` and the shutdown block at `:95-129`.

**Context:** Changing the Node/Bun server entry, the root middleware chain (`app/middleware/root.ts`), or anything that reads `request.body` / `request.signal` or the typed `AppContext`.

## Problem

Guide 03 describes the portable path and the middleware contract, but this app assembles its own root chain in `app/middleware/root.ts` and its own boundary behavior in `server.ts`, `server.bun.ts`, and `app/utils/server-handler.ts`. Error handling has moved to the `onError` option; since #12491 the Node entry starts through `serve()`, which creates the `createRequestListener` internally. The app derives `AppContext` from a stored chain rather than the guide's inline `RouterContext<typeof router>`. This reference records those seams and the ordering rules the app depends on.

## Solution

### `serve()` and `createRequestListener` options

- Since #12491, `server.ts:66-73` starts the app through `serve()`:

  ```ts
  const server = await serve({
    port,
    hostname: host,
    trustProxy: isHmr,
    ...(tls ? { tls } : {}),
    fetch: (request: Request, client: ClientAddress) => handleRequest(request, client.address),
    onError: handleServerError,
  })
  ```

  `serve()` creates the `createRequestListener` internally, so `trustProxy`, `onError`, and `protocol` keep their listener semantics. `tls: { key, cert }` replaces the former `https.createServer` branch; use conditional spread instead of `tls: undefined` under `exactOptionalPropertyTypes`. `await serve()` resolves after the socket is listening, so HMR `emitServerReady()` and the startup log stay after it.

- Guide §"createRequestListener". `host` and `protocol` pin the values used to build `request.url`; `trustProxy` trusts `Forwarded`/`X-Forwarded-*` (covered by `security-gotchas`); `onError(error)` logs and may return the response sent instead of the default `500`. When `host` or `protocol` is set, it takes precedence over trusted proxy headers (`node_modules/remix/src/node-fetch-server/README.md`).
- App seam: `server.ts:66-73` passes `trustProxy: isHmr` and `onError: handleServerError` to `serve()`; `onError` remains the Node boundary's 500 path. `createServerHandler` (`app/utils/server-handler.ts:92-100`) only stamps `X-Client-Ip` and calls `router.fetch` — it does **not** catch. `server.bun.ts` catches its own async rejection because it bypasses `serve()`/`createRequestListener`. `trustProxy` is `true` only for the HMR dev proxy, never in production.

  `host` and `protocol` are intentionally unset: production serves TLS through `serve()`'s `tls` option and derives external links from `PUBLIC_ORIGIN` rather than the request Host; the dev HMR child is the only `trustProxy: true` caller and binds `127.0.0.1` (`hmr.ts`). Do not enable `trustProxy` in production without a reverse proxy that overwrites `Forwarded`/`X-Forwarded-*`, or a client can spoof the protocol/host/address the app sees.

### Server lifecycle: `stop()` / `stop(true)`

- `serve()` returns `{ port, hostname, url, protocol, pendingRequests, server, stop(), stop(true), closeIdleConnections(), ref(), unref() }`.
- App shutdown (`server.ts:95-129`): `stopSessionMaintenance()`, then `await server.stop()` with a 10 s timer that calls `server.stop(true)`; a second signal calls `stop(true)` immediately.
- `stop()` already closes idle and zero-byte sockets, so the old manual `closeAllConnections()`/`closeIdleConnections()` drain is gone. Keep `assetServer.close()`/`closeAppDatabase()` after the drain, and still run cleanup if `stop()` rejects.
- `stop(true)` during a graceful `stop()` escalates and returns the same promise; it is safe as the timeout/second-signal path.
- `server.ts` and `server.bun.ts` call `setPendingRequestsSource(() => server.pendingRequests)` after start; `renderMetrics()` reads it lazily as `http_server_pending_requests`. That is the server-handle gauge; `http_requests_in_flight` remains the middleware-observed gauge.
- `hmr.ts` is intentionally not migrated: its proxy listener remains `http.createServer()` + `createRequestListener(fetchWithReadyTimeout)` because it serves the dev proxy/SSE channel, not the app. `server.bun.ts` keeps `Bun.serve()`.
- Guard: `server-startup.test.ts` spawns `server.ts` (Node) or `server.bun.ts` (Bun) with `PORT=0`, `HOST=127.0.0.1`, `NODE_ENV=test`, parses `Server listening on http://127.0.0.1:<port>`, GETs `/` for 200, sends SIGTERM, and asserts exit 0 plus `[shutdown] SIGTERM: draining connections`; each runtime case skips under the other.

### The `(request, client)` second argument and the low-level exports

- Guide §"createRequestListener". The handler receives `client: ClientAddress` with `address`, `family` (`IPv4` | `IPv6`), and `port` (installed `node-fetch-server/src/lib/fetch-handler.ts`).
- App seam: `server.ts:66-73`'s `serve()` `fetch` callback imports `type ClientAddress` and uses only `client.address`; `serve()` delegates to `createRequestListener`, so the value is still the TCP-socket address unless `trustProxy` is on. `createServerHandler` stamps it as `X-Client-Ip` before `router.fetch` (`app/utils/server-handler.ts`), which `app/utils/request-ip.ts` (`connectionIp`, `sourceIp`) and the rate limiter read. `server.bun.ts` mirrors the same contract from Bun's `runtime.requestIP(request)?.address` because it never goes through `serve()`/`createRequestListener`. If you add client-address-dependent middleware, consume `X-Client-Ip` (the boundary already set it) rather than re-deriving it from arbitrary headers.
- The same package also exports the low-level `createRequest(req, res, options)` and `sendResponse(res, response)` (node-fetch-server README, "Low-level API"). This app has no caller (grep `createRequest(`/`sendResponse(` is empty) and no reason to add one: `serve()` already covers the flow, and the app needs the URL construction and `onError` behavior that live in `server.ts`.

### `compression()`: negotiation, guards, and the before-`staticFiles()` rule

- Guide §"Middleware ordering" and §"Common middleware: form-data, render, static files, compression, logging" state the ordering rule: a response wrapper must run before the early response it should wrap, so `compression()` must precede `staticFiles()`. The middleware negotiates `br`, `gzip`, `deflate` from `Accept-Encoding` and skips already-compressed responses, responses that advertise range support (`Accept-Ranges: bytes`), non-compressible MIME types, and bodies below the threshold (default 1024 bytes, enforced only when `Content-Length` is present) — see `node_modules/remix/src/compression-middleware/README.md`.
- App seam: the root chain follows the guide — `securityHeaders()` → `csp()` → `compression()` → `staticFiles('./public', { index: false, cacheControl: … })` (`app/middleware/root.ts:63-90`). The vendor `csp()` sits between them so static responses still get the policy/nonce; `securityHeaders()` owns the non-CSP hardening headers and cache policy. Consequences: static responses are wrapped by `securityHeaders()`, `csp()`, and `compression()`; `.woff2` files are skipped by the already-compressed MIME guard, and `fonts.css` is text but at ~495 bytes it is below the default 1024-byte threshold, so the current file is **not** actually compressed. Raise the file above the threshold or pass `compression({ threshold })` before relying on compressing it. Requests that reach actions are also wrapped, because `compression()` sits before the session/database/render stack. Keep `compression()` above `staticFiles()` if you add large static text. The app uses the default compression options; `app/middleware/compression.test.ts` proves a real HTML response comes back `Content-Encoding: gzip` and gunzips to the document.

### `FastResponse` and the middleware stack (2026-12-08)

`FastResponse` (#12510) is only written directly by Node's `serve()`; `Bun.serve()` rejects the wrapper. The app uses it for PDF attachments (`app/utils/pdf-utils.ts`) and `/metrics` (`app/actions/metrics/controller.tsx`) through `app/utils/fast-response.ts` (`fastResponse()` / `isFastResponse()`; the cast bridges Bun's `Response.textStream` augmentation). Any outer middleware that rebuilds a response would materialize the wrapper:

- `requestId()` and `securityHeaders()` set their headers on `FastResponse.headers` in place and return the same response.
- `csp()` is configured with `filter: (response) => !isFastResponse(response)`; the inner `fastResponseCsp()` stamps the enforced + report-only policies in place.
- `compression()` leaves the wrapper alone: metrics sets `Cache-Control: no-transform`, and PDF is non-compressible.
- `session()` rebuilds only when it appends `Set-Cookie`. `/metrics` is bearer-token-only, so the root chain wraps `session()`, `loadAuth()`, and `skipCsrf()` in `exceptMetrics()` to avoid minting a session (and rebuilding the response) on every scrape. Auth-dependent routes keep the normal chain.
- `server.bun.ts` materializes the wrapper with `toBunCompatibleResponse()` (`app/utils/bun-response.ts`) before `Bun.serve()`.

Guards: `app/utils/{pdf-utils,bun-response}.test.ts`, `app/actions/metrics/controller.test.ts` (asserts `instanceof FastResponse`, CSP, request id, and no `Set-Cookie`), the PDF download route test in `app/actions/lists/controller.test.ts`, and `server-startup.test.ts` under both Node and Bun. Keep the `FastResponse` construction at the route helper, not at the server boundary: by then the body is already a native stream.

### Conditional middleware without losing context typing

Wrapping a context-providing middleware in a plain `Middleware` erases its context-transform type, so `context.session` / `context.auth` disappear from downstream controllers. Generic over the middleware's call signature and return `M` so the transform survives:

```ts
type MiddlewareHandler = (
  context: Parameters<Middleware>[0],
  next: Parameters<Middleware>[1],
) => ReturnType<Middleware>

function exceptPath<M extends MiddlewareHandler>(middleware: M, path: string): M {
  return ((context, next) =>
    context.url.pathname === path ? next() : middleware(context, next)) as M
}
```

`exceptMetrics()` in `app/middleware/root.ts` uses this to skip `session()`, `loadAuth()`, and `skipCsrf()` for `/metrics`. Do not type the parameter as `Middleware` — its default transform is `readonly []`, and returning it drops the `Session`/`Auth` keys from `AppContext`; `Middleware<any>` also fails the repo's `no-explicit-any` lint. Typecheck is the guard.

### `logger()` and `context.logger(...)`

- Guide §"Common middleware: form-data, render, static files, compression, logging": `logger()` logs the request and downstream response and provides `context.logger(...)`; put it first so early responses and `404`s are logged. The logger README documents the token `format` option, `colors`, a custom `log`, and `context.get(Logger)`.
- App seam: the app does not use a bare `logger()` first. `app/middleware/root.ts:41-59` defines `skipAssetsLogger()`, a `Middleware<{ key: typeof Logger; value: LoggerFunction; property: 'logger' }>` that delegates to `logger({ format: '[%date] %method %path → %status (%duration)' })` for non-asset paths, and for `/assets/` installs `context.set(Logger, console.log, { property: 'logger' })` and only logs responses with status >= 400. It is first in the chain (`app/middleware/root.ts:63`), so the log-early-responses rule holds.
- `context.logger?.(...)` is this app's standard failure logging in controllers (about twenty calls, e.g. `app/actions/lists/controller.tsx:319`, `app/actions/auth/controller.tsx:287`). Use the optional call in controllers rather than `console.error` so the configured format is reused; the property comes from the logger middleware installed by `skipAssetsLogger()`.

### Middleware scopes and ordering rules

- Guide §"Middleware ordering". Three scopes: router middleware (before route matching, every request), controller middleware (direct actions of one controller), and action middleware (one action); the full order is router, then controller, then action, then handler. Choose order by dependency and wrapping: provider before consumer, response-wrapper before the early response it wraps, work after a fast path that does not need it.
- App chain: `createNewappMiddleware(cookie, storage)` in `app/middleware/root.ts:61-136` is the single router middleware tuple, built with `createMiddleware(...)` so its type survives. Order-dependent pairs the app relies on:
  - `securityHeaders()` before `csp()`, `compression()`, and `staticFiles()` so static responses still carry the hardening headers and the CSP (`:63`–`:90`). `csp()` must come after `securityHeaders()` (it owns the nonce/policy) and before `compression()`/`staticFiles()` so those responses are stamped. `fastResponseCsp()` runs immediately inside `csp()` for the FastResponse direct-write path.
  - `session(cookie, storage)` before `asyncContext()`, `loadDatabase()`, `loadAuth()`, and `skipCsrf()` (`:105`–`:122`). `session`, `loadAuth`, and `skipCsrf` are wrapped in `exceptMetrics()` so `/metrics` stays sessionless.
  - `loadDatabase()` before `loadAuth()` (`:111` vs `:112`); `loadAuth` calls `context.get(databaseContext)` and throws `Expected database middleware before session auth scheme` if the DB was not set first (`app/middleware/auth.ts`).
  - `uploadClaimScope()`/`uploadFilesScope()` before `uploadFormData()` (`:114`/`:118` vs `:119`), and `uploadFormData()` before `methodOverride()` (`:120`), matching guide §"Common middleware: form-data, render, static files, compression, logging".
  - `methodOverride()` before `jsonBody()` and `skipCsrf()`; `skipCsrf()` must stay after `uploadFormData()` because `csrf()` reads the token from `context.get(FormData)`. The upload middleware itself performs pre-parse 401/403 checks because auth and request context now run earlier (`:105`–`:119`).
  - `asyncContext()` before any middleware that reads ambient context (`getContext()`), including `loadAuth`/`uploadFormData`.
  - `loadAssetEntry()` after CSRF and before `render({ assets: assetServer })`; `render` follows middleware that may answer without rendering (`:123` vs `:128`).
- Controller- and action-scope details are in `references/remix-controllers/route-contract-and-controllers.md`: `createController(..., { middleware })` merges only into direct leaves, and the per-action object form is `{ middleware, handler }`.
- Controller middleware does **not** flow into a controller mapped for a nested route map. `app/router.ts` maps each nested map separately, and every guarded subcontroller carries its own guard (e.g. `routes.admin.chatlog.fragments` → `adminChatlogFragments` with `[requireAuth(), requireAdmin()]`, and `routes.admin.webhookRequests.events` → `adminWebhookRequestsEvents` with `[requireAdminSseAuth()]`). Do not move a guard to a parent map and assume nested leaves inherit it.

### `RouterContext<typeof router>` vs this app's `MiddlewareContext` factory

- Guide §"Typed request context" shows `type AppContext = RouterContext<typeof router>` followed by `declare module "remix" { interface RouterTypes { context: AppContext } }`, which works when the middleware chain is an inline array on the `createRouter(...)` call. The same section splits the cases: inline arrays use `RouterContext`; a reusable or stored chain uses `createMiddleware(...)` plus `MiddlewareContext<typeof middleware>` (also `node_modules/remix/src/fetch-router/README.md` §"Typed Context Contracts").
- App seam: this app stores the chain in a factory, so `AppContext = MiddlewareContext<ReturnType<typeof createNewappMiddleware>>` (`app/types/context.ts`), and `app/router.ts` still performs the module augmentation (`declare module 'remix' { interface RouterTypes { context: AppContext } }`). Do not simplify to `RouterContext<typeof router>` without inlining the whole chain: the factory split is what keeps `app/types/context.ts` from importing `router.ts` and closing the `router.ts → controllers → context.ts → router.ts` cycle documented in `references/remix-controllers/controllers-and-context.md`. Apps with multiple routers should pass explicit context types instead of the app-wide default (guide §"Typed request context"); this app has one router factory and relies on the global augmentation.

### `request.body` / `ReadableStream` and `request.signal`

- Guide §"The Web Request/Response contract": bodies stay Web streams, actions can read `request.body`, return a `Response` backed by a `ReadableStream`, and observe cancellation through `request.signal`.
- App seams:
  - Stream body with a cap: `app/middleware/json-body.ts` reads `context.request.body?.getReader()`, accumulates chunks, and calls `reader.cancel()` when the byte cap would be exceeded (chunked or unknown-length requests); it uses `Content-Length`/`Transfer-Encoding` to choose the cheap path.
  - Cancellation: `app/utils/sse.ts:136` registers `request.signal.addEventListener('abort', ...)` to drop the subscriber and close the stream when the client disconnects; `app/actions/agent-events/controller.tsx:317` checks the stream scope's `signal.aborted` inside a stream loop; `app/middleware/frame-redirect.ts:94-107` forwards `signal: context.request.signal` into the internal `context.router.fetch`.
  - **A cancelled response body is a second cleanup path, not only an abort.** Since remix #12190 `remix/fetch-router` cancels the body of a response that nothing will read after an abort; #12446 replaced the old racing (`raceRequestAbort()`/`AbortRace`) with cooperative boundary checks: `throwIfRequestAborted()` (`fetch-router/src/lib/request-abort.ts:12-19`) cancels a concrete unread/late `Response` and throws the abort reason, while `getRejectionReason()` (`:29-31`) prefers the abort reason over the work's own error. #12447 removed the old Promise-body follower (`cancelUnreadResponse()`): direct `return next()`, async no-return, and synchronous-return middleware now take the `signal.aborted ? settleAndCheckAbort(nextPromise) : nextPromise` path in `runMiddleware()` (`middleware.ts:133-268`; helper `settleAndCheckAbort` at `:142-152`), so the router waits for downstream work before rejecting. `runMiddleware()` checks before each layer and when work settles (`:158`, `:164`, `:188`, `:208`, `:239`, `:245`, `:260`); `finalizeDirectResult()` does the same for the direct handler (`router.ts:414-434`). Since #12531, `cancelAbandonedResponse()` (`middleware.ts:113-131`) cancels a downstream response body when a middleware throws after `next()` or returns a replacement after an abort. `createRequestListener` cancels the response reader when the HTTP response closes (`RequestLifecycle.responseReader` is assigned in `node-fetch-server/src/lib/request-listener.ts:1212` and cancelled in `node-fetch-server/src/lib/request-abort.ts:95-96`). A server `ReadableStream` needs an underlying `cancel()` hook for this: `createAbortScope()` (`app/utils/agent-sse.ts:80`) links the request signal to a stream-local controller whose `abort()`/`cleanup()` are idempotent, and `createRunSignal()` (`:121`) adds the whole-run timeout and the same `abort()`. The app wires it into every SSE source: `app/utils/sse.ts:146` (heartbeat + subscriber), `app/utils/agent-sse.ts:160` (`sseRunResponse()`, which all six chat streams in `app/utils/agent-chat.ts` and `app/utils/agent-chat-durable.ts` open through, so the hook cannot be forgotten — abort the agent run, clear the timeout/listener; a cancelled durable stream must not record an ownership row), and `app/actions/agent-events/controller.tsx:449,540` (abort the workflow/bus scope). `cancel()` must tolerate a racing abort: closing an already-cancelled controller throws (use `safeClose`) and a second `clearInterval`/`removeEventListener` must be harmless. Guards: `app/utils/sse.test.ts`, `app/utils/agent-sse.test.ts`, `app/utils/agent-chat-cancel.test.ts`, `app/actions/agent-events/controller.test.ts`.
  - Use `context.request.signal` (the original request), not a fresh `AbortController`, for disconnect-driven cleanup. An abort during a handler surfaces as a `router.fetch` rejection whose reason is the signal reason (since #12446, once the handler settles — the router no longer races it, so pass the signal into the work that should stop). `server.bun.ts`'s `fetch` catch suppresses logging for exactly `request.signal.aborted && error === request.signal.reason`. The Node listener needs no equivalent: its two-argument branch returns before `onError` when `lifecycle.isAbortError(error)` (installed `request-listener.ts:176`), and `sendResponseForRequest` skips a response whose request aborted (`:227`). So an abort during the handler does not reach `onError` in either entry; the Bun suppression only covers a runtime that bypasses `createRequestListener`.
  - **Request deadline:** `app/middleware/request-timeout.ts` (root chain, after `globalRateLimit` and before `session`) is opt-in via `REQUEST_TIMEOUT_MS`. It replaces `context.request` with `AbortSignal.any([request.signal, timeout])`, races `next()` against the deadline (504 + cancels a late body), and skips SSE (`Accept: text/event-stream` or `X-Sse-Request: 1`). Keep deadlines in middleware — since #12446 the router no longer races layers against the signal, so downstream work must observe it to stop. The Hermes sends (`app/actions/admin/webhook-requests/controller.tsx`, `app/actions/app-webhook/controller.tsx`) combine their 3 s timeout with `context.request.signal` and record `aborted` rather than `error` when the caller disconnects.
  - **Raw SQL reads get the request signal through an `AsyncLocalStorage` scope.** `queryAbortScope()` in the root chain runs immediately after `requestTimeout()`, so it stores the combined client/deadline signal (`context.request.signal`) rather than only the original request signal. `queryRows()`/`queryRow()` read that signal and call `throwIfAborted()` before `db.exec()` and again after the query settles. The helper must not race the query promise: `@remix-run/data-table-postgres` exposes no query-cancellation hook, and rejecting a wrapped query inside `db.transaction()` could let rollback run on the same client while the query is still executing. The checkpoints keep transaction commands ordered; the already-started query remains bounded by the pool's `statement_timeout: 30000`. Direct `db.exec()` calls are not automatic — use `queryRows`/`queryRow` for abort-aware reads, or pass `{ signal }` explicitly outside a request. Guards: `app/data/rows.test.ts` proves the first read starts, the abort rejects once it settles, and a second read never starts; `app/middleware/query-abort.test.ts` proves the scope reaches a router handler; `app/middleware/request-timeout.test.ts` pins the router-level "cleanup completes before rejection" ordering.

## When to Use

- Editing `server.ts`, `server.bun.ts`, or `app/utils/server-handler.ts`: host/protocol, the `(request, client)` client address, or where the 500 response is produced.
- Changing the root middleware order in `app/middleware/root.ts`, especially `compression()` vs `staticFiles()`, or adding a provider/consumer pair.
- Reading `context.logger` in a controller, or wiring and altering the logger.
- Deriving or augmenting `AppContext` and deciding between `RouterContext` and `MiddlewareContext`.
- Handling a streaming response or client disconnects through `request.body` / `request.signal`, or returning a server `ReadableStream` (SSE): add a `cancel()` hook that aborts the producer and clears timers/listeners, and prove it by cancelling the response body in a test (aborting the request alone does not exercise `cancel()`).
- Adding or changing raw database reads: use `queryRows()`/`queryRow()` so the request's abort signal refuses new reads and rejects after the in-flight query settles. Do not add a `Promise.race(query, abort)` wrapper around a driver that cannot cancel the query, and keep `queryAbortScope()` after `requestTimeout()`.

## Reference

- `app/middleware/root.ts` — root chain; `app/types/context.ts` — `AppContext`; `app/router.ts` — module augmentation.
- `app/middleware/query-abort.ts`, `app/utils/request-signal.ts`, `app/data/rows.ts` — request-scoped abort signal and raw-read checkpoints.
- `server.ts`, `server.bun.ts`, `app/utils/server-handler.ts`, `app/utils/request-ip.ts` — runtime boundary and client IP.
- Installed vendor docs: `node_modules/remix/src/node-fetch-server/README.md`, `node_modules/remix/src/compression-middleware/README.md`, `node_modules/remix/src/logger-middleware/README.md`; source types `node_modules/.pnpm/@remix-run+node-fetch-server@*/node_modules/@remix-run/node-fetch-server/src/lib/fetch-handler.ts`.
