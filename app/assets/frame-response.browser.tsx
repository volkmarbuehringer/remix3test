import { defaultResolveFrame } from 'remix/component'
import type { FrameContent, ResolveFrameOptions } from 'remix/component'

import { routes } from '../routes.ts'
import { agentPrefillMap } from '../ui/agent-prefill-store.browser.ts'
import { ErrorCard, actionLinkCss } from './error-card.browser.tsx'
import { createFrameRequestManager } from './frame-request-manager.browser.ts'
import { createFrameCommit } from './frame-transition.browser.ts'

const frameRequestController = new AbortController()
const frameRequestManager = createFrameRequestManager(frameRequestController.signal)

/**
 * Drops pending coalesced frame requests without aborting the module-level
 * owner. Called on `pagehide`: a bfcache restore reuses this module, so the
 * manager must stay usable for the next navigation.
 */
export function invalidateFrameRequests(): void {
  frameRequestManager.invalidate()
}

/**
 * Stops coalesced frame requests when the app has hit its fatal-error path.
 * A normal frame navigation keeps its request alive while at least one
 * consumer still needs it (the manager owns that decision); this only tears
 * down the module-level owner.
 */
export function abortFrameRequests(reason?: unknown): void {
  frameRequestController.abort(reason ?? new DOMException('Frame requests aborted', 'AbortError'))
  frameRequestManager.invalidate()
}

/**
 * Whether a frame source may be resolved into this document.
 *
 * Frame HTML is trusted application content: it can select client-entry modules and
 * contribute import maps, styles, and nested frames to this document. Only same-origin
 * sources are resolved — mirroring the runtime's default `resolveFrame`, which fetches with
 * `mode: 'same-origin'` (remix #11849). Without this check a cross-origin source would be
 * fetched with same-origin credentials and injected as frame content.
 */
export function isSameOriginFrameSource(url: URL): boolean {
  return url.origin === window.location.origin
}

type FrameMode = 'navigate' | 'prefetch'

type FrameFetchResult =
  | { kind: 'response'; response: Response }
  | { kind: 'navigated' }
  | { kind: 'error-card'; content: FrameContent }

/**
 * What the app should do with a frame response.
 *
 * Kept separate from the side effects so the 4xx/5xx/401 policy is directly testable:
 * `window.location.assign` cannot be stubbed in a real browser test.
 */
type FrameOutcome =
  /** Render the response body inside the frame. */
  | { kind: 'render' }
  /** Do nothing; a real navigation must not happen (prefetch) or already bailed. */
  | { kind: 'navigated' }
  /** Leave the frame document for `url` (a redirect that crossed sections). */
  | { kind: 'document-navigation'; url: string }
  /** The frame target is unauthenticated; the document must go to the login page. */
  | { kind: 'login' }
  /** Show the reload recovery card (5xx / non-HTML body). */
  | { kind: 'recovery-card' }
  /** A 4xx with a non-HTML body is a routing mistake; report it and show the card. */
  | { kind: 'non-html-error' }

/**
 * Classifies a fetched frame response with the app's policy. Total over every response the
 * runtime can produce, including the ones `defaultResolveFrame` rejects before returning.
 */
export function classifyFrameResponse(
  response: Response,
  options?: { target?: string | undefined; mode?: FrameMode | undefined },
): FrameOutcome {
  let prefetching = options?.mode === 'prefetch'

  // A redirected response may contain document UI that is not valid for the requested subframe.
  // The server's frameRedirects() already follows the same-section destinations that render
  // a fragment, so a redirect still visible here crossed a section or left the in-frame set:
  // perform a document navigation instead of injecting the destination document into the frame.
  if (response.redirected && options?.target) {
    return prefetching ? { kind: 'navigated' } : { kind: 'document-navigation', url: response.url }
  }

  if (response.status === 401) {
    return prefetching ? { kind: 'navigated' } : { kind: 'login' }
  }

  if (prefetching) {
    // Only a response a real navigation would render may be warmed: never the recovery
    // card for a 5xx, a redirect, a login bounce, or a non-HTML body.
    return isRenderableFrameResponse(response) ? { kind: 'render' } : { kind: 'navigated' }
  }

  if (response.status >= 500) return { kind: 'recovery-card' }

  if (isRenderableFrameResponse(response)) return { kind: 'render' }

  // A 4xx with a non-HTML body is a routing mistake, not a validation re-render; a 2xx
  // that declares a non-HTML body (a download or API endpoint) is equally unreconcilable.
  return response.status < 500 ? { kind: 'non-html-error' } : { kind: 'recovery-card' }
}

function isRenderableFrameResponse(response: Response): boolean {
  // 5xx is a genuine server error: its body is never a reusable fragment, even when
  // the server declares HTML for it.
  if (response.status >= 500) return false

  let contentType = response.headers?.get('Content-Type')
  let isHtml = contentType != null && contentType.toLowerCase().includes('text/html')

  // A 2xx frame target that omits Content-Type stays allowed so header-less responses
  // (tests, hand-built fragments) keep working. A non-2xx body must declare HTML:
  // a form validation re-render (400) or a not-found page (404) is an intended
  // fragment, while a JSON/plain-text error body is not.
  return response.ok ? contentType == null || isHtml : isHtml
}

/**
 * Fetches a frame source for a real navigation and classifies the outcome.
 *
 * Request construction (method, form encoding, `Accept`, `X-Remix-Frame`,
 * `X-Remix-Target`, `Content-Type`, `same-origin`) is delegated to the runtime's
 * `defaultResolveFrame` (remix #12249/#11938). The `fetch` override keeps the app-only
 * policy: the one-shot `X-Agent-Prefill` payload and `cache: 'no-store'`.
 *
 * `defaultResolveFrame` rejects every `5xx` and every non-HTML `3xx`/`4xx` with a plain
 * `Error` before returning the response, so those outcomes are reclassified here from the
 * response captured by the override.
 */
async function fetchFrameResponse(
  url: URL,
  options?: ResolveFrameOptions,
): Promise<FrameFetchResult> {
  if (!isSameOriginFrameSource(url)) {
    // Cross-origin sources fall back to document navigation, matching the runtime's
    // behavior for invalid/cross-origin frame navigation sources. Never fetched.
    window.location.assign(url.href)
    return { kind: 'navigated' }
  }

  let prefillKey = url.pathname + url.search
  let prefill = agentPrefillMap.get(prefillKey)
  let prefillHeader = prefill ? encodeAgentPrefill(prefill) : undefined

  // `defaultResolveFrame` validates the response *after* the fetch override returns,
  // so a rejected response can only be classified by keeping a reference to it.
  let fetched: Response | undefined
  let response: Response
  // The commit override is keyed by the returned response identity; it must be
  // attached before classification returns that same object.
  let commit = createFrameCommit(options)
  try {
    response = await defaultResolveFrame(url.href, options, {
      async fetch(fetchUrl, init) {
        let headers = new Headers(init.headers)
        if (prefillHeader !== undefined) headers.set('X-Agent-Prefill', prefillHeader)
        // Two frames navigating to the same source and target share one SSR
        // request; each caller still receives its own unconsumed body. A
        // mutation clears pending entries inside the manager.
        let result = await frameRequestManager.fetch(fetchUrl, {
          ...init,
          headers,
          cache: 'no-store',
        })
        fetched = result
        return result
      },
      ...(commit ? { commit } : {}),
    })
  } catch (error) {
    // A network/abort failure has no response to classify — surface it like the
    // previous hand-rolled resolver did, so the runtime's error channel reports it.
    if (!fetched) throw error
    response = fetched
  }

  // The prefill is one-shot for a real navigation. A warmed copy is claimed (and the
  // entry deleted) by the entry resolver; an accepted navigation consumes it here.
  if (prefill && response.ok) {
    agentPrefillMap.delete(prefillKey)
  }

  let outcome = classifyFrameResponse(response, { target: options?.target })
  if (outcome.kind !== 'render') {
    // The response body will not be reconciled into a frame. Release it before
    // replacing the response with a recovery card, login bail, or document
    // navigation (guide 14 §"Handle frame-resolution failures" cancels a 401
    // body before returning replacement content).
    await cancelUnusedFrameBody(response)
  }

  let result: FrameFetchResult
  switch (outcome.kind) {
    case 'render':
      result = { kind: 'response', response }
      break
    case 'document-navigation':
      window.location.assign(outcome.url)
      result = { kind: 'navigated' }
      break
    case 'login':
      window.location.assign(routes.auth.login.index.href())
      result = { kind: 'navigated' }
      break
    case 'navigated':
      result = { kind: 'navigated' }
      break
    case 'non-html-error':
      result = nonHtmlFrameError(url, response)
      break
    case 'recovery-card':
      reportRecoveryCard(url, response)
      result = { kind: 'error-card', content: recoveryCard() }
      break
  }
  return result
}

function cancelBodyOnAbort(response: Response, signal: AbortSignal | undefined): void {
  let body = response.body
  if (!signal || !body) return
  let cancel = () => {
    void body.cancel(signal.reason).catch(() => {
      // The body is already consumed, locked, or cancelled.
    })
  }
  if (signal.aborted) {
    cancel()
    return
  }
  signal.addEventListener('abort', cancel, { once: true })
}

/**
 * Releases a response body the resolver is about to discard. Cancellation is
 * best-effort: an already locked/cancelled stream must not turn a frame policy
 * decision into a fatal error.
 */
async function cancelUnusedFrameBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  } catch {
    // The stream was already consumed, cancelled, or errored.
  }
}

/**
 * Reports a 5xx frame failure before the bounded card replaces the slot.
 *
 * The guide's default resolver rejects server errors to the runtime `error` event, but this
 * app's error event is a fatal-page policy (it disposes the whole runtime), so a failing frame
 * must not take the surrounding page down. Reporting through `console.error` keeps the failure
 * visible — the card only covers the one region — without turning it into a document-level fatal.
 */
function reportRecoveryCard(url: URL, response: Response): void {
  console.error(
    `[frame] ${response.status} ${url.pathname} failed; showing the reload card` +
      (response.statusText ? ` (${response.statusText})` : ''),
  )
}

function nonHtmlFrameError(url: URL, response: Response): FrameFetchResult {
  console.error(
    `[frame] ${response.status} ${url.pathname} returned a non-HTML body (` +
      `${response.headers?.get('Content-Type') ?? 'no content type'})`,
  )
  return { kind: 'error-card', content: recoveryCard() }
}

function recoveryCard(): FrameContent {
  return (
    <ErrorCard
      eyebrow="Unexpected Error"
      title="Reload required"
      message="An unexpected error occurred. Please reload the page to try again."
      action={
        <a data-rmx-document href={window.location.href} mix={actionLinkCss}>
          Reload
        </a>
      }
    />
  )
}

export async function resolveFrameResponse(
  url: URL,
  options?: ResolveFrameOptions,
): Promise<FrameContent | Response> {
  let result = await fetchFrameResponse(url, options)
  if (result.kind === 'response') return result.response
  if (result.kind === 'error-card') return result.content
  return new Promise<never>(() => {})
}

/**
 * Attaches the navigation's frame commit to a cached prefetch response without
 * fetching it again. `defaultResolveFrame` returns the cached body unconsumed
 * when its fetch override resolves it, so streaming and rendering stay intact.
 */
export async function attachFrameCommitToCachedResponse(
  response: Response,
  url: URL,
  options?: ResolveFrameOptions,
): Promise<Response> {
  // A cached response has no live fetch consumer whose abort tears the body
  // down. Bind it to the navigation signal explicitly so a superseded or
  // disposed navigation cannot leave the warmed stream unread (guide 14
  // §"Handle frame-resolution failures" / §"Cancel browser work").
  cancelBodyOnAbort(response, options?.signal)

  let commit = createFrameCommit(options)
  if (!commit) return response
  return defaultResolveFrame(url.href, options, {
    fetch: () => Promise.resolve(response),
    commit,
  })
}

/**
 * Encodes the one-shot agent prefill for the `X-Agent-Prefill` request header.
 * The server decodes the same base64 JSON (`app/utils/agent-prefill.ts`).
 */
export function encodeAgentPrefill(prefill: Record<string, string>): string {
  let encoded = new TextEncoder().encode(JSON.stringify(prefill))
  let binary = String.fromCharCode(...new Uint8Array(encoded))
  return btoa(binary)
}
