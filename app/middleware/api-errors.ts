import { Logger } from 'remix/middleware/logger'
import type { Middleware } from 'remix/router'

import { logEvent } from '../utils/log-event.ts'
import { getRequestId } from './request-id.ts'

function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/')
}

/**
 * Answer uncaught exceptions under `/api/*` as JSON instead of letting the
 * server boundary render its HTML 500 page. The JSON carries the request id so
 * a client report can be correlated with the server log line.
 *
 * The middleware sits inside `securityHeaders()`/`csp()` (so the response gets
 * the normal hardening headers) and inside the request logger (so the `500` is
 * still counted). It logs the failure as its own structured event because
 * catching the error here keeps it from reaching the request logger's `error`
 * field. Non-API paths rethrow unchanged.
 */
export function apiJsonErrors(): Middleware {
  return async (context, next) => {
    try {
      return await next()
    } catch (error) {
      if (!isApiPath(context.url.pathname)) throw error
      // A client disconnect is not an application failure; let the server
      // boundary suppress it like any other aborted request.
      if (context.request.signal.aborted) throw error

      logEvent(context.get(Logger), 'error', 'api.request_failed', {
        method: context.request.method,
        path: context.url.pathname,
        error: error instanceof Error ? error.message : String(error),
      })

      let requestId = getRequestId(context.request)
      return Response.json(
        {
          error: 'Internal Server Error',
          code: 'internal_error',
          ...(requestId === undefined ? {} : { requestId }),
        },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      )
    }
  }
}
