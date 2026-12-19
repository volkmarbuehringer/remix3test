import type { Middleware } from 'remix/router'
import { cop } from 'remix/middleware/cop'

import { configuredPublicOrigin } from '../utils/public-origin.ts'

/**
 * Unsafe endpoints that authenticate or verify callers outside browser cookies:
 * signed webhooks, localhost callbacks, the Bearer-token API, and browser CSP
 * reports. Their controllers own signature/token/origin checks, so `cop()` must
 * not reject a foreign `Origin` before the request reaches them.
 *
 * Keep this aligned with `isExternalPath()` in `skip-csrf.ts`.
 */
export const COP_BYPASS_PATTERNS = [
  '/webhook',
  '/app-webhook',
  '/callback',
  '/csp-reports',
  '/api/',
] as const

const crossOriginProtection = cop({
  insecureBypassPatterns: [...COP_BYPASS_PATTERNS],
})

function isSameOrigin(value: string, expected: string): boolean {
  try {
    return new URL(value).origin === new URL(expected).origin
  } catch {
    return false
  }
}

/**
 * Early browser-provenance guard for unsafe requests.
 *
 * Runs before `session()` and body parsing so a cross-site browser request is
 * rejected without touching session storage or multipart/JSON parsers. The
 * later `csrf()` middleware remains the synchronizer-token and origin layer.
 *
 * When `Sec-Fetch-Site` is missing, vendor `cop()` compares `Origin` to
 * `context.url.host`. Behind a Cloudflare quick tunnel the Host header is
 * rewritten to the local origin while the browser sends the configured public
 * origin, so honor the dynamic `PUBLIC_ORIGIN`/origin-file value for that
 * fallback as well.
 */
export function crossOriginProtectionMiddleware(): Middleware {
  return async (context, next) => {
    let secFetchSite = context.request.headers.get('Sec-Fetch-Site')?.trim()
    let origin = context.request.headers.get('Origin')
    if (!secFetchSite && origin != null) {
      let configuredOrigin = configuredPublicOrigin()
      if (configuredOrigin != null && isSameOrigin(origin, configuredOrigin)) {
        return next()
      }
    }

    return crossOriginProtection(context, next)
  }
}
