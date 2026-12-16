/** Worker runner shape shared by `remix/node-hmr` and `remix/bun-hmr`. */
export interface HmrRunner {
  close(): Promise<void>
  readonly generation: number
  ready(): Promise<void>
}

/** Wraps a fetch handler so requests wait for the current HMR generation to be ready. */
export type CreateReadyFetch = (
  runner: HmrRunner,
  fetch: (request: Request) => Response | Promise<Response>,
) => (request: Request) => Promise<Response>

/**
 * Bounds `createHmrReadyFetch()`'s unbounded `runner.ready()` wait so a restart
 * that never becomes ready still yields an HTTP response instead of hanging the
 * proxy request. Non-GET/HEAD requests keep the vendor retry contract: they are
 * not replayed after a generation change.
 */

export class HmrReadyTimeoutError extends Error {
  constructor() {
    super('HMR server did not become ready in time')
    this.name = 'HmrReadyTimeoutError'
  }
}

export interface HmrFetchOptions {
  readyTimeoutMs: number
}

export function readyWithTimeout(runner: HmrRunner, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer = setTimeout(() => reject(new HmrReadyTimeoutError()), timeoutMs)
    runner.ready().then(
      () => {
        clearTimeout(timer)
        resolve()
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/** Wraps a runner so `ready()` rejects after `timeoutMs` instead of waiting forever. */
export function withReadyTimeout(runner: HmrRunner, timeoutMs: number): HmrRunner {
  return {
    get generation() {
      return runner.generation
    },
    ready: () => readyWithTimeout(runner, timeoutMs),
    close: () => runner.close(),
  }
}

export function createHmrFetch(
  createReadyFetch: CreateReadyFetch,
  runner: HmrRunner,
  fetch: (request: Request) => Response | Promise<Response>,
  options: HmrFetchOptions,
): (request: Request) => Promise<Response> {
  let fetchWhenReady = createReadyFetch(withReadyTimeout(runner, options.readyTimeoutMs), fetch)

  return async (request) => {
    try {
      return await fetchWhenReady(request)
    } catch (error) {
      if (!(error instanceof HmrReadyTimeoutError)) throw error
      return new Response(
        'HMR server is starting or failed to start. Check the `npm run hmr` terminal output for errors.',
        { status: 503 },
      )
    }
  }
}
