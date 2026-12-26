import type { Cookie } from 'remix/cookie'
import { createMiddleware, type Middleware } from 'remix/router'
import { asyncContext } from 'remix/middleware/async-context'
import { compression } from 'remix/middleware/compression'

import { uploadFormData } from './uploads.ts'
import { uploadFilesScope } from './upload-files.ts'
import { envPositiveNumberOrUndefined } from '../config.ts'
import { uploadClaimScope } from './upload-claim.ts'
import { Logger, type LoggerFunction } from 'remix/middleware/logger'
import { methodOverride } from 'remix/middleware/method-override'
import { session } from 'remix/middleware/session'
import { staticFiles } from 'remix/middleware/static'
import type { SessionStorage } from 'remix/session'

import { globalRateLimit } from './global-rate-limit.ts'
import { flashUntilRead } from './flash-until-read.ts'
import { preserveFlashOnPrefetch } from './prefetch-flash.ts'
import { apiJsonErrors } from './api-errors.ts'
import { requestTimeout } from './request-timeout.ts'
import { queryAbortScope } from './query-abort.ts'
import { skipCsrf } from './skip-csrf.ts'
import { crossOriginProtectionMiddleware } from './cross-origin.ts'
import { simulateLatency } from './simulate-latency.ts'

import { json } from './json-render.ts'
import { reportRenderError } from '../utils/render-errors.ts'
import { jsonBody } from './json-body.ts'
import { render } from 'remix/middleware/render'
import { csp } from 'remix/middleware/csp'
import { loadAssetEntry } from './asset-entry.ts'
import {
  contentSecurityPolicy,
  fastResponseCsp,
  reportOnlyContentSecurityPolicy,
  securityHeaders,
} from './security-headers.ts'
import { loadDatabase } from './database.ts'
import { loadAuth } from './auth.ts'
import { mailer } from './mailer.ts'
import { frameRedirects } from './frame-redirect.ts'
import { viewportClass } from './viewport-class.ts'
import { adminAreaBoundary } from './admin-area.ts'
import { RequestId, requestId } from './request-id.ts'
import { isFastResponse } from '../utils/fast-response.ts'
import { getAuthState } from '../utils/context.ts'
import { connectionIp, sourceIp } from '../utils/request-ip.ts'
import { redactSensitivePath } from '../utils/log-redaction.ts'
import { recordHttpRequest, recordRequestStart } from '../utils/metrics.ts'

import { assetServer } from '../assets.ts'

/** Emit one JSON line so logs can be parsed without a vendor-specific format. */
function writeLog(payload: Record<string, unknown>): void {
  console.log(JSON.stringify({ time: new Date().toISOString(), ...payload }))
}

/**
 * Structured request logging and metrics.
 *
 * One line per document/page request; successful assets are skipped, failing
 * assets are logged. The line carries the request id, method, pathname (never
 * the query string, and credential-token path segments are redacted), status,
 * duration, trusted client IP and — once auth has resolved — the user id. The
 * same hook feeds the process-local Prometheus registry.
 */
export function requestLogger(): Middleware<{
  key: typeof Logger
  value: LoggerFunction
  property: 'logger'
}> {
  return async (context, next) => {
    let started = performance.now()
    let method = context.request.method
    let pathname = context.url.pathname
    let path = redactSensitivePath(pathname)
    let isAsset = pathname.startsWith('/assets/')
    let currentRequestId = context.get(RequestId)

    let log: LoggerFunction = (message) => {
      // App code (CSP reports, webhooks, …) logs structured JSON through
      // `context.logger`. Preserve that shape instead of nesting it as a
      // string, so log processors still see the original event.
      let parsed: unknown
      try {
        parsed = JSON.parse(message)
      } catch {
        parsed = undefined
      }
      if (parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        writeLog({ request_id: currentRequestId, ...(parsed as Record<string, unknown>) })
      } else {
        writeLog({
          level: 'info',
          event: 'app.log',
          request_id: currentRequestId,
          message,
        })
      }
    }
    context.set(Logger, log, { property: 'logger' })

    recordRequestStart()
    let status = 500
    let thrown: unknown
    let aborted = false
    try {
      let response = await next()
      status = response.status
      return response
    } catch (error) {
      thrown = error
      // A client disconnect rejects the cooperative router once in-flight work
      // settles. That is cancellation, not a 500 application failure; keeping
      // the access line at 499/info follows guide 14 §"Cancel server work with
      // request.signal" while still counting the completed request.
      aborted = context.request.signal.aborted
      throw error
    } finally {
      let durationMs = Math.round(performance.now() - started)
      let effectiveStatus = aborted ? 499 : status
      recordHttpRequest(method, effectiveStatus, durationMs)

      if (!isAsset || effectiveStatus >= 400) {
        let auth = getAuthState(context)
        writeLog({
          level: aborted ? 'info' : effectiveStatus >= 500 ? 'error' : 'info',
          event: 'http.request',
          request_id: currentRequestId,
          method,
          path,
          status: effectiveStatus,
          duration_ms: durationMs,
          // Trusted socket address when the server boundary stamped it; the
          // logging-only fallback covers test/embedded runners.
          ip: connectionIp(context.request) || sourceIp(context.request) || undefined,
          user_id: auth?.ok ? auth.identity.id : undefined,
          ...(aborted
            ? { aborted: true }
            : thrown == null
              ? {}
              : { error: thrown instanceof Error ? thrown.message : String(thrown) }),
        })
      }
    }
  }
}

/**
 * Metrics scrapes are bearer-token authenticated and must not mint a session
 * per scrape. The vendor session middleware rebuilds the response to append a
 * `Set-Cookie`, which would materialize the `/metrics` FastResponse; skipping
 * the session, auth, and CSRF middlewares keeps the direct-write path and
 * avoids a session-storage write per scrape. The metrics controller still
 * enforces its own token.
 */
type MiddlewareHandler = (
  context: Parameters<Middleware>[0],
  next: Parameters<Middleware>[1],
) => ReturnType<Middleware>

function exceptMetrics<M extends MiddlewareHandler>(middleware: M): M {
  return ((context, next) =>
    context.url.pathname === '/metrics' ? next() : middleware(context, next)) as M
}

export function createNewappMiddleware(cookie: Cookie, storage: SessionStorage) {
  return createMiddleware(
    requestId(),
    requestLogger(),
    securityHeaders(),
    // Vendor CSP middleware owns the request nonce and policy. `render()`
    // inherits the nonce for generated import maps, module preloads, and CSS
    // mixin styles, and internal frame requests inherit it before child
    // handlers run. Non-HTML responses keep the policy too.
    csp({
      policy: contentSecurityPolicy,
      // Trusted Types rollout: report-only until the vendor runtime can emit
      // TrustedHTML. Violations land on /csp-reports.
      reportOnlyPolicy: reportOnlyContentSecurityPolicy,
      // `FastResponse` carries its policy from `fastResponseCsp()` instead;
      // rebuilding it here would materialize the direct-write wrapper.
      filter: (response) => !isFastResponse(response),
    }),
    fastResponseCsp(),
    // Catch unexpected errors on the token JSON API before the server boundary
    // can answer with the HTML 500 page. Inside securityHeaders()/csp() so the
    // JSON still gets the hardening headers.
    apiJsonErrors(),
    compression(),
    // Root-served static files (self-hosted fonts under `public/`). Runs after
    // `securityHeaders()`/`csp()` so static responses still get the headers, and
    // before the session/database stack so a font request never touches them.
    // compression() above wraps static responses per the request-handling guide
    // (put a response wrapper before an early response it should transform);
    // its own guards skip the .woff2 files (already-compressed MIME filter) and
    // the sub-1KB fonts.css (below the default 1024-byte compression threshold).
    staticFiles('./public', {
      // `/` must reach the home route instead of looking for public/index.html.
      index: false,
      // No content hash in these URLs, so keep a bounded TTL instead of immutable.
      cacheControl: 'public, max-age=86400',
    }),
    globalRateLimit({
      maxPerWindow: envPositiveNumberOrUndefined('GLOBAL_RATE_LIMIT_MAX'),
    }),
    // Opt-in development-only frame latency/failure simulation. Bypasses
    // assets, uploads, SSE, tests, and production; enable with
    // SIMULATE_LATENCY=1 to exercise pending and retry UI.
    simulateLatency(),
    // Opt-in deadline (`REQUEST_TIMEOUT_MS`), off by default. Runs before
    // session/database/body parsing so a slow request is bounded before it can
    // hold those resources; SSE requests are skipped inside the middleware.
    requestTimeout(),
    // Reject unsafe cross-origin browser requests before query scopes, session
    // storage, and body parsing. The later skipCsrf()/csrf() layer remains the
    // synchronizer-token and origin defense in depth.
    crossOriginProtectionMiddleware(),
    // Expose the combined request/deadline signal to query helpers. Runs after
    // requestTimeout() so data reads see deadline aborts as well as disconnects.
    queryAbortScope(),
    // Must run OUTSIDE session(): a PRG follow re-fetches the redirect
    // destination as a new request, and the session middleware only persists
    // the flash when the outer response unwinds. Outside it, the flash is
    // already stored when the follow re-enters the stack, so the destination
    // fragment can read (and clear) it. Inside it, the follow would read the
    // pre-redirect session and silently drop every in-frame PRG message.
    frameRedirects(),
    // Auth and request context run before the multipart parser so
    // uploadFormData() can reject unauthenticated multipart requests before a
    // single byte is parsed or stored. The parser still runs before route-level
    // requireAuth(), so upload ownership is claimed in the action afterwards.
    exceptMetrics(session(cookie, storage)),
    // Addressed one-shot messages for one frame consumer (`context.flashUntilRead`).
    // Must run after session() — stores ordinary values on the session and is
    // skipped for /metrics like session() itself.
    exceptMetrics(flashUntilRead()),
    // Prefetched GETs are speculative; keep pending one-shot flash for the real
    // navigation and mark the warmed response so the prefetch cache discards it.
    exceptMetrics(preserveFlashOnPrefetch()),
    // Mirrors the client's layout breakpoint from the `viewport` cookie into the
    // session, so the page-size resolution can pick a phone-sized default.
    // Must run after session() — it writes to the session.
    viewportClass(),
    asyncContext(),
    loadDatabase(),
    exceptMetrics(loadAuth()),
    mailer(),
    uploadClaimScope(),
    // Per-request scope for the filesystem streaming handler (see
    // app/middleware/upload-files.ts). Must run before uploadFormData() so the
    // handler can record its server-generated storage keys.
    uploadFilesScope(),
    uploadFormData(),
    methodOverride(),
    jsonBody({ maxSize: 256 * 1024 }),
    exceptMetrics(skipCsrf()),
    loadAssetEntry(),
    // Guide ch. 7: the server renderer's onError is the reporting hook for
    // render errors on document and browser-initiated frame requests. The
    // middleware silences onError for its own internal frame subrequests so the
    // enclosing render reports the error exactly once.
    render({
      assets: assetServer,
      onError: reportRenderError,
    }),
    // One authorization choke point for /admin and /verwaltung. Runs after
    // render() so the 403 page has a renderer and CSP nonce; per-controller
    // requireAdmin() calls remain as defense in depth.
    adminAreaBoundary(),
    json(),
  )
}
