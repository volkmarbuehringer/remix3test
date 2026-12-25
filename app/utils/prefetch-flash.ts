/**
 * Header marking a prefetched response whose pending session flash was preserved.
 *
 * A prefetch is a real GET through the session pipeline. Without a guard, the
 * save at the end of that speculative request consumes one-shot flash meant
 * for the navigation that follows. The server keeps the flash pending and sets
 * this header; the prefetch cache must then discard the response (and not warm
 * its assets) so the real navigation performs a fresh GET that renders and
 * consumes the flash.
 *
 * Kept in a browser-safe module so the server middleware and the browser
 * prefetch hook share the header name without pulling server code into the
 * client graph.
 */
export const PREFETCH_FLASH_HEADER = 'X-Remix-Prefetch-Flash'

export function hasPendingFlashMarker(response: Pick<Response, 'headers'>): boolean {
  return response.headers.get(PREFETCH_FLASH_HEADER) === 'true'
}
