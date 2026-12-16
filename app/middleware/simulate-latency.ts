import type { Middleware } from 'remix/router'

import { envBool, isDevelopmentEnv } from '../config.ts'

/**
 * Opt-in development latency and failure simulator for frame requests.
 *
 * Enable with `SIMULATE_LATENCY=1` in development. Frame GETs wait 100–300 ms
 * and frame mutations wait 250–750 ms; roughly 10% of frame mutations answer
 * 503 before reaching the handler. This makes pending, retry, and optimistic
 * UI paths visible while developing without changing document requests,
 * static assets, uploads, SSE streams, or test/production behavior.
 *
 * Adapted from `demos/record-store/app/middleware/simulate-latency.ts`.
 */
const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const BYPASS_PATH_PREFIXES = ['/assets/', '/uploads/'] as const
const FAILURE_RATE = 0.1

export interface SimulateLatencyOptions {
  /** Defaults to development mode with `SIMULATE_LATENCY=1`. */
  enabled?: boolean | undefined
  /** Injectable randomness so tests can pin delays and failure decisions. */
  random?: (() => number) | undefined
  /** Injectable wait so tests do not spend real time sleeping. */
  wait?: ((ms: number, signal: AbortSignal) => Promise<void>) | undefined
}

export function simulateLatency(options: SimulateLatencyOptions = {}): Middleware {
  let random = options.random ?? Math.random
  let wait = options.wait ?? waitForDelay

  return async (context, next) => {
    let enabled = options.enabled ?? (isDevelopmentEnv() && envBool('SIMULATE_LATENCY'))
    if (!enabled) return next()

    let { request, url } = context
    if (request.headers.get('X-Remix-Frame') !== 'true') return next()
    if (BYPASS_PATH_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return next()
    if (isStreamingRequest(request)) return next()

    let method = request.method.toUpperCase()
    let delayMs =
      method === 'GET' ? 100 + Math.floor(random() * 201) : 250 + Math.floor(random() * 501)

    await wait(delayMs, request.signal)
    request.signal.throwIfAborted()

    if (MUTATION_METHODS.has(method) && random() < FAILURE_RATE) {
      return new Response('Simulierte Mutation fehlgeschlagen. Bitte erneut versuchen.', {
        status: 503,
        statusText: 'Service Unavailable',
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      })
    }

    return next()
  }
}

function isStreamingRequest(request: Request): boolean {
  let accept = request.headers.get('Accept')?.toLowerCase() ?? ''
  return accept.includes('text/event-stream') || request.headers.get('X-Sse-Request') === '1'
}

/**
 * A signal-aware sleep: cancelling a frame navigation during the simulated
 * delay rejects with the request's abort reason instead of keeping the request
 * alive for the rest of the timer.
 */
function waitForDelay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<void>((resolve, reject) => {
    let timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, ms)

    function abort() {
      clearTimeout(timer)
      reject(signal.reason)
    }

    signal.addEventListener('abort', abort, { once: true })
  })
}
