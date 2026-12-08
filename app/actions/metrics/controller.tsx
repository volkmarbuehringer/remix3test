import { timingSafeEqual } from 'node:crypto'

import { createAction } from 'remix/router'

import { envString, isProductionEnv } from '../../config.ts'
import { system } from '../../routes.ts'
import { fastResponse } from '../../utils/fast-response.ts'
import { renderMetrics } from '../../utils/metrics.ts'

/**
 * Metrics are open in development/test and disabled in production unless
 * `METRICS_TOKEN` is configured. A missing token must not expose the endpoint
 * by default, and a 404 avoids advertising it to scanners.
 */
function authorized(request: Request): boolean {
  let token = envString('METRICS_TOKEN')
  if (token == null) return !isProductionEnv()

  let header = request.headers.get('Authorization') ?? ''
  let prefix = 'Bearer '
  if (!header.startsWith(prefix)) return false

  let provided = Buffer.from(header.slice(prefix.length), 'utf8')
  let expected = Buffer.from(token, 'utf8')
  return provided.length === expected.length && timingSafeEqual(provided, expected)
}

export default createAction(system.metrics, {
  handler(context) {
    if (!authorized(context.request)) {
      return new Response('Not Found', {
        status: 404,
        headers: { 'Cache-Control': 'no-store' },
      })
    }

    return fastResponse(renderMetrics(), {
      headers: {
        'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
        // `no-transform` keeps `compression()` from rebuilding the response.
        'Cache-Control': 'no-store, no-transform',
      },
    })
  },
})
