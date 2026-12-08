import { FastResponse } from 'remix/node-fetch-server'

/**
 * `Bun.serve()` only accepts native `Response` objects. `FastResponse`
 * inherits `Response.prototype` (so `instanceof Response` is true), but Bun
 * rejects the wrapper with "Expected a Response object".
 *
 * Materialize the native response at the Bun boundary; Node's `serve()` writes
 * `FastResponse` directly, so this adapter is only used by `server.bun.ts`.
 */
export function toBunCompatibleResponse(response: Response): Response {
  if (!(response instanceof FastResponse)) return response
  return new Response(response.body, response)
}
