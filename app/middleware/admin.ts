import type { Middleware } from 'remix/router'
import { Renderer } from 'remix/middleware/render'
import type { RemixNode } from 'remix/component'
import { SuperHeaders } from 'remix/headers'

import { getAuthState } from '../utils/context.ts'
import { getSafeReturnTo } from '../utils/redirect.ts'
import { renderForbiddenPage } from '../ui/forbidden-page.tsx'
import { routes } from '../routes.ts'

interface RequireAdminOptions {
  redirectTo?: string
  forbiddenPage?: RemixNode | Response
}

const DEFAULT_REDIRECT = routes.auth.login.index.href()

export function requireAdmin(options?: RequireAdminOptions): Middleware {
  let redirectTo = options?.redirectTo ?? DEFAULT_REDIRECT
  let customForbidden = options?.forbiddenPage

  return async (context, next) => {
    let auth = getAuthState(context)
    if (auth == null) {
      throw new Error('Expected auth() middleware before requireAdmin()')
    }

    if (!auth.ok) {
      let returnTo = getSafeReturnTo(context.url.searchParams.get('returnTo'))
      let location = returnTo
        ? `${redirectTo}?returnTo=${encodeURIComponent(returnTo)}`
        : redirectTo
      let redirectHeaders = new SuperHeaders()
      redirectHeaders.location = location
      return new Response(null, {
        status: 302,
        headers: redirectHeaders,
      })
    }

    if (auth.identity.role !== 'admin') {
      if (customForbidden instanceof Response) {
        return customForbidden
      }
      if (customForbidden) {
        let render = context.get(Renderer) as (node: RemixNode, init?: ResponseInit) => Response
        return render(customForbidden, { status: 403 })
      }

      let render = context.get(Renderer) as (node: RemixNode, init?: ResponseInit) => Response
      // A frame response must stay a fragment; a browser navigation gets the
      // shared document shell through Layout (guide 04 §"Document shells").
      let frame = context.request.headers.get('X-Remix-Frame') === 'true'
      return render(renderForbiddenPage({ frame }), {
        status: 403,
      })
    }

    return next()
  }
}
