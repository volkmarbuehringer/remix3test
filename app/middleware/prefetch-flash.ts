import type { Middleware } from 'remix/router'
import { Session } from 'remix/session'

import { FLASH_KEYS } from '../utils/flash.ts'
import { PREFETCH_FLASH_HEADER } from '../utils/prefetch-flash.ts'
import { preserveSessionFlash } from '../utils/session-storage-merge.ts'

/**
 * Keep one-shot session flash pending across a speculative prefetch GET.
 *
 * A prefetch is a real request through `session()`: the session save at the
 * end of that request consumes whatever flash was pending for the next
 * navigation. That is fine when the warmed response is claimed (it renders the
 * flash and is single-use), but a hover/focus or viewport prefetch of a
 * different page, or a prefetch racing a POST → 303 → GET redirect, would eat
 * the message before the intended response renders it.
 *
 * For prefetch requests that find pending flash this middleware
 *   1. marks the session so `mergeSessionWrites` persists the flash instead of
 *      clearing it (a concurrent newer flash still wins), and
 *   2. marks the response with `X-Remix-Prefetch-Flash: true` so the browser
 *      prefetch cache discards it and the real navigation fetches fresh HTML
 *      that renders and consumes the message.
 *
 * Mirrors the record-store demo's rule to leave Login out of prefetch because
 * rendering it consumes session flash, enforced for every prefetched route.
 * Addressed `flashUntilRead` messages are preserved by their own middleware
 * (which marks the response with the same header when a prefetched consumer
 * read a waiting message), so a grid can prefetch its own GET path safely.
 */
export function preserveFlashOnPrefetch(): Middleware {
  return async (context, next) => {
    let isPrefetch =
      context.request.method === 'GET' && context.request.headers.get('X-Remix-Prefetch') === 'true'
    if (!isPrefetch) return next()

    let session = context.get(Session)
    if (session == null) {
      throw new Error('Expected session() middleware before preserveFlashOnPrefetch()')
    }
    if (!FLASH_KEYS.some((key) => session.get(key) !== undefined)) return next()

    preserveSessionFlash(session)
    let response = await next()

    let headers = new Headers(response.headers)
    headers.set(PREFETCH_FLASH_HEADER, 'true')
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }
}
