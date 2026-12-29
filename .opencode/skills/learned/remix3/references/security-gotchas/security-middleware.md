# Security Middleware: CSRF, IP Trust, APIs, and Webhooks

**Consolidated:** 2026-12-17 from `security-middleware.md`, `two-tier-ip-trust-model.md`, `webhook-ingestion.md`; 2026-12-23 absorbed `security-checks.md` (title is the historical original; the file also owns CSP, redirect, path, and IDOR checks); 2026-12-27 absorbed `.claude/skills/remix3-credential-token-log-redaction`.

**Source:** `remix-security-middleware`

**Chapter 12 re-audit (2026-12-19, preview `v0.0.20261218-main-b6da231c` / source `b6da231c`):** #12597 authored the Auth, Sessions, and Security guide; re-checked the app's CSRF origin resolver, `allowMissingOrigin: true`, `skipCsrf()` exemptions, missing COP/CORS, and token-API lane — no drift and no source change at pin time. A same-day follow-up installs early `cop()` and leaves CORS absent.

**Chapter 12 re-audit (2026-12-26, preview `v0.0.20261221-main-9ab112e2` / source `9ab112e2`):** chapter byte-identical across the six retained installs (md5 `e9387d4d402bc6e6321849c26e7343c0`); re-walked auth/session/CSRF/COP/CORS/CSP seams plus post-12-19 flash/session/undo drift. Fixed token-path and CSP-report URL log leaks (`app/utils/log-redaction.ts`), null-expiry reset/verify tokens failing open, `upgradePasswordHash()` clobbering a concurrent password change, delete-account retaining `auth` in the rotated session, and unscoped SSE broadcasts reaching keyed subscribers (`app/utils/sse.ts`). Deliberate deviations unchanged: `SameSite=Strict`, no OAuth/OIDC, no `cors()`, `allowMissingOrigin: true`, and API bearer auth outside `auth({ schemes })`.
**Chapter 13 follow-up (2026-12-27, `9ab112e2`):** corrected the upload-middleware notes after the §13 re-audit — the pre-parse upload origin guard now mirrors `csrf()`'s absent-`Origin` `Referer` fallback, and `uploadFormData()` discards scope-stored uploads after a post-parse short-circuit (CSRF 403, method-override 405) as well as on parser throws.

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
- Uploads: `skipCsrf()` must stay after `uploadFormData()` because `csrf()` reads `_csrf` from the parsed form. `uploadFormData()` therefore performs its own pre-parse auth (401) and origin check (403) on form requests to the uploads action before the body is read; `isAllowedUploadOrigin()` checks `Sec-Fetch-Site`, then `Origin`, then falls back to `Referer` when `Origin` is absent (matching `csrf()`). Only a **multipart** POST to an upload action selects the upload parser and the ~1 GiB `MAX_UPLOAD_REQUEST_BYTES` budget; a urlencoded POST to the same pathname is an ordinary 2 MiB form that still gets the pre-parse auth/origin guard (2026-12-28 fix). Treat any `multipart/*` media type as multipart (parse `ContentType.from(...).mediaType`, matching the vendor parser) — a literal `multipart/form-data` check lets `multipart/mixed` reach the storage handler while skipping the guards and budget (2026-12-29 fix). Because a body-token CSRF rejection or a `methodOverride()` 405 can still happen after parsing, `uploadFormData()` also runs the matching request-scope discard helper both after `parse()` returns and on any throw; see `app/middleware/uploads.ts`.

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

---

## Security Checks: CSP, Redirects, Filesystem Paths, and IDOR Ownership

**Source:** consolidated from `remix3-csp-inline-scripts`, `remix3-return-to-open-redirect`, `nodejs-path-traversal-guard`; the CSP section absorbed the nonce/policy deltas that used to live inline in `remix3 § Server > Request-Handling Security`.

**Extracted:** 2026-07-09 … 2026-09-17
**Revalidated:** 2026-11-11 against preview release `v0.20261113.33720-main-5af14d52` / source `5af14d52` — CSP now comes from the vendor `csp()` middleware, not a local implementation.
**Chapter 12 re-audit (2026-12-19):** preview `v0.0.20261218-main-b6da231c` / source `b6da231c` authored the browser-trust section; re-validated CSP nonce middleware, `allowFiles` boundary, and the same-day `/assets/` `loadModule` allowlist (`app/assets/module-policy.ts`). Second same-day pass fixed `requireAuth()` so `returnTo` is emitted only for GET (`pathname + search`); the stricter named-frame discriminator (`X-Remix-Frame: true` + `X-Remix-Target`) is unchanged.
**Re-validated (uploads, 2026-12-29):** against preview release `v0.0.20261221-main-9ab112e2` / source `9ab112e2` — the upload parser's storage handler must be selected only for a **multipart** `POST`, and the pre-parse auth/origin guard plus the upload body budget must be gated on the same multipart predicate so a urlencoded POST to an upload path cannot buffer up to the upload cap before auth; the predicate must cover every `multipart/*` media type the vendor `formData()` middleware accepts (`ContentType.from(...).mediaType`), not just `multipart/form-data`, or `multipart/mixed` reaches storage with no guards; see the request-scoped claim section below. Previously re-validated 2026-12-28 (`urlencoded`/multipart split) and 2026-12-15 at `8c0f8106`.
**Context:** Four request-boundary checks that are easy to get subtly wrong. For CSRF/authz see § CSRF Protection above; IDOR ownership is §"Ownership-Claim Write Bypass During IDOR Fixes" below.

### Credential-token paths and log redaction (2026-12-26; consolidated 2026-12-27)

Auth links carry raw single-use tokens in the pathname (`/auth/verify/:token`, `/auth/forgotten/:token`); logging the pathname exposes a usable link even though the database stores only the token hash. `app/utils/log-redaction.ts` derives the prefixes from the typed routes (replace the token with a marker, keep everything before it, sort longest-first) instead of hardcoding `/auth/...` strings, and exposes `redactSensitivePath()` / `redactSensitiveUrl()`. Match only those prefixes so unrelated paths such as `/auth/forgotten-other/secret` stay untouched. Apply the redactor at **every** log sink: `requestLogger()` (`app/middleware/root.ts`, keeping the raw pathname only for asset detection and never logging the query string), `globalRateLimit()` (`app/middleware/global-rate-limit.ts`), and CSP violation logging (`app/actions/csp-reports/controller.tsx`, which redacts report `document`/`blocked`/`source` full URLs and preserves `undefined` fields). Grep for new logging call sites (`context.url.pathname`, `context.url.href`, `console.log`, `context.logger`, `JSON.stringify` event payloads) and route them through the same redactor. Regressions: `app/utils/log-redaction.test.ts` (token paths, prefix-similar paths unchanged, full/relative URLs), `app/middleware/root.test.ts` (actual log output never contains the raw token), `app/actions/csp-reports/controller.test.ts`; add a new typed token route's helper to the prefix list and pin its redaction test. Never include raw URLs in thrown error messages or CSP violation logs.

Related chapter-12 fail-closed rules: reset/verify token expiry must be non-null and in the future (null fails as expired, tested in `auth-forgotten.test.ts` / `auth-verify.test.ts`); `upgradePasswordHash()` updates only `{ id, password_hash: verifiedHash }` so it cannot overwrite a concurrent password reset/admin edit (`password-upgrade.test.ts`); account deletion calls `session.unset('auth')` before `regenerateId(true)` (`settings/controller.test.ts`).

### Per-user SSE channels: unscoped broadcasts never reach keyed groups (2026-12-26)

`createChannel()` (`app/utils/sse.ts`) stores keyed subscribers by key (notifications use `String(userId)`) and unscoped subscribers under `GLOBAL`. `broadcast(event)` without a key targets only `GLOBAL`; `broadcast(event, data, key)` targets only that key's group. Regression: `app/utils/sse.test.ts` ("an unscoped broadcast does not reach keyed subscribers").

### CSP-safe inline scripts

The app delegates policy and nonce ownership to `csp()` from `remix/middleware/csp` (`app/middleware/root.ts`), configured by `contentSecurityPolicy()` in `app/middleware/security-headers.ts`. `getCspNonce()` there is a thin adapter over the vendor `getCspNonce(getContext())`.

Use the request-scoped nonce for synchronous inline scripts:

```tsx
import { getCspNonce } from '~/middleware/security-headers.ts'

export function PasswordToggle() {
  let nonce = getCspNonce()
  return () => <script nonce={nonce}>{PASSWORD_TOGGLE_SCRIPT}</script>
}
```

This is the shape used for theme initialization (`app/ui/document.tsx`) and the admin JSON data scripts. A `clientEntry` avoids the nonce (module `import()` is allowed by `'self'`) but adds an async gap — clicks during the import are lost. Prefer `clientEntry` when the handler needs props or re-rendering.

### Inline script escaping guard

The installed build escapes script text correctly (`escapeScriptTextContent()` neutralizes only `</script`/`<script`); do not reintroduce manual HTML-escaping workarounds in scripts. The request nonce is the only live constraint.

### CSP styles: nonce-gated elements, no inline attributes

`csp()` stamps generated CSS mixin styles with the nonce. The app splits the style policy:

- `style-src-elem 'self' 'nonce-…'` gates authored `<style>` elements.
- `style-src-attr 'none'` blocks every `style="…"` attribute, server-rendered or via `setAttribute('style')`.
- `style-src 'self' 'nonce-…'` is the fallback for browsers without the split directives.

Every authored `<style>` must carry `getCspNonce()` (document shell, `Theme`/`DarkTheme.Style` via their `nonce` prop, `HomeStyles`). A client-created `<style>` cannot be nonced — move its CSS into the nonced document shell. In JSX use `mix={css({…})}`; CSSOM (`el.style.foo = …`, `el.style.cssText`) is **not** CSP-checked, so per-frame geometry and client-side visibility toggles use refs/`hidden`, not style props. Markup built as strings (`customer-chat-render.ts`, `agent-events-log.ts`) carries class names styled by descendant rules in `app/ui/agent-chat/stream-styles.ts`, attached to the surface container. `app/middleware/security-headers.test.ts` renders the key routes and asserts no `\sstyle="` appears; add a route there when a new page starts emitting one.

### CSP import maps: no `blob:` source

The Firefox multiple-import-maps polyfill evaluates blob module scripts, but they inherit the nonce of the nonced entry script and `<link rel="modulepreload">` tags (vendor polyfill README). `app/ui/document.tsx` nonces every authored preload and the entry script, so `script-src` needs no `blob:`; dropping either nonce reintroduces the need. The server test asserts the nonces.

### CSP violation reporting and Trusted Types

The policy uses `report-uri /csp-reports` (deliberately not `report-to`: Chromium's Reporting API batches for tens of seconds, `report-uri` is immediate in Chromium and Firefox). `app/actions/csp-reports/controller.tsx` accepts `application/csp-report` and `application/reports+json`, caps the body at 16 KB, trims/strips control characters before logging, drops the pinned vendor runtime's fixed Trusted Types sinks (`isVendorTrustedTypesBaseline()`: the frame parser's `template.innerHTML` and the scoped import-map `script.textContent`, matched by a `@remix-run/component/dist/runtime/` source path), dedupes other identical sinks for 5 minutes, and caps reports at 120/min per IP (silent 204 over the cap). The route is CSRF-exempt in `skip-csrf.ts`.

The Trusted Types policy is report-only: enforcement is blocked by the pinned vendor runtime, which assigns string HTML to `innerHTML` and the scoped import map to `script.textContent` (`component/dist/runtime/frame.js`, `component/dist/runtime/reconcile.js`, `component/dist/runtime/prefetch.js`); the report endpoint drops exactly those fixed sinks, so a logged Trusted Types violation is app-owned and actionable. Do not add `require-trusted-types-for` to the enforced policy until upstream emits TrustedHTML (a `default` identity policy would be security theater). Both engines implement Trusted Types (verified in the pinned Playwright Chromium 158 and Firefox 159, which expose `window.trustedTypes`/`TrustedHTML` and fire report-only `require-trusted-types-for` violations), so browser-specific test assumptions must not rely on Chromium-only support.

### CSP policy shape

`connect-src` stays first-party (`'self'`; HMR uses the same-origin `/__remix_hmr` proxy in both Node and Bun, so no loopback-port exception). AI traffic is server-side (`app/utils/ai-provider.ts`, `app/actions/mastra/*`), so a provider origin must not be re-added to the browser policy. `object-src`/`frame-src`/`worker-src`/`media-src`/`manifest-src` and `base-uri` are `'none'` (no iframe/plugin/worker/media/manifest/`<base>` in `app/`); `img-src` is `'self'` because the favicon moved to `public/favicon.svg` — keep `data:` out unless a data-URI image returns.

Hardening headers (`securityHeaders()`, kept separate from `csp()`) cover COOP/CORP `same-origin`, `Origin-Agent-Cluster: ?1`, `X-Permitted-Cross-Domain-Policies: none`, and `X-Dns-Prefetch-Control: off` (oxlint wants that exact casing); `Permissions-Policy` explicitly denies every unused powerful feature (`clipboard-read/write`, `fullscreen`, `picture-in-picture`, `screen-wake-lock`, `serial`, `hid`, `bluetooth`, `local-fonts`, `encrypted-media`, `publickey-credentials-get`, `browsing-topics`).

`securityHeaders()` also defaults `text/html` to `Cache-Control: private, no-store` (every document carries the request nonce) and 4xx/5xx to `no-store`; it only fills a missing `Cache-Control`, so route-owned policies (`/health`, uploads, SSE, `/ui`) win. It collapses an exactly repeated `Content-Security-Policy` value: `frameRedirects()` re-enters the stack, so an in-frame PRG follow passes through `csp()` twice. Any internal router re-entry that embeds HTML in the same document must call `inheritCspNonce(request, nonce)` before `context.router.fetch` (done in `app/middleware/frame-redirect.ts`); otherwise the inner `csp()` appends a second policy with a fresh nonce and the frame runtime's nonce-only style elements are blocked.

The 500 page is built outside the middleware chain, so it applies `applyHardeningHeaders()` itself and carries a static script-less `serverErrorContentSecurityPolicy` (`default-src 'none'; style-src 'unsafe-inline'; …`) plus `Cache-Control: no-store`. That `style-src 'unsafe-inline'` is the only exception in the app — keep it in sync when the routed policy changes.

### CSP route matrix test

`installCspViolationCollector()` in `test/csp.ts` installs the `securitypolicyviolation` listener via `addInitScript` (before navigation, refreshed per document) and only fails on `disposition !== 'report'` (report-only policies are expected to fire). `app/middleware/security-headers.test.e2e.ts` runs it over the anonymous + admin matrix (including `/chat`, `/admin/agent-events`, and `/scroll-restoration`), a lists copy PRG that must be followed in-frame (zero document `load` events), and a report-delivery test that injects an inline script and waits for the `/csp-reports` POST, in both configured playwright projects.

### `returnTo` open redirect: reject paths normalizing to `//host`

Checking only `url.origin === base` misses a same-origin input whose **pathname** starts with `//`:

```ts
new URL('//remix.local//evil.com', 'https://remix.local')
// origin:   https://remix.local  ← passes the origin check
// pathname: //evil.com           ← becomes Location: //evil.com
```

Browsers treat `Location: //evil.com` as protocol-relative and navigate off-site. Guard the returned pathname too:

```ts
if (!returnTo.startsWith('/')) return undefined
let url = new URL(returnTo, baseURL)
if (url.origin !== baseURL || url.pathname.startsWith('//')) return undefined
return url.pathname + url.search + url.hash
```

`app/utils/redirect.ts` (`getSafeReturnTo`) does this, with regression tests in `app/utils/redirect.test.ts` (`//remix.local//evil.com` → `undefined`, plus guide 12's slash-backslash `/\evil.example` → `undefined`). The `startsWith('/')` gate rejects absolute URLs; URL parsing normalizes backslashes (`/\evil.com` resolves off-origin and fails the origin check).

Upstream fixed the same class in `@remix-run/auth`'s `sanitizeReturnTo` (PR #11857) by adding `|| url.pathname.startsWith('//')`.

`app/middleware/auth.ts` (`requireAuth()`) adds `returnTo` only for GET requests as `pathname + search`. A mutation URL must not become the post-login GET target: many action paths (for example `/notifications/:id/read`) are POST-only and would answer 405. Regressions in `app/middleware/auth.test.ts` cover GET query preservation and POST returnTo omission through unit and real-router probes.

**Guide-audit caveat:** the guide's `requireAuth()` snippet checks only `X-Remix-Target`, while this app deliberately requires both `X-Remix-Frame: true` and `X-Remix-Target` before returning the 401 fragment. Do not relax that pairing to mirror the sample: `app/actions/appointment/controller.test.ts` pins a target-only request to a 302 redirect, and the full server suite catches the regression. When auditing auth redirects, probe both a GET with query state and an unauthenticated POST-only action path through the real router.

### Filesystem path traversal: use `path.relative`, not `startsWith`

`path.resolve(root, userPath).startsWith(root)` fails for sibling directories sharing the root prefix:

```ts
let root = '/home/project/my-app'
let resolved = path.resolve(root, '../my-app-leaks/.env')
// '/home/project/my-app-leaks/.env'
resolved.startsWith(root) // true — BUG
```

`path.resolve` also does not resolve symlinks; a symlink to `/etc` passes.

Use `path.relative` for the prefix check and realpath for symlinks:

```ts
import * as path from 'node:path'
import { realpathSync } from 'node:fs'
import * as fs from 'node:fs/promises'

let projectRoot = realpathSync(process.cwd()) // once at module load

function resolveSafe(subdir: string): { ok: true; resolved: string } | { ok: false; error: string } {
  let resolved = path.resolve(projectRoot, subdir)
  let rel = path.relative(projectRoot, resolved)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return { ok: false, error: 'Path traversal detected' }
  }
  return { ok: true, resolved }
}

async function readFileSafely(filePath: string) {
  let resolved = resolveSafe(filePath)
  if (!resolved.ok) return resolved
  let real = await fs.realpath(resolved.resolved)
  let relReal = path.relative(projectRoot, real)
  if (relReal.startsWith('..') || path.isAbsolute(relReal)) {
    return { error: 'Path traversal detected (symlink)' }
  }
  return { content: await fs.readFile(real, 'utf-8') }
}
```

Review rule: flag any `path.resolve(x, y).startsWith(x)` as a probable vulnerability.

### Ownership-Claim Write Bypass During IDOR Fixes

**Source:** `idor-scope-write-bypass`

**Extracted:** 2026-07-01
**Updated:** 2026-08-04 (a scoped UPDATE is still bypassable when the row id is client-supplied; replaced with a request-scoped claim)

#### Problem

You add ownership scoping to READ queries to fix an IDOR — e.g. changing `SELECT ... WHERE id = $1` to `SELECT ... WHERE id = $1 AND user_id = $2`. But a pre-existing unscoped WRITE query that **sets the owner column** (`UPDATE ... SET user_id = $1 WHERE id = $2`) lets any authenticated user claim ownership of any row by id, then read it through the newly-scoped path.

The two-request exploit:

1. `POST /resource file=42` → unscoped UPDATE sets `uploaded_by = attacker.id WHERE id = 42`
2. `GET /resource/42/download` → scoped SELECT returns the file (`WHERE id = 42 AND uploaded_by = attacker.id`)

#### Why the obvious fix fails

Scoping the claim UPDATE to `(uploaded_by IS NULL OR uploaded_by = $1)` is not enough. An attacker can POST `file=<victimId>` as a plain TEXT field (not a file part, so the upload handler never runs) and still claim any unclaimed row: the WHERE constrains the owner column, not which row may be claimed. A claim keyed by a client-supplied identifier is the root cause.

For DELETE and UPDATE scoping, ensure the WHERE clause includes the owner column on **every** data-access path:

```ts
// Before (bypassable):
let existing = await db.findOne(table, { where: { id } })
await db.delete(table, { id })

// After (scoped):
let where = { id, user_id: userId }
let existing = await db.findOne(table, { where })
await db.delete(table, where)
```

#### Solution: request-scoped claim

Never let the client name the row in a claim step. The server must pass the server-generated id through a request-scoped channel:

1. Add an AsyncLocalStorage scope middleware BEFORE the body parser:
   `uploadClaimScope()` → `storage.run({}, next)`.
2. In the upload handler, after `INSERT … RETURNING id`, call `addUploadedId(id)`.
3. In the post-auth controller, claim only `takeUploadedIds()` — ignore `context.formData.get('file')`.
4. Make `addUploadedId` throw when the scope is missing, so a middleware reorder fails loudly instead of silently producing unclaimable rows.

Remix 3 makes the ordering explicit: `loadAuth()` runs before `formData()`, while route-level `requireAuth()`/`requireAdmin()` run after it. The app's pre-parse upload guard rejects a missing user (401; also a non-admin on `/admin/uploadnew`), and the handler binds the authenticated owner at insert (`getCurrentUserSafely()?.id ?? null`) rather than inserting an unowned row; the controller still drains `takeUploadedIds()` (never the submitted `file` field) and calls `claimUploads()` as a post-parse quota/claim re-check. If that re-check refuses the batch, the action deletes this request's already owner-scoped ids explicitly. The guard and parser selection must be **method-scoped**: root middleware runs before route dispatch, so a `PUT`/`PATCH`/`DELETE` multipart request to the upload pathname still executes `uploadFormData()`. Select a parser with a storage `uploadHandler` only for `context.method === 'POST'` (and keep the auth check on that same predicate); otherwise the non-POST request writes a row/file before CSRF or route matching rejects it. Because `skipCsrf()` and `methodOverride()` run after the parser, also discard request-scope uploads after any post-parse short-circuit. App guards: `app/actions/admin/uploads/controller.test.ts` and `app/actions/admin/uploadnew/controller.test.ts` cover the method matrix, invalid `Referer`, missing/invalid CSRF, method-override 405, a refused claim, raw `filename=""` bodies, and `multipart/mixed` (401/403 pre-parse with zero storage transactions), all asserting no stored row/file survives.

### When to Use

- A CSP violation on an inline `<script>` or `<style>`, a blocked `style="…"` attribute, or a `clientEntry` handler needs several clicks to start working.
- You are changing the CSP policy, reporting endpoint, Trusted Types rollout, or the CSP route-matrix test.
- Writing/reviewing a `returnTo`/`next`/`redirect` sanitizer that returns `pathname`/`pathname + search`.
- An endpoint takes a user-controlled path to the filesystem, or code review finds `path.resolve(...).startsWith(...)`.
- You are fixing an IDOR and the write path SETS the owner column, or a claim step takes its row id from client input.
