import { randomUUID } from 'node:crypto'

import { createContextKey, type Middleware } from 'remix/router'

import { isFastResponse } from '../utils/fast-response.ts'

/**
 * Per-request correlation id. Read it with `context.get(RequestId)` or the
 * `context.requestId` property; `getRequestId(request)` is available to code
 * that only has the request (the logger, error hooks).
 */
export const RequestId = createContextKey<string>()

/**
 * Incoming ids are echoed so a proxy/trace can correlate its id with ours, but
 * only when they look like an id: bounded length, no whitespace/control bytes,
 * and not a value that could confuse log parsing. Anything else gets a fresh
 * UUID instead of being trusted into logs and response headers.
 */
const VALID_REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/

const requestIds = new WeakMap<Request, string>()

export function getRequestId(request: Request): string | undefined {
  return requestIds.get(request)
}

/**
 * Stamp every request with an id: expose it on the context, add
 * `X-Request-Id` to the response, and keep the request→id map for the logger
 * and error hooks.
 */
export function requestId(): Middleware<{
  key: typeof RequestId
  value: string
  property: 'requestId'
}> {
  return async (context, next) => {
    let incoming = context.request.headers.get('X-Request-Id')?.trim() ?? ''
    let id = VALID_REQUEST_ID.test(incoming) ? incoming : randomUUID()

    requestIds.set(context.request, id)
    context.set(RequestId, id, { property: 'requestId' })

    let response = await next()
    if (isFastResponse(response)) {
      response.headers.set('X-Request-Id', id)
      return response
    }
    let headers = new Headers(response.headers)
    headers.set('X-Request-Id', id)
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }
}
