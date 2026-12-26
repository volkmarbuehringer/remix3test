import type { Middleware } from 'remix/router'
import { Logger } from 'remix/middleware/logger'
import { getCspNonce } from 'remix/middleware/csp'
import { html } from 'remix/html-template'

import { createRateLimiter } from '../utils/rate-limiter.ts'
import { connectionIp } from '../utils/request-ip.ts'
import { redactSensitivePath } from '../utils/log-redaction.ts'
import { isFastResponse } from '../utils/fast-response.ts'
import { isTest } from '../config.ts'

/**
 * Coarse per-IP request ceiling.
 *
 * The 429 page renders inside the router, so `csp()` has already established
 * the request nonce; its inline `<style>` carries that nonce because
 * `style-src-elem` denies inline styles without one. Standalone use (no `csp()`
 * in the chain) still returns the page — it just renders unstyled instead of
 * failing.
 */
export function globalRateLimit(options?: {
  maxPerWindow?: number | undefined
  windowMs?: number
  skip?: boolean
}): Middleware {
  let maxPerWindow = options?.maxPerWindow ?? 500
  let windowMs = options?.windowMs ?? 60_000
  let skip = options?.skip ?? isTest
  let limiter = createRateLimiter({ windowMs, perKey: true, maxAttempts: maxPerWindow })

  return async (context, next) => {
    if (skip) {
      return next()
    }

    if (context.url.pathname.startsWith('/assets/')) {
      return next()
    }

    let ip = connectionIp(context.request) || 'unknown'

    let check = limiter.check(ip)
    if (!check.allowed) {
      context.get(Logger)?.(
        JSON.stringify({
          event: 'rate_limit.exceeded',
          ip,
          path: redactSensitivePath(context.url.pathname),
          retryAfter: check.retryAfter,
        }),
      )
      let retryAfter = check.retryAfter ?? Math.ceil(windowMs / 1000)
      let nonce = getCspNonce(context)
      let nonceAttribute = nonce ? html.raw` nonce="${nonce}"` : ''
      return new Response(
        String(
          html`<!doctype html>
            <html lang="de">
              <head>
                <meta charset="utf-8" />
                <meta name="color-scheme" content="light dark" />
                <title>Zu viele Anfragen — newapp</title>
                <style${nonceAttribute}>
                  body {
                    font-family: 'JetBrains Mono', ui-monospace, monospace;
                    background: light-dark(#f7fbff, #363a3e);
                    color: light-dark(#313539, #dee2e6);
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    min-height: 100vh;
                    margin: 0;
                  }
                  .card {
                    background: light-dark(#ffffff, #313539);
                    padding: 2rem;
                    border-radius: 8px;
                    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
                    text-align: center;
                    max-width: 480px;
                  }
                  h1 {
                    font-size: 1.25rem;
                    margin: 0 0 0.5rem;
                  }
                  p {
                    color: light-dark(#4b5054, #b8bcc0);
                    margin: 0 0 1rem;
                  }
                  .retry {
                    font-size: 0.75rem;
                    color: light-dark(#5b6064, #a6aab0);
                  }
                </style>
              </head>
              <body>
                <div class="card">
                  <h1>Zu viele Anfragen</h1>
                  <p>
                    Sie haben in kurzer Zeit zu viele Anfragen gesendet. Bitte warten Sie einen
                    Moment und versuchen Sie es erneut.
                  </p>
                  <p class="retry">Wiederholen in ${retryAfter} Sekunden</p>
                </div>
              </body>
            </html>`,
        ),
        {
          status: 429,
          statusText: 'Too Many Requests',
          headers: {
            'Retry-After': String(retryAfter),
            'Content-Type': 'text/html; charset=utf-8',
            // A cacheable 429 would let a shared cache extend the block past
            // the window the limiter actually enforces.
            'Cache-Control': 'no-store',
            'Ratelimit-Limit': String(maxPerWindow),
            'Ratelimit-Remaining': '0',
            'Ratelimit-Reset': String(retryAfter),
          },
        },
      )
    }

    limiter.set(ip)

    let response = await next()
    let s = limiter.state(ip)
    // FastResponse is the Node direct-write wrapper (PDF/metrics). Rebuilding
    // it here would materialize the body; stamp its headers in place instead.
    if (isFastResponse(response)) {
      if (s) {
        response.headers.set('Ratelimit-Limit', String(maxPerWindow))
        response.headers.set('Ratelimit-Remaining', String(s.remaining))
        response.headers.set('Ratelimit-Reset', String(s.reset))
      }
      return response
    }
    let headers = new Headers(response.headers)
    if (s) {
      headers.set('Ratelimit-Limit', String(maxPerWindow))
      headers.set('Ratelimit-Remaining', String(s.remaining))
      headers.set('Ratelimit-Reset', String(s.reset))
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }
}
