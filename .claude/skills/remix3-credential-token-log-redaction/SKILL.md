---
name: remix3-credential-token-log-redaction
description: "Use when a route path embeds a single-use credential (email verification, password reset), or when request, rate-limit, or CSP-report logging emits raw URLs — derive redaction prefixes from typed routes and apply one redactor at every log sink"
metadata:
  origin: auto-extracted
---

# Remix 3 Credential-Token Log Redaction

**Extracted:** 2026-12-26
**Context:** Chapter 12 auth/session/security re-audit at `v0.0.20261221-main-9ab112e2` (source `9ab112e2`). Auth links put raw emailed tokens in the pathname (`/auth/verify/:token`, `/auth/forgotten/:token`) while the database stores only their hashes. Access logging, global rate limiting, and CSP report ingestion each independently logged a raw token or token-bearing URL.

## Problem

Logging a URL pathname is enough to leak a usable account-takeover link:

- `requestLogger()` emitted `path: context.url.pathname` on every request.
- `globalRateLimit()` included the raw pathname in `rate_limit.exceeded` events.
- CSP report logging wrote raw `document`, `blocked`, and `source` URLs, which can themselves point at token-bearing pages.

Fixing only the access logger leaves the other sinks leaking. Hardcoding `/auth/...` strings in log call sites also drifts when routes are renamed.

## Solution

### 1. Derive redaction prefixes from typed routes

Keep one route-derived redactor instead of hardcoded path strings:

```ts
import { routes } from '../routes.ts'

const TOKEN_MARKER = '__remix_token_marker__'

function tokenPathPrefix(href: (token: string) => string): string {
  let value = href(TOKEN_MARKER)
  let markerIndex = value.indexOf(TOKEN_MARKER)
  return markerIndex === -1 ? value : value.slice(0, markerIndex)
}

const TOKEN_PATH_PREFIXES = [
  ...new Set([
    tokenPathPrefix((token) => routes.auth.verify.href({ token })),
    tokenPathPrefix((token) => routes.auth.forgottenReset.index.href({ token })),
    tokenPathPrefix((token) => routes.auth.forgottenReset.action.href({ token })),
  ]),
].toSorted((a, b) => b.length - a.length)

export function redactSensitivePath(pathname: string): string {
  for (let prefix of TOKEN_PATH_PREFIXES) {
    if (pathname.startsWith(prefix)) return `${prefix}:token`
  }
  return pathname
}

export function redactSensitiveUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return redactSensitivePath(value)
  }

  let pathname = redactSensitivePath(url.pathname)
  if (pathname === url.pathname) return value
  return `${url.origin}${pathname}${url.search}${url.hash}`
}
```

Sort prefixes longest-first, and match only prefixes derived from token routes so unrelated paths such as `/auth/forgotten-other/secret` stay untouched.

### 2. Apply redaction at every log sink

- **Access logger** — keep the raw pathname for asset detection, but log only the redacted path and never the query string:

  ```ts
  let pathname = context.url.pathname
  let path = redactSensitivePath(pathname)
  let isAsset = pathname.startsWith('/assets/')
  ```

- **Rate-limit logger** — redact `context.url.pathname` before serializing `rate_limit.exceeded`.
- **CSP report logger** — pass `document`, `blocked`, and `source` through `redactSensitiveUrl()`; those values are full URLs, not pathnames:

  ```ts
  blocked: report.blocked === undefined ? undefined : redactSensitiveUrl(report.blocked),
  document: report.document === undefined ? undefined : redactSensitiveUrl(report.document),
  source: report.source === undefined ? undefined : redactSensitiveUrl(report.source),
  ```

  Preserve `undefined` so optional fields do not suddenly log as `"undefined"`.

- **Other sinks** — grep for `context.url.pathname`, `context.url.href`, `console.log`, `context.logger`, and `JSON.stringify` event payloads; any new request/error/rate-limit/CSP logger must use the same redactor.

### 3. Add utility and sink-level regression tests

- `redactSensitivePath('/auth/verify/secret')` → `/auth/verify/:token` and `/auth/forgotten/secret` → `/auth/forgotten/:token`.
- Prefix-similar paths (`/auth/forgotten`, `/auth/forgotten-other/secret`) remain unchanged.
- `redactSensitiveUrl('https://remix.run/auth/forgotten/secret?sent=1')` → `https://remix.run/auth/forgotten/:token?sent=1`; relative token paths also redact.
- Integration tests should capture the actual log output from the request logger, rate limiter, and CSP handler and assert the raw token never appears while an unrelated request path still logs normally.

### 4. When adding a token-bearing route

- Add its typed route helper to `TOKEN_PATH_PREFIXES` and pin a redaction test.
- Check every logging call site and metrics/event payload that can receive the URL; do not assume the access logger is the only consumer.
- Never include raw URLs in thrown error messages or CSP violation logs.

App-specific owner notes: `.opencode/skills/learned/remix3/references/security-gotchas/security-middleware.md` (§ Credential-token paths and log redaction) and `.opencode/skills/learned/remix3/SKILL.md` (§ Request-Handling Security). Guards: `app/utils/log-redaction.test.ts`, `app/middleware/root.test.ts`, `app/actions/csp-reports/controller.test.ts`.

## When to Use

- Adding or reviewing auth routes that carry tokens in the path: verification, password reset, magic links, invites, or unsubscribe links.
- Adding or changing request logging, rate limiting, error reporting, or CSP report collection.
- A security review or incident finds a raw token in access logs, rate-limit logs, or CSP reports.
- Writing regression tests for log redaction.
