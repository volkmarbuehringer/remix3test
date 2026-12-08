/**
 * Coalesces concurrent frame GETs for the same URL and request variant.
 *
 * The runtime starts one `resolveFrame` per frame navigation. Two frames that
 * navigate to the same source at the same time (for example a sidebar reload
 * and a grid reload after a mutation) would otherwise pay for two identical SSR
 * requests. This manager runs one fetch and replays its body into each caller's
 * own `ReadableStream`, so the vendor resolver still receives an unconsumed
 * `Response` per frame.
 *
 * Request variants are keyed by URL, target, headers, credentials, mode,
 * cache, redirect, referrer, referrerPolicy, and integrity — the same inputs
 * the runtime uses to build the request. A mutation clears every pending
 * entry because it may change the session cookie or the data behind a GET.
 *
 * Adapted from `~/remix/demos/record-store/app/actions/public/frame-request-manager.ts`.
 */

interface FrameRequestManager {
  fetch(url: string, init: RequestInit): Promise<Response>
  invalidate(): void
}

interface Consumer {
  resolve(response: Response): void
  reject(reason: unknown): void
  controller: ReadableStreamDefaultController<Uint8Array> | undefined
  signal: AbortSignal
  abort(): void
}

interface PendingRequest {
  subscribe(signal: AbortSignal | null | undefined): Promise<Response>
  controller: AbortController
  consumers: Set<Consumer>
  response: Response | undefined
  chunks: Uint8Array[]
  finished: boolean
}

export function createFrameRequestManager(
  ownerSignal: AbortSignal,
  fetchRequest?: (url: string, init: RequestInit) => Promise<Response>,
): FrameRequestManager {
  let pending = new Map<string, PendingRequest>()
  let doFetch = fetchRequest ?? ((url: string, init: RequestInit) => globalThis.fetch(url, init))

  return {
    invalidate() {
      pending.clear()
    },

    fetch(src, init) {
      if ((init.method ?? 'GET').toUpperCase() !== 'GET') {
        // A mutation can change the session cookie; later GETs must not join
        // earlier work, and a GET started during the mutation must not survive
        // into the next document state.
        pending.clear()
        return doFetch(src, init).finally(() => pending.clear())
      }

      if (ownerSignal.aborted) return Promise.reject(ownerSignal.reason)
      if (init.signal?.aborted) return Promise.reject(init.signal.reason)

      let url = new URL(src, document.baseURI)
      url.hash = ''
      let key = getRequestKey(url.href, init)
      let entry = pending.get(key)
      let isNew = entry === undefined
      if (!entry) {
        entry = {
          subscribe,
          controller: new AbortController(),
          consumers: new Set(),
          response: undefined,
          chunks: [],
          finished: false,
        }
        pending.set(key, entry)
      }
      let request = entry

      let response = request.subscribe(init.signal)
      if (isNew) void load(request)
      return response

      function subscribe(callerSignal: AbortSignal | null | undefined): Promise<Response> {
        let owner = callerSignal ? AbortSignal.any([ownerSignal, callerSignal]) : ownerSignal
        if (owner.aborted) return Promise.reject(owner.reason)
        return new Promise<Response>((resolve, reject) => {
          let consumer: Consumer = {
            resolve,
            reject,
            controller: undefined,
            signal: owner,
            abort() {
              consumer.controller?.error(owner.reason)
              reject(owner.reason)
              release(consumer)
            },
          }
          request.consumers.add(consumer)
          owner.addEventListener('abort', consumer.abort, { once: true })
          if (request.response) deliver(consumer, request.response)
        })
      }

      function release(consumer: Consumer) {
        consumer.signal.removeEventListener('abort', consumer.abort)
        request.consumers.delete(consumer)
        if (!request.finished && request.consumers.size === 0) {
          finish(request)
          request.controller.abort()
        }
      }

      function deliver(consumer: Consumer, source: Response) {
        if (!source.body) {
          // A production fetch always has a body; hand-built test responses may
          // not. Cloning is the safest fallback when the caller supports it.
          consumer.resolve(typeof source.clone === 'function' ? source.clone() : source)
          release(consumer)
          return
        }
        let body = new ReadableStream<Uint8Array>({
          start(controller) {
            consumer.controller = controller
            for (let chunk of request.chunks) controller.enqueue(chunk.slice())
          },
          cancel() {
            release(consumer)
          },
        })
        consumer.resolve(new FrameResponse(body, source))
      }

      async function load(pendingRequest: PendingRequest) {
        try {
          let source = await doFetch(url.href, {
            ...init,
            signal: pendingRequest.controller.signal,
          })
          if (pendingRequest.finished) {
            await source.body?.cancel()
            return
          }
          pendingRequest.response = source
          for (let consumer of pendingRequest.consumers) deliver(consumer, source)
          if (!source.body) return

          let reader = source.body.getReader()
          try {
            while (!pendingRequest.finished) {
              let { done, value } = await reader.read()
              if (done || pendingRequest.finished || value === undefined) break
              // Retain the prefix only while a new caller can still join this
              // streaming response.
              pendingRequest.chunks.push(value)
              for (let consumer of pendingRequest.consumers) {
                consumer.controller?.enqueue(value.slice())
              }
            }
          } finally {
            reader.releaseLock()
          }
          for (let consumer of pendingRequest.consumers) consumer.controller?.close()
        } catch (error) {
          for (let consumer of pendingRequest.consumers) {
            consumer.controller?.error(error)
            consumer.reject(error)
          }
        } finally {
          finish(pendingRequest)
          for (let consumer of pendingRequest.consumers) release(consumer)
        }
      }

      function finish(pendingRequest: PendingRequest) {
        pendingRequest.finished = true
        pendingRequest.chunks = []
        pendingRequest.response = undefined
        if (pending.get(key) === pendingRequest) pending.delete(key)
      }
    },
  }
}

function getRequestKey(src: string, init: RequestInit): string {
  let url = new URL(src)
  url.hash = ''
  let headers = new Headers(init.headers)
  let target = headers.get('X-Remix-Target')
  headers.delete('X-Remix-Target')
  headers.delete('X-Remix-Prefetch')
  return JSON.stringify([
    url.href,
    target,
    [...headers].toSorted(([a], [b]) => a.localeCompare(b)),
    init.credentials ?? 'same-origin',
    init.mode ?? 'same-origin',
    init.cache ?? 'default',
    init.redirect ?? 'follow',
    init.referrer === 'about:client' ? undefined : init.referrer,
    init.referrerPolicy,
    init.integrity,
  ])
}

// Replacing a response body loses the fetch metadata needed for redirects and
// relative assets. Keep the source response's status, headers, URL, and
// redirect flag, and preserve them through `clone()`.
class FrameResponse extends Response {
  #url: string
  #redirected: boolean
  #type: ResponseType

  constructor(body: ReadableStream<Uint8Array> | null, source: Response) {
    super(body, {
      status: source.status,
      statusText: source.statusText,
      headers: source.headers,
    })
    this.#url = source.url
    this.#redirected = source.redirected
    this.#type = source.type
  }

  override get url() {
    return this.#url
  }

  override get redirected() {
    return this.#redirected
  }

  override get type() {
    return this.#type
  }

  override clone(): Response {
    return new FrameResponse(super.clone().body, this)
  }
}
