import { html } from 'remix/html-template'
import { SuperHeaders } from 'remix/headers'

import {
  applyHardeningHeaders,
  serverErrorContentSecurityPolicy,
} from '../middleware/security-headers.ts'
import { isMalformedRequestError, renderBadRequest } from './request-errors.ts'
import { consumeReportedRenderError } from './render-errors.ts'

/** The subset of a Remix router the runtime entrypoints depend on. */
interface RequestRouter {
  fetch(request: Request): Response | Promise<Response>
}

/**
 * Renders the app's 500 error page.
 *
 * `onError` runs outside the router's middleware chain, so this response cannot
 * inherit `securityHeaders()` / `csp()`. Apply the same non-CSP hardening
 * headers through the shared helper, give the script-less page a static policy
 * (no request nonce exists here), and keep it out of every cache.
 */
export function renderServerError(): Response {
  let headers = new SuperHeaders()
  applyHardeningHeaders(headers)
  headers.set('Content-Type', 'text/html; charset=utf-8')
  headers.set('Content-Security-Policy', serverErrorContentSecurityPolicy)
  headers.set('Cache-Control', 'no-store')

  return new Response(
    String(
      html`<!doctype html>
        <html lang="de">
          <head>
            <meta charset="utf-8" />
            <meta name="color-scheme" content="light dark" />
            <title>Serverfehler — newapp</title>
            <style>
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
                margin: 0;
              }
            </style>
          </head>
          <body>
            <div class="card">
              <h1>Serverfehler</h1>
              <p>Bitte versuchen Sie es später erneut.</p>
            </div>
          </body>
        </html>`,
    ),
    {
      status: 500,
      headers,
    },
  )
}

/**
 * `onError` for the Node boundary (`serve()`/`createRequestListener`).
 *
 * Malformed request targets/authorities are client errors: answer 400 without
 * logging them (the vendor would do the same without an `onError`). Everything
 * else keeps the app's 500 page and its log line.
 */
export function handleServerError(error: unknown): Response {
  if (isMalformedRequestError(error)) return renderBadRequest()

  reportServerError(error)
  return renderServerError()
}

/**
 * Logs a server failure unless `render({ onError })` already reported the same
 * pre-shell render error. Both hooks run for a shell failure; the boundary
 * still returns the 500 card, but must not double-alert.
 */
export function reportServerError(error: unknown): void {
  if (!consumeReportedRenderError(error)) console.error(error)
}

/**
 * Builds the runtime-agnostic request pipeline shared by the Node and Bun
 * server entrypoints: it stamps the trusted, TCP-derived client IP and lets
 * the request propagate.
 *
 * Error handling is left to the caller — the Node entry wires `onError` into
 * `serve()` (which wraps `createRequestListener` and also suppresses abort
 * errors), while the Bun entry catches the async rejection itself.
 *
 * The caller supplies `clientIp` from its own socket API so the value can
 * never be spoofed via request headers (see `app/utils/request-ip.ts`).
 */
export function createServerHandler(
  router: RequestRouter,
): (request: Request, clientIp: string) => Promise<Response> {
  return async function handleRequest(request, clientIp) {
    // Trust only the TCP socket address: this deployment has no trusted
    // reverse proxy, so X-Forwarded-For must not be trusted as the client IP.
    request.headers.set('X-Client-Ip', clientIp)
    return await router.fetch(request)
  }
}
