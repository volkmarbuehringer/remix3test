import { css, type Handle } from 'remix/component'
import type { RenderFunction } from 'remix/middleware/render'

import { routes } from '../routes.ts'
import { isApiPath } from '../middleware/api-errors.ts'
import { theme } from './theme/theme.ts'
import { buttonLink } from './theme/button.ts'
import { Layout } from './layout.tsx'
import { PageSection, bodyTextCss, panelCss } from './page-primitives.tsx'

/** Shared body for the document page and the frame-safe fragment. */
function ServerErrorContent(_handle: Handle) {
  return () => (
    <PageSection title="Serverfehler" description="Ein unerwarteter Fehler ist aufgetreten.">
      <div mix={[panelCss, cardCss]} data-server-error="true">
        <p mix={codeCss} aria-hidden="true">
          500
        </p>
        <p mix={bodyTextCss}>
          Bitte versuchen Sie es später erneut. Wenn das Problem weiterhin besteht, wenden Sie sich
          an den Support.
        </p>
        <a href={routes.home.href()} mix={[buttonLink({ tone: 'primary' }), homeLinkCss]}>
          Zur Startseite
        </a>
      </div>
    </PageSection>
  )
}

/** Full document for an unexpected route failure. */
function ServerErrorPage(_handle: Handle) {
  return () => (
    <Layout title="Serverfehler">
      <ServerErrorContent />
    </Layout>
  )
}

/** Fragment-safe rendering when a route fails inside a frame. */
function ServerErrorPanel(_handle: Handle) {
  return () => <ServerErrorContent />
}

const cardCss = css({
  alignItems: 'flex-start',
  maxWidth: '44rem',
})

const codeCss = css({
  margin: 0,
  fontSize: theme.fontSize.xxl,
  lineHeight: theme.lineHeight.tight,
  fontWeight: theme.fontWeight.bold,
  color: theme.colors.text.muted,
})

const homeLinkCss = css({
  alignSelf: 'flex-start',
  textDecoration: 'none',
})

interface ServerErrorContext {
  headers: Headers
  render: RenderFunction
  request: Request
  url: URL
}

/**
 * App-wide `errorHandler` for unexpected errors thrown by a route action,
 * action middleware, `defaultHandler`, or custom matcher. Runs inside router
 * middleware, so the rendered response still gets session persistence,
 * security headers, and compression.
 *
 * `/api/*` failures are rethrown so `apiJsonErrors()` remains the single owner
 * of their JSON body, request id, and structured log. An aborted request is
 * rethrown too: the router does not call `errorHandler` for its own abort
 * signal, but `requestTimeout()` can abort a combined `context.request.signal`
 * after the 504 has already been answered, and late downstream failures must
 * not be logged as 500s (guide 14 §"Cancel server work with request.signal").
 * Router-middleware throws, pre-shell render failures, and errors thrown here
 * still reach the server boundary (`handleServerError` / Bun's catch).
 */
export function serverError(
  error: unknown,
  { headers, render, request, url }: ServerErrorContext,
): Response {
  if (request.signal.aborted) throw error
  if (isApiPath(url.pathname)) throw error

  console.error(error)
  return renderServerErrorResponse(render, headers.get('X-Remix-Frame') === 'true')
}

/** Render the document or frame-safe fragment from a plain (non-TSX) router module. */
function renderServerErrorResponse(render: RenderFunction, frame: boolean): Response {
  return render(frame ? <ServerErrorPanel /> : <ServerErrorPage />, { status: 500 })
}
