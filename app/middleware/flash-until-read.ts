import { createContextKey, type Middleware } from 'remix/router'
import { Session } from 'remix/session'

import { FLASH_UNTIL_READ_PREFIX } from '../utils/flash.ts'
import { PREFETCH_FLASH_HEADER } from '../utils/prefetch-flash.ts'

/**
 * Session-backed one-shot messages addressed to one frame consumer.
 *
 * Ordinary broadcast flash is consumed by whichever sibling frame response
 * renders/saves first, so a message meant for one specific frame (e.g. one
 * row's action button) can vanish or appear in the wrong place. Values written
 * here are stored as ordinary session values under a consumer-chosen key and
 * are cleared only by the consumer that reads that key:
 *
 *   writer:   context.flashUntilRead.set(`user-status:${id}`, error)
 *   consumer: let error = context.flashUntilRead.get(`user-status:${id}`)
 *
 * `get()` consumes the value (`unset`), so call it only in the GET render path
 * of the intended frame — never in the mutation response. A speculative
 * prefetch GET (`X-Remix-Prefetch: true`) is read without consuming: the
 * middleware marks that response `X-Remix-Prefetch-Flash` so the client cache
 * discards it and the real navigation performs the consuming fetch.
 * Unrelated frames never touch the key; `mergeSessionWrites` carries it through
 * their saves and keeps a newer value that arrives while an older one is being
 * consumed.
 *
 * Keys identify one consuming frame (include the frame target and row id when
 * a row can appear in more than one frame). A message whose consumer never
 * renders stays in the session until that consumer next renders, so treat the
 * key as a mailbox, not a log.
 */
export const flashUntilReadContext = createContextKey<FlashUntilRead>()

type FlashUntilReadOptions = {
  /**
   * A speculative prefetch must not consume its addressed message: its
   * rendered response is discarded client-side, so the real navigation still
   * has to perform a fresh GET that consumes it.
   */
  preserve?: boolean
}

export class FlashUntilRead {
  #session: Session
  #preserve: boolean
  #preservedRead = false

  constructor(session: Session, options: FlashUntilReadOptions = {}) {
    this.#session = session
    this.#preserve = options.preserve === true
  }

  /**
   * Store a JSON-serializable message for the one frame that will read `key`.
   */
  set(key: string, value: unknown): void {
    this.#session.set(`${FLASH_UNTIL_READ_PREFIX}${key}`, value)
  }

  /**
   * Read and consume the message for `key`, if one is waiting. A preserved
   * prefetch reader returns the message without consuming it.
   */
  get(key: string): unknown {
    let storageKey = `${FLASH_UNTIL_READ_PREFIX}${key}`
    let value = this.#session.get(storageKey)
    if (value === undefined) return undefined
    if (this.#preserve) {
      this.#preservedRead = true
    } else {
      this.#session.unset(storageKey)
    }
    return value
  }

  /** Whether a preserved prefetch lookup found a waiting message. */
  get preservedRead(): boolean {
    return this.#preservedRead
  }
}

export function flashUntilRead(): Middleware<{
  key: typeof flashUntilReadContext
  value: FlashUntilRead
  property: 'flashUntilRead'
}> {
  return async (context, next) => {
    let session = context.get(Session)
    if (session == null) {
      throw new Error('Expected session() middleware before flashUntilRead()')
    }

    let isPrefetch =
      context.request.method === 'GET' && context.request.headers.get('X-Remix-Prefetch') === 'true'
    let reader = new FlashUntilRead(session, { preserve: isPrefetch })
    context.set(flashUntilReadContext, reader, {
      property: 'flashUntilRead',
    })

    let response = await next()
    if (!isPrefetch || !reader.preservedRead) return response

    // The prefetched fragment rendered an addressed message that stayed
    // pending. Mark it like preserved broadcast flash so the browser cache
    // discards it and the real navigation fetches fresh HTML that consumes it.
    let headers = new Headers(response.headers)
    headers.set(PREFETCH_FLASH_HEADER, 'true')
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }
}
