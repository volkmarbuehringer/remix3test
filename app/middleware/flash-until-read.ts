import { createContextKey, type Middleware } from 'remix/router'
import { Session } from 'remix/session'

import { FLASH_UNTIL_READ_PREFIX } from '../utils/flash.ts'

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
 * of the intended frame — never in the mutation response. Unrelated frames
 * never touch the key; `mergeSessionWrites` carries it through their saves and
 * keeps a newer value that arrives while an older one is being consumed.
 *
 * Keys identify one consuming frame (include the frame target and row id when
 * a row can appear in more than one frame). A message whose consumer never
 * renders stays in the session until that consumer next renders, so treat the
 * key as a mailbox, not a log.
 */
export const flashUntilReadContext = createContextKey<FlashUntilRead>()

export class FlashUntilRead {
  #session: Session

  constructor(session: Session) {
    this.#session = session
  }

  /**
   * Store a JSON-serializable message for the one frame that will read `key`.
   */
  set(key: string, value: unknown): void {
    this.#session.set(`${FLASH_UNTIL_READ_PREFIX}${key}`, value)
  }

  /** Read and consume the message for `key`, if one is waiting. */
  get(key: string): unknown {
    let storageKey = `${FLASH_UNTIL_READ_PREFIX}${key}`
    let value = this.#session.get(storageKey)
    if (value === undefined) return undefined
    this.#session.unset(storageKey)
    return value
  }
}

export function flashUntilRead(): Middleware<{
  key: typeof flashUntilReadContext
  value: FlashUntilRead
  property: 'flashUntilRead'
}> {
  return (context, next) => {
    let session = context.get(Session)
    if (session == null) {
      throw new Error('Expected session() middleware before flashUntilRead()')
    }

    context.set(flashUntilReadContext, new FlashUntilRead(session), {
      property: 'flashUntilRead',
    })
    return next()
  }
}
