/**
 * Generalized SSE (Server-Sent Events) infrastructure.
 *
 * Provides a typed channel factory for creating real-time push endpoints.
 * Any feature can create a channel, subscribe clients via SSE, and
 * broadcast typed events.
 *
 * @example
 * ```ts
 * const chatChannel = createChannel<{
 *   message: { id: number; text: string }
 *   typing: { userId: number }
 * }>()
 *
 * // In a controller action:
 * subscribe(context) {
 *   return chatChannel.subscribe(context.request)
 * }
 *
 * // Elsewhere (after a message is created):
 * chatChannel.broadcast('message', { id: 1, text: 'hello' })
 * ```
 */

import { SuperHeaders } from 'remix/headers'

import { recordSseConnection, recordSseRejection } from './metrics.ts'

// ── Types ──

interface ChannelOptions {
  /**
   * Heartbeat interval in milliseconds.
   * Set to `0` or `null` to disable heartbeats entirely.
   * @default 30_000
   */
  heartbeatMs?: number | null
  /**
   * Maximum live subscribers per key (only applies to keyed subscriptions).
   * @default 5
   */
  maxPerKey?: number
  /**
   * Maximum live subscribers on this channel, keyed and unscoped together.
   * @default 200
   */
  maxTotal?: number
}

interface Channel<EventMap extends Record<string, unknown>> {
  /**
   * Creates a complete SSE `Response` for the given request.
   *
   * Handles `ReadableStream` creation, initial `connected` event,
   * heartbeat interval, subscriber registration, and cleanup
   * on client disconnect or abort.
   *
   * An optional `key` scopes this subscriber: it only receives broadcasts
   * targeted at the same `key`. Omitting `key` group-subscribes the client
   * to unscoped (global) broadcasts.
   */
  subscribe(request: Request, key?: string): Response

  /**
   * Broadcasts an event to active subscribers.
   *
   * For events with `void` payload (e.g. `{ invalidate: void }`),
   * call without a data argument: `channel.broadcast('invalidate')`.
   *
   * An optional `key` targets only subscribers that subscribed with the same
   * `key`. Omitting `key` (or passing it as `undefined`) broadcasts to all
   * unscoped subscribers (matching the previous global behavior).
   */
  broadcast<E extends keyof EventMap>(
    event: E,
    data?: EventMap[E] extends void ? undefined : EventMap[E],
    key?: string,
  ): void
}

// ── Shutdown registry ──

/**
 * Every channel's shutdown closer, so a graceful server stop can end idle SSE
 * responses instead of waiting for the drain timeout. HMR restarts are quick
 * only if open streams from the old child end before the new child can start.
 */
const channelClosers = new Set<() => void>()

/**
 * Ends every live SSE response and clears its heartbeat timer. Connected
 * clients see the stream close and reconnect against the next server process.
 */
export function closeAllSseChannels(): void {
  for (let close of channelClosers) close()
}

// ── Channel factory ──

export function createChannel<EventMap extends Record<string, unknown>>(
  options?: ChannelOptions,
): Channel<EventMap> {
  let heartbeatMs = options?.heartbeatMs ?? 30_000
  let maxPerKey = options?.maxPerKey ?? 5
  let maxTotal = options?.maxTotal ?? 200
  // Scoped subscriber groups. A keyed subscription (e.g. a user id) is stored
  // under its `string` key; an unscoped subscription uses the GLOBAL sentinel.
  // A keyed broadcast reaches only its group; an unscoped broadcast reaches
  // the GLOBAL group, preserving the original broadcast-to-all behavior for
  // channels that never use keys (appointments, admin messages).
  let GLOBAL = Symbol('global') as symbol
  let subscribers = new Map<string | typeof GLOBAL, Set<ReadableStreamDefaultController>>()
  let heartbeats = new Map<ReadableStreamDefaultController, ReturnType<typeof setInterval>>()
  let live = 0

  function subscriberGroup(key: string | undefined): string | typeof GLOBAL {
    return key === undefined ? GLOBAL : key
  }

  /** Drops a subscriber from its group, keeping the live gauge honest. */
  function drop(
    group: string | typeof GLOBAL,
    set: Set<ReadableStreamDefaultController>,
    controller: ReadableStreamDefaultController,
  ) {
    if (!set.delete(controller)) return
    let keepAlive = heartbeats.get(controller)
    if (keepAlive !== undefined) {
      clearInterval(keepAlive)
      heartbeats.delete(controller)
    }
    live = Math.max(0, live - 1)
    recordSseConnection(-1)
    if (set.size === 0) subscribers.delete(group)
  }

  function removeSubscriber(key: string | undefined, controller: ReadableStreamDefaultController) {
    let group = subscriberGroup(key)
    let set = subscribers.get(group)
    if (set) drop(group, set, controller)
  }

  function subscribe(request: Request, key?: string): Response {
    // Caps are checked before allocating a stream: an authenticated client can
    // otherwise pin one controller (and one 30 s heartbeat timer) per request.
    // Keyless subscriptions are bounded by the channel total only — a single
    // global group capped at maxPerKey would lock out every admin but five.
    let groupSize = key === undefined ? 0 : (subscribers.get(key)?.size ?? 0)
    if ((key !== undefined && groupSize >= maxPerKey) || live >= maxTotal) {
      recordSseRejection()
      return tooManyConnections()
    }

    let controller: ReadableStreamDefaultController
    let keepAlive: ReturnType<typeof setInterval> | undefined

    let stream = new ReadableStream({
      start(enqueueController) {
        controller = enqueueController
        let group = subscriberGroup(key)
        let set = subscribers.get(group) ?? new Set()
        set.add(controller)
        subscribers.set(group, set)
        live++
        recordSseConnection(1)

        // Send initial connected event so the client knows the stream is live
        try {
          controller.enqueue(
            new TextEncoder().encode(
              `event: connected\ndata: ${JSON.stringify({ status: 'connected' })}\n\n`,
            ),
          )
        } catch {
          // Stream may already be closed — nothing to do
        }

        // Start heartbeat to keep the connection alive through proxies
        if (heartbeatMs && heartbeatMs > 0) {
          keepAlive = setInterval(() => {
            try {
              controller.enqueue(new TextEncoder().encode(`: heartbeat\n\n`))
            } catch {
              clearInterval(keepAlive)
              removeSubscriber(key, controller)
              try {
                controller.close()
              } catch {
                /* already closed */
              }
            }
          }, heartbeatMs)
          heartbeats.set(controller, keepAlive)
        }

        // Clean up when the client disconnects
        request.signal.addEventListener('abort', () => {
          clearInterval(keepAlive)
          removeSubscriber(key, controller)
          try {
            controller.close()
          } catch {
            /* already closed */
          }
        })
      },
      cancel() {
        clearInterval(keepAlive)
        removeSubscriber(key, controller)
      },
    })

    let headers = new SuperHeaders()
    headers.contentType = { mediaType: 'text/event-stream' }
    headers.cacheControl = { noCache: true, noStore: true }
    headers.connection = 'keep-alive'
    headers.set('X-Accel-Buffering', 'no')

    return new Response(stream, { headers })
  }

  function broadcast<E extends keyof EventMap>(
    event: E,
    data?: EventMap[E] extends void ? undefined : EventMap[E],
    key?: string,
  ): void {
    let payload = data === undefined ? {} : data
    let encoded = new TextEncoder().encode(
      `event: ${String(event)}\ndata: ${JSON.stringify(payload)}\n\n`,
    )

    // Broadcast only to the matching group: an unscoped broadcast reaches
    // unscoped (global) subscribers, never a keyed user's stream.
    let target = subscriberGroup(key)
    let groupSubscribers = subscribers.get(target)
    let groups: [string | typeof GLOBAL, Set<ReadableStreamDefaultController>][] = groupSubscribers
      ? [[target, groupSubscribers]]
      : []

    // Collect and drop dead subscribers during broadcast to avoid re-entrancy
    for (let [group, set] of groups) {
      let dead: ReadableStreamDefaultController[] = []
      for (let subscriber of set) {
        try {
          subscriber.enqueue(encoded)
        } catch {
          dead.push(subscriber)
        }
      }
      for (let subscriber of dead) drop(group, set, subscriber)
    }
  }

  function closeAll(): void {
    for (let set of subscribers.values()) {
      for (let controller of set) {
        let keepAlive = heartbeats.get(controller)
        if (keepAlive !== undefined) clearInterval(keepAlive)
        try {
          controller.close()
        } catch {
          /* already closed */
        }
        live = Math.max(0, live - 1)
        recordSseConnection(-1)
      }
    }
    subscribers.clear()
    heartbeats.clear()
  }

  channelClosers.add(closeAll)

  return { subscribe, broadcast }
}

/**
 * Refusal for a client over the channel's connection cap.
 *
 * `EventSource` ignores `Retry-After` and reconnects on its own schedule; the
 * point is that a retry costs one comparison instead of another live stream.
 */
function tooManyConnections(): Response {
  let headers = new SuperHeaders()
  headers.contentType = { mediaType: 'text/plain', charset: 'utf-8' }
  headers.cacheControl = { noStore: true }
  headers.set('Retry-After', '30')

  return new Response('Too many live connections. Close another tab and retry.\n', {
    status: 429,
    headers,
  })
}
