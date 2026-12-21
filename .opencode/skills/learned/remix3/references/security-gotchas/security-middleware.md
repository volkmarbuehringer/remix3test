# Security Middleware: CSRF, IP Trust, APIs, and Webhooks

**Consolidated:** 2026-12-17 from `security-middleware.md`, `two-tier-ip-trust-model.md`, `webhook-ingestion.md`.

**Source:** `remix-security-middleware`

**Chapter 12 re-audit (2026-12-19, preview `v0.0.20261218-main-b6da231c` / source `b6da231c`):** #12597 authored the Auth, Sessions, and Security guide; re-checked the app's CSRF origin resolver, `allowMissingOrigin: true`, `skipCsrf()` exemptions, missing COP/CORS, and token-API lane — no drift and no source change at pin time. A same-day follow-up installs early `cop()` and leaves CORS absent.

**Revalidated:** 2026-11-15 against preview release `v0.20261114.200722-main-3fac48ab` / source `3fac48ab` (chapter 10 re-audit). Token sources, origin-resolver semantics, and the `allowMissingOrigin` default below were re-read from the installed `@remix-run/csrf-middleware` source. Updated 2026-11-28 with the SSR-rendered-token caveat (the `webhook-composer` grid edit form previously emitted an empty `_csrf` because its meta fallback ran during SSR).

Covers `remix/middleware/csrf`, `remix/middleware/cors`, `remix/middleware/cop`, and the Bearer-token JSON API lane that bypasses session/CSRF.

## CSRF Protection

Session-backed synchronizer token validation. For the basic setup (`csrf()` middleware, default token sources `X-Csrf-Token` header > `_csrf` form field — **query parameters are not read**, session-middleware requirement), see `node_modules/remix/src/csrf-middleware/README.md`.

### Token Sources: No Query-Param Fallback

Upstream #11907 **removed** the `_csrf` query-param fallback (re-checked 2026-11-04 against the pinned `@remix-run/csrf-middleware`: token sources are headers then the parsed form field). By default `csrf()` checks the `X-Csrf-Token` / `X-Xsrf-Token` / `Csrf-Token` header, then the parsed `_csrf` form field (which requires `formData()` middleware). A request whose token is only in the URL is rejected with 403.

This repo never relied on it — `grep -rn "_csrf=" app/` is empty; every submission here is a hidden `_csrf` input (`<CsrfTokenInput />`, `app/ui/restful-form.tsx`), an `X-Csrf-Token` header, or a path skipped in `app/middleware/skip-csrf.ts`. A client that can only put the token in a URL must opt in explicitly, and the resolver **replaces** the default header+form lookup rather than adding a fallback to it:

```ts
csrf({
  value(context) {
    return context.url.searchParams.get('_csrf')
  },
})
```

### Common Pitfall: Every POST Form Needs a CSRF Token Input

When `csrf()` is installed globally, every unsafe request (safe methods default to GET/HEAD/OPTIONS) is validated. A `<form method="POST">` without a hidden `_csrf` field will get a **403 Forbidden** whose body is `Forbidden: missing CSRF token`.

Add `<CsrfTokenInput />` inside every `<form method="POST">`:

```tsx
import { CsrfTokenInput } from './csrf-token-input.tsx'

;<form method="POST" action={routes.someRoute.index.href()}>
  <CsrfTokenInput />
  <button type="submit">Submit</button>
</form>
```

`CsrfTokenInput` renders `<input type="hidden" name="_csrf" value="<token>" />` during SSR by reading the CSRF token from async request context.

### Skipping CSRF for External Endpoints (Webhooks) and SSE

When `csrf()` is installed globally, external callers (webhooks, API integrations) cannot provide a CSRF token, and SSE/agent streams call `fetch()` which cannot embed a form token. The repo wraps `csrf()` in a path-checking conditional — see `app/middleware/skip-csrf.ts`:

- `isExternalPath()` — webhook/API/callback paths bypass CSRF entirely (server-to-server, no browser header possible).
- `isAgentPath()` — GET (EventSource is read-only) and non-GET requests carrying `X-Sse-Request: 1` pass through unvalidated; a cross-site `<form>` cannot set that header. Any other non-GET now **falls through to the regular `csrf()` synchronizer-token check** instead of a blanket 403, so a server-rendered form can submit with a hidden `_csrf` input while a cross-site form still fails the token/origin check. See `remix-forms` → `references/remix-forms/forms-and-sessions.md`.
- Uploads: `skipCsrf()` must stay after `uploadFormData()` because `csrf()` reads `_csrf` from the parsed form. `uploadFormData()` therefore performs its own pre-parse auth (401) and `isAllowedCsrfOrigin()` origin/`Sec-Fetch-Site` check (403) on the uploads action before the body is read; see `app/middleware/uploads.ts`.

The client sends the header on the streaming POST:

```typescript
fetch('/chat', {
  method: 'POST',
  headers: { 'X-Sse-Request': '1' },
  body: formData,
})
```

### Gotcha: New `createAction`/`router.post()` Routes Also Need CSRF Bypass

When you add a new POST route via `createAction` + `router.post()` (not a form), it still goes through CSRF middleware and returns a 403 whose body is `Forbidden: missing CSRF token` (or `Forbidden: invalid CSRF token` / `Forbidden: invalid CSRF origin`), which can look like an auth/IP rejection.

**Scenario:** You add:

```ts
// routes.ts
export const callbackRoute = post('/callback')

// router.ts
router.post(callbackRoute, callbackReceive)
```

And `callbackReceive` returns 403 even when the controller logic looks correct. The root cause is CSRF middleware running before your handler.

**Fix:** Add the new path to the skip list in `app/middleware/skip-csrf.ts` (`isExternalPath()` for server-to-server/API/callback, or `isAgentPath()` for SSE).

**Debug tip:** When a new POST route returns 403 and the handler's logic seems correct, check `skip-csrf.ts` first. If the route isn't a browser form (server-to-server, API, callback, SSE), it needs to be added to the skip list.

In your middleware chain, replace the standalone `csrf()` with the wrapper:

```tsx
// app/middleware/root.ts
createMiddleware(
  ...
  session(cookie, storage),
  skipCsrf(),  // ← replaces csrf({...})
  ...
)
```

**Browser-created clientEntry forms** (no server context): Inject the token from a `<meta>` tag on submission:

```tsx
<form action="/logout" method="post" id="logout-form">
  <button
    type="submit"
    mix={on('click', () => {
      let form = document.getElementById('logout-form') as HTMLFormElement
      if (form && !form.querySelector('input[name="_csrf"]')) {
        let token = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content')
        if (token) {
          let input = document.createElement('input')
          input.type = 'hidden'
          input.name = '_csrf'
          input.value = token
          form.appendChild(input)
        }
      }
    })}
  >
    Logout
  </button>
</form>
```

### SSR caveat: a DOM/meta fallback emits an empty token

A `clientEntry` still renders on the server. If it takes an optional
`csrfToken?: string` and falls back to
`document.querySelector('meta[name="csrf-token"]')`, that fallback returns `''`
during SSR (`document` is undefined), so the server emits
`<input type="hidden" name="_csrf" value="">`. The browser patches the value only
after hydration; a native submit before that (or with JS unavailable) gets a 403.
Pass the token from the server and make the prop required:

```tsx
// page/controller (server-rendered):
<WebhookComposer csrfToken={tryGetCsrfToken() ?? ''} … />
```

Do not keep a meta fallback “for safety”: it hides a missing prop and makes the
SSR markup wrong. Regression: `app/actions/admin/webhook-requests/document.test.ts`
asserts the grid edit composer's `_csrf` equals the session token, and
`app/actions/admin/webhook-requests/public/webhook-composer.test.browser.tsx`
asserts the prop value renders. The same trap applies to any security-sensitive
SSR field (API keys, nonces), not just CSRF.

### Origin resolver semantics (app: `app/middleware/skip-csrf.ts`)

`csrf({ origin })` accepts a string, regex, array, or function. The app passes a **function** (`isAllowedCsrfOrigin`), so at this pin:

- The resolver only runs when the request carries `Origin`, or a parseable `Referer` (the vendor derives the origin from either). Its result must be exactly `true`.
- With **no** `Origin`/`Referer`, the vendor returns `allowMissingOrigin` (default `true`) and never calls the resolver. A missing-origin unsafe request still needs a valid synchronizer token; the token is the primary defense.
- The app keeps the default, so a token-bearing non-browser POST with no provenance header passes. If a deployment wants to require provenance headers, set `allowMissingOrigin: false` — but then every non-browser form client must send `Origin`.
- `context.url.origin` is the routing origin, not the browser origin: behind a Cloudflare quick tunnel the browser `Origin` is the tunnel hostname while the app sees localhost. The app's resolver therefore trusts `PUBLIC_ORIGIN` (or the origin file) and accepts `*.trycloudflare.com` only when `Sec-Fetch-Site` is `same-origin`/`none` (a header a page cannot forge). Keep the token check after this origin layer.

### COP is installed early (2026-12-19)

`app/middleware/root.ts` runs `crossOriginProtectionMiddleware()` (`app/middleware/cross-origin.ts`) before `queryAbortScope()`/`frameRedirects()`/`session()` and body parsing. It delegates to vendor `cop()` so unsafe browser requests with `Sec-Fetch-Site: cross-site`/`same-site` or a mismatched `Origin` get an early **403**, while absent provenance headers still pass to the later `skipCsrf()`/`csrf()` token+origin layer.

- `COP_BYPASS_PATTERNS` mirrors `isExternalPath()` in `skip-csrf.ts`: `/webhook`, `/app-webhook`, `/callback`, `/csp-reports`, and `/api/`. Keep both lists aligned when adding a non-browser unsafe endpoint.
- When `Sec-Fetch-Site` is missing, the wrapper honors the dynamic `PUBLIC_ORIGIN`/origin-file value in addition to vendor `cop()`'s Host comparison, preserving Cloudflare-tunnel requests that carry the public `Origin` while the internal request URL still has the local Host.
- `allowMissingOrigin: true` inside `skipCsrf()` is unchanged: a token-bearing non-browser submit with no `Origin` still passes `csrf()`. `cop()` also allows requests with neither provenance header by design.
- Regression: `app/middleware/cross-origin.test.ts` (rejection, safe methods, no-provenance pass-through, all bypass patterns, dynamic public origin, pre-session rejection) and the defense-in-depth CSRF assertion in `app/middleware/auth.test.ts`.

### CORS is not installed (deliberate)

`cors()` is absent because no browser endpoint is meant to be called cross-origin: the JSON API under `/api/` is for server-to-server Bearer-token callers, and the agent/SSE transports are same-origin. The browser contract is enforced by CSP `connect-src 'self'`, `form-action 'self'`, and `frame-ancestors 'none'` (`app/middleware/security-headers.ts`). If a cross-origin browser caller is ever added, install `cors()` on that endpoint only with an exact origin, explicit credentials/headers, and preflight handling — CORS headers do not authenticate or authorize the caller.

## Token-Authenticated JSON API Alongside Session Routes

**Source:** `remix3-token-json-api-alongside-session`

**Extracted:** 2026-06-29
**Context:** When you need to expose existing CRUD functionality (or a subset of it) via a Bearer-token JSON API, while keeping the existing session-authenticated HTML/JSON routes intact.

### Problem

In a Remix 3 app with session-authenticated routes (cookie + CSRF), you need to serve the same data via a JSON API authenticated by a shared webhook token (`Authorization: Bearer <token>`). You cannot reuse the existing endpoints because:

- Session routes require CSRF tokens and login cookies
- You want the API consumer to use a simple Bearer token
- You want to avoid duplicating CRUD logic

### Solution

Use a three-part pattern:

#### 1. Extract shared CRUD logic into a lib module

Move `db.findOne`, `db.create`, `db.updateMany`, `db.delete`, etc. from the controller into pure functions in a data module (e.g. `app/data/<entity>.ts` — the repo convention; do not add an `app/lib/` dumping ground). Keep HTTP concerns (body parsing, status codes, response format) in the controller.

#### 2. Create a token-authenticated API controller

Create a separate controller that calls `authenticateWebhook()` inline (no middleware registry needed) and delegates to the lib:

```ts
// app/actions/api/<entity>/controller.tsx
import { createController } from 'remix/router'
import { authenticateWebhook } from '<path-to-auth-webhook>'
import { routes } from '../../../routes.ts'
import type { AppContext } from '../../../types/context.ts'
import { getWidgetById, createWidget } from '<path-to-lib>'

export default createController<typeof routes.apiWidgets, AppContext>(routes.apiWidgets, {
  middleware: [], // no session auth

  actions: {
    async index(context) {
      let auth = authenticateWebhook(context.request)
      if (auth instanceof Response) return auth
      // ... use lib functions
    },
    async create(context) {
      let auth = authenticateWebhook(context.request)
      if (auth instanceof Response) return auth
      // ... parse body, validate, call lib, return JSON
    },
    // show, update, destroy follow the same pattern
  },
})
```

The repo's live example is `app/actions/api/lists/controller.tsx` — token auth via `app/middleware/api-token-auth.ts` (`apiTokenAuth`) + `app/middleware/api-require-auth.ts` (`requireApiAuth`), with the shared CRUD in `app/data/lists.ts`.

#### 3. Wire the new routes + CSRF exemption

```ts
// app/routes.ts
export const routes = route({
  // ... existing routes
  apiWidgets: route('api/widgets', {
    index: get('/'),
    show: get('/:id'),
    create: post('/'),
    update: put('/:id'),
    destroy: del('/:id'),
  }),
})
```

```ts
// app/router.ts
router.map(routes.apiWidgets, apiWidgetsController)
```

CSRF: the repo's `app/middleware/skip-csrf.ts` already exempts `/api/` paths in `isExternalPath()` — add the new route under `/api/` and it stays CSRF-free.

#### 4. Refactor the existing controller to use the same lib

Replace inline `db` calls with lib imports. Validation and HTTP concerns stay in the controller — only DB operations move to the lib.

## References

- `node_modules/remix/src/csrf-middleware/README.md` — CSRF token sources, origin validation, caveats
- `node_modules/remix/src/cors-middleware/README.md` — CORS options and configuration
- `node_modules/remix/src/cop-middleware/README.md` — tokenless cross-origin protection
- `node_modules/remix/src/session-middleware/README.md` — required by csrf()
- `app/middleware/skip-csrf.ts` — the repo's `skipCsrf()` wrapper (external + SSE bypass, header guard)
- `app/middleware/cross-origin.ts` — early vendor `cop()` layer, external bypass patterns, and dynamic public-origin fallback
- `app/actions/api-lists/controller.tsx` + `app/utils/api-token.ts` — the Bearer-token JSON API lane and its token helper

---

## Remix 3 Two-Tier IP Trust Model

**Source:** `remix3-two-tier-ip-trust-model`

**Extracted:** 2026-06-26
**Revalidated:** 2026-12-10 against preview release `v0.0.20261210-main-d0a8767a` / source `d0a8767a` (`@remix-run/node-fetch-server` `src/lib/request-listener.ts:432-441` — `createClientAddress(req, options?)` derives `client.address` from `getForwardedClientAddress(req.headers)` only when `trustProxy` is true; #12368 added the literal-backslash request-target rejection before this function, and #12450/#12451 kept the same address derivation while rewriting the listener).
**Context:** Remix 3 apps where client IP is used for both security-critical checks (localhost guards, rate limiting) and audit logging.

### Problem

Using a single `sourceIp()` function with a fallback chain (`X-Forwarded-For` → `X-Real-Ip` → `X-Client-Ip`) for both security and logging is dangerous. `X-Forwarded-For` and `X-Real-Ip` are **spoofable** by the client. A security check like "is this request from localhost?" is bypassed when an attacker sends `X-Forwarded-For: 127.0.0.1`.

### Solution

Use **two tiers** of IP resolution. The working implementation is `app/utils/request-ip.ts`:

- `connectionIp(request)` — Tier 1 (trusted): reads `X-Client-Ip`, the header stamped by `app/utils/server-handler.ts` (`createServerHandler`, around `:98`) from the TCP-socket address that `server.ts` passes in (`serve()`'s `fetch(request, client)` callback, which delegates to `createRequestListener`, `server.ts:66-73`).
- `isLocalhost(ip)` — matches `127.0.0.1`, `::1`, `::ffff:127.0.0.1`.
- `sourceIp(request)` — Tier 2 (untrusted): fallback chain `X-Client-Ip` → `Cf-Connecting-Ip` → `X-Forwarded-For` → `X-Real-Ip`, for audit logging only.

#### Tier 1: Trusted (security-critical)

Use `connectionIp()` for security decisions:

- Localhost guard on `/callback` endpoints
- IP-based rate limiting on login
- Admin IP allowlists

#### Tier 2: Untrusted (informational)

Use `sourceIp()` for non-security purposes:

- Storing `source_ip` in database audit columns
- Logging client addresses
- Analytics and metrics

#### Why Not `X-Forwarded-For`?

| Source                                            | Spoofable              | Use Case           |
| ------------------------------------------------- | ---------------------- | ------------------ |
| `client.address` (TCP socket, `trustProxy: false`) | No                     | Security decisions |
| `X-Client-Ip` (`trustProxy: false`, always `set`)  | No                     | Security decisions |
| `client.address` (`trustProxy: true`)              | Yes — from forwarded headers | Never for auth |
| `X-Forwarded-For` / `X-Real-Ip`                   | Yes                    | Audit logging only |

### CRITICAL: `trustProxy` Determines Whether `X-Client-Ip` Is Spoofable

The claim that `X-Client-Ip` "cannot be spoofed" is **only true when
`trustProxy: false`**. When `serve()`/`createRequestListener` is passed
`{ trustProxy: true }`, the framework derives `client.address` from the
client-controlled `X-Forwarded-For` header (falling back to the socket IP
only when absent). That spoofed value is then stamped into `X-Client-Ip`,
which silently re-enables every attack the two-tier model was meant to stop:

```ts
// VULNERABLE — client.address is taken from spoofable X-Forwarded-For
const server = await serve({ fetch: handler, trustProxy: true })
```

#### Correct server.ts / server handler

See `server.ts:75-82` + `app/utils/server-handler.ts:118-126` — `serve()`'s
`fetch` callback receives the TCP-socket address as `client.address` and hands
it to `createServerHandler`, which stamps `X-Client-Ip` from that value
(`request.headers.set('X-Client-Ip', clientIp)`, always `set()` so a
client-supplied value is overwritten). `server.ts` passes
`{ trustProxy: isHmr }` (true only under `REMIX_NODE_HMR=1`, i.e. dev/HMR), so
production stays socket-only.

`trustProxy: true` is only safe when a **trusted reverse proxy strips and
rewrites** `X-Forwarded-For` (e.g. nginx `proxy_set_header`, cloudflare).
With no such proxy, keep it `false` (default) and always `set()` the header
so a client can't smuggle its own `X-Client-Ip`.

#### Rate limiters must use the socket tier

Key IP-based rate limits on `connectionIp()` (socket tier), not `sourceIp()`
(header tier). Admin-only agent endpoints (`requireAdmin()`) should skip IP
entirely and key on `auth.identity.id` with `perUser: true`.

#### Detection
- Login or agent endpoints rate-limited from rotating IPs despite one client
- `/callback` localhost guard passes for a remote attacker sending
  `X-Forwarded-For: 127.0.0.1`

### When to Use

- Adding a localhost-restricted endpoint (callback, admin)
- Implementing IP-based rate limiting on authentication routes
- Storing client IP for audit logs alongside a security IP check
- Any Remix 3 app where client IP is trusted for authorization decisions

---

## Webhook Ingestion: Signed Deliveries and Idempotency

**Source:** WP3, 2026-12-12 architecture re-review (commits `90177ac`, `2ef0e02`)
**Applies to:** `app/actions/webhook/controller.tsx`, `app/actions/app-webhook/controller.tsx`, `app/middleware/json-body.ts`

### Problem

Bearer-token auth alone means a leaked token can replay captured requests
forever, and a sender retry stores a duplicate row, re-broadcasts the SSE
invalidate, and re-forwards `/app-webhook` payloads to Hermes. The fix must be
rollout-safe (existing senders keep working) and must verify the exact received
bytes, not a re-serialization.

### Pattern

1. **Opt-in, fail-closed gate.** `WEBHOOK_SIGNING_SECRET` unset → legacy
   bearer-only path (no behavior change, so enabling cannot break a sender that
   has not adopted signing yet). Set → every request must be signed.
2. **Signature contract.** `X-Webhook-Timestamp` (ms, `String(Date.now())`),
   `X-Webhook-Signature: sha256=<hex>`, `X-Webhook-Delivery-Id`. HMAC-SHA256
   over `` `${timestamp}.${rawBody}` ``; compare with `timingSafeEqual` after a
   length check. Reject timestamps outside ±5 min.
3. **Raw body capture.** `request.json()` consumes the stream, so the root
   `jsonBody()` middleware must keep the text: read `request.text()` then
   `JSON.parse`, and expose it via a `RawBody` context key/property
   (`app/middleware/json-body.ts`). Never re-serialize parsed JSON for the
   signature — key order/whitespace differ.
4. **Delivery-id idempotency.** Migration:
   `delivery_id TEXT` + `CREATE UNIQUE INDEX ... (delivery_id) WHERE delivery_id IS NOT NULL`.
   Insert writer:
   `INSERT ... ON CONFLICT (delivery_id) WHERE delivery_id IS NOT NULL DO NOTHING RETURNING id`;
   when no row returns, `SELECT id ... WHERE delivery_id = $1` → `{ id, duplicate }`.
   `insertAppWebhookRequest` delegates to the single writer (ADR-006).
   Replays skip the SSE broadcast and Hermes forward; `/app-webhook` returns the
   stored original payload.
5. **Failure handling.** Generic `401 {"error":"Unauthorized"}` (no probing
   oracle); log a `webhook_signature_failed` security event with
   `{ reason, path, deliveryId }`; `webhookSignature()` runs before
   `apiTokenAuth()`.

### Gotchas

- **Tests must sign independently** (`createHmac` in the test helper) so a bug
  in the app signer cannot sign and verify itself. See
  `app/utils/webhook-signature.test.ts` and `signedWebhookHeaders` in
  `test/utils.ts`.
- **An intentional unique violation aborts a Postgres transaction** — put the
  conflicting insert last or wrap it in a savepoint; a following statement in
  the same `db.transaction` fails with "current transaction is aborted".
- **`exactOptionalPropertyTypes`**: a delegated `deliveryId?: string` rejects
  an explicit `undefined`; type it `deliveryId?: string | undefined`.
- **Lint requires canonical header names** in `Headers.get(...)`
  (`X-Webhook-Timestamp`, not lowercase).
- **Retention frees delivery ids**: the idempotency window equals
  `WEBHOOK_REQUESTS_RETENTION_MS`; a replay after the sweep inserts a new row.
- **Storing the signature header is safe** (HMAC-derived, one-way);
  `SENSITIVE_HEADERS` strips credentials only. Decide deliberately before
  adding new credential-bearing headers to the stored set.
- **The gate is opt-in**: production hardening requires setting the secret
  (documented in `.env.example`); verify it is set wherever signed ingest is
  claimed.

### Verification

- `app/utils/webhook-signature.test.ts` (constant-time compare, window,
  delivery-id limits) — 14/14.
- `app/actions/{webhook,app-webhook}/controller.test.ts` — unsigned 401, signed
  200 + stored id, tampered/stale/missing-header 401, replay → same id +
  `duplicate:true` + no second row/Hermes call, security event logged.
- `app/db-migrations.test.ts` — delivery-id uniqueness (NULL duplicates
  allowed) and EXPLAIN-proven sort indexes.
- Full suite at the time: server 2537 / browser 1326 / e2e 328, all green.
