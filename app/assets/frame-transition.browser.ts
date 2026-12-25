import type { FrameCommit, ResolveFrameOptions } from 'remix/component'

import { clientEditTransitionType } from '../actions/client/public/client-edit-transition.ts'

import { frames, routes } from '../routes.ts'
import {
  ADMIN_LISTS_TRANSITION_NAME,
  ADMIN_LISTS_TRANSITION_SELECTOR,
  FRAME_PAGE_TRANSITION_CONTENT_SELECTOR,
  FRAME_PAGE_TRANSITION_DOCUMENT_SELECTOR,
  FRAME_PAGE_TRANSITION_NAME,
  FRAME_PAGE_TRANSITION_SELECTOR,
} from '../utils/frame-transition.ts'
import { prefersReducedMotion } from '../utils/motion.ts'

/**
 * Same-document View Transition around one admin lists frame commit.
 *
 * The admin lists grid and its edit/create panel are separate server renders of the
 * same route; a row click (or closing the panel) navigates the `admin-content` frame
 * with a URL whose `editing`/`creating` parameter toggles. That is the one flow worth
 * a transition: a page swap of the content region, not a hover warm, pagination,
 * filter, reload, or a form save (the URL's panel parameter does not change there).
 *
 * The runtime's commit hook (`defaultResolveFrame(..., { commit })`, remix #12249)
 * wraps rendering, so the snapshot pairs are taken from the old and new frame DOM.
 * `commitFrame()` is started at the top of `startViewTransition`'s update callback and
 * awaited so the new snapshot sees the rendered fragment; navigation itself never
 * waits for `finished` (the runtime only races the commit start).
 *
 * Only the marked region animates. The root snapshots are suppressed by a rule gated
 * on `html[data-frame-transition]` (`app/ui/document.tsx`), so the unchanged shell
 * (header, sidebar, page title outside the region) keeps painting instead of
 * cross-fading the whole viewport.
 */

type ViewTransitionLike = {
  ready: Promise<void>
  finished: Promise<void>
  skipTransition(): void
  /** Supported by modern engines; absent in older implementations. */
  types?: Set<string>
}

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void | Promise<void>) => ViewTransitionLike
}

const ADMIN_LISTS_PATH = routes.admin.lists.index.href()

/** True when this frame update swaps the admin lists grid ⇄ edit/create panel. */
export function shouldAnimateAdminListsPanel(
  options: Pick<ResolveFrameOptions, 'target' | 'navigationType' | 'from'> | undefined,
  to: string,
): boolean {
  if (!options?.navigationType || options.navigationType === 'reload') return false
  if (options.target !== frames.adminContent) return false

  let from = options.from?.url
  if (!from) return false
  if (!isAdminListsUrl(from) || !isAdminListsUrl(to)) return false

  return opensPanel(from) !== opensPanel(to)
}

/**
 * Builds the commit override for a frame navigation. Returns undefined for loads that
 * cannot animate (independent reloads, other frame targets), so the runtime keeps its
 * default commit and the response stays untouched.
 */
export function createAdminListsPanelCommit(
  options?: ResolveFrameOptions,
): FrameCommit | undefined {
  if (options?.target !== frames.adminContent) return undefined
  if (!options.navigationType || options.navigationType === 'reload') return undefined
  // Only a navigation that starts on the lists grid/panel can pair its region.
  // Checking the source URL here also lets the caller choose between this
  // commit and the client-edit commit before the destination response lands.
  if (!options.from?.url || !isAdminListsUrl(options.from.url)) return undefined

  return async (commitFrame, { to, signal }) => {
    if (!shouldAnimateAdminListsPanel(options, to)) {
      await commitFrame()
      return
    }
    await commitFrameWithViewTransition(commitFrame, signal)
  }
}

/**
 * Runs a scoped frame commit inside its own View Transition.
 *
 * Used for the admin-lists region swap, the client-edit type morph, and the
 * page-level sequential fade (target-specific naming happens in each caller).
 * Falls back to a plain commit on every platform guard and when the platform
 * refuses to start. The commit runs exactly once in each path.
 */
async function commitFrameWithNamedRegion(
  commitFrame: () => Promise<void>,
  signal: AbortSignal,
  applyName: () => boolean,
): Promise<void> {
  let viewTransitionDocument = document as ViewTransitionDocument

  if (
    typeof viewTransitionDocument.startViewTransition !== 'function' ||
    prefersReducedMotion() ||
    signal.aborted ||
    !applyName()
  ) {
    await commitFrame()
    return
  }

  let token = {}
  activeTransition = token
  document.documentElement.setAttribute('data-frame-transition', '')

  let started = false
  let transition: ViewTransitionLike
  try {
    transition = viewTransitionDocument.startViewTransition(async () => {
      started = true
      await commitFrame()
      // A new snapshot may contain re-created nodes (the panel replaces the grid
      // root), so the name has to be re-applied before the new capture.
      if (!signal.aborted) applyName()
    })
  } catch {
    // The platform refused to start before running the update callback (hidden
    // document, racing transition). Undo the names and commit normally.
    clearTransitionState(token)
    if (!started) await commitFrame()
    return
  }

  let skip = () => transition.skipTransition()
  signal.addEventListener('abort', skip, { once: true })
  // `ready` rejects when the transition is skipped; observe it so a superseded
  // navigation cannot surface as an unhandled rejection.
  void transition.ready.catch(() => {})

  try {
    await transition.finished
  } finally {
    signal.removeEventListener('abort', skip)
    clearTransitionState(token)
  }
}

/**
 * Runs the frame commit inside a scoped same-document transition.
 */
export async function commitFrameWithViewTransition(
  commitFrame: () => Promise<void>,
  signal: AbortSignal,
): Promise<void> {
  await commitFrameWithNamedRegion(commitFrame, signal, nameRegion)
}

/**
 * Runs the frame commit inside a page-level sequential fade.
 */
export async function commitFrameWithPageTransition(
  commitFrame: () => Promise<void>,
  signal: AbortSignal,
  target?: string,
): Promise<void> {
  await commitFrameWithNamedRegion(commitFrame, signal, () => namePageRegion(target))
}

const PAGE_CONTENT_TARGETS: ReadonlySet<string> = new Set([
  frames.adminContent,
  frames.listsContent,
])

type PageTransitionOptions = Pick<
  ResolveFrameOptions,
  'target' | 'navigationType' | 'from' | 'formData' | 'method'
>

function isPageTransitionTarget(target: string | undefined): boolean {
  return target === undefined || PAGE_CONTENT_TARGETS.has(target)
}

function isSameOriginUrl(value: string): URL | undefined {
  try {
    let url = new URL(value, window.location.href)
    return url.origin === window.location.origin ? url : undefined
  } catch {
    return undefined
  }
}

function isPageTransitionCandidate(
  options: PageTransitionOptions | undefined,
): options is PageTransitionOptions {
  return Boolean(
    options?.navigationType &&
    options.navigationType !== 'reload' &&
    options.formData === undefined &&
    (!options.method || options.method.toUpperCase() === 'GET') &&
    isPageTransitionTarget(options.target) &&
    options.from?.url,
  )
}

/**
 * True when a frame navigation swaps from one page path to another inside a
 * page-level content region. Query-only updates (pagination, filters, panel
 * toggles), form submissions, reloads, and nested subframes keep their
 * instant commit.
 */
export function shouldAnimatePageTransition(
  options: PageTransitionOptions | undefined,
  to: string,
): boolean {
  if (!isPageTransitionCandidate(options)) return false
  let fromUrl = isSameOriginUrl(options.from?.url ?? '')
  let toUrl = isSameOriginUrl(to)
  return fromUrl !== undefined && toUrl !== undefined && fromUrl.pathname !== toUrl.pathname
}

function isRedirectResponse(response: Response): boolean {
  return response.redirected || response.headers?.get('X-Remix-Redirect-To') != null
}

/**
 * Builds the commit override for a page-level frame navigation. The named
 * page marker is selected by target (`document` for the top-level shell,
 * `content` for the admin/lists frame shells) so the sidebar and header stay
 * live while only the page content fades sequentially.
 */
export function createPageTransitionCommit(options?: ResolveFrameOptions): FrameCommit | undefined {
  if (!isPageTransitionCandidate(options)) return undefined
  return async (commitFrame, { to, response, signal }) => {
    if (isRedirectResponse(response) || !shouldAnimatePageTransition(options, to)) {
      await commitFrame()
      return
    }
    await commitFrameWithPageTransition(commitFrame, signal, options.target)
  }
}

/**
 * Single commit policy for frame responses: specific transitions win, and
 * every other page-level navigation falls back to the sequential fade.
 */
export function createFrameCommit(options?: ResolveFrameOptions): FrameCommit | undefined {
  let panelCommit = createAdminListsPanelCommit(options)
  let clientCommit = createClientEditCommit(options)
  let pageCommit = createPageTransitionCommit(options)
  if (!panelCommit && !clientCommit && !pageCommit) return undefined

  return async (commitFrame, context) => {
    let { to, response, signal } = context
    if (panelCommit && shouldAnimateAdminListsPanel(options, to)) {
      await commitFrameWithViewTransition(commitFrame, signal)
      return
    }
    let from = options?.from?.url
    if (clientCommit && from) {
      let id = clientEditTransitionId(from, to)
      if (id !== undefined) {
        await commitFrameWithTypeTransition(commitFrame, signal, clientEditTransitionType(id))
        return
      }
    }
    if (pageCommit && !isRedirectResponse(response) && shouldAnimatePageTransition(options, to)) {
      await commitFrameWithPageTransition(commitFrame, signal, options?.target)
      return
    }
    await commitFrame()
  }
}

/**
 * Attaches the Client Lab's row ⇄ panel morph only when a navigation opens or
 * closes one row's edit panel. The destination is inspected inside the commit
 * callback, so the common admin-content load path pays only a function return.
 */
export function createClientEditCommit(options?: ResolveFrameOptions): FrameCommit | undefined {
  if (options?.target !== frames.adminContent) return undefined
  if (!options?.navigationType || options.navigationType === 'reload') return undefined
  let from = options.from?.url
  if (!from || !isClientListUrl(from)) return undefined

  return async (commitFrame, { to, signal }) => {
    let id = clientEditTransitionId(from, to)
    if (id === undefined) {
      await commitFrame()
      return
    }
    await commitFrameWithTypeTransition(commitFrame, signal, clientEditTransitionType(id))
  }
}

/** The row id whose grid cell ⇄ panel badge pair should morph, if any. */
export function clientEditTransitionId(from: string, to: string): number | undefined {
  let fromUrl = sameOriginClientListUrl(from)
  let toUrl = sameOriginClientListUrl(to)
  if (!fromUrl || !toUrl) return undefined

  let fromId = editingIdOf(fromUrl)
  let toId = editingIdOf(toUrl)
  if (fromId === toId) return undefined
  if (toId !== undefined) return fromId === undefined ? toId : undefined
  if (fromId !== undefined && !isCreating(toUrl)) return fromId
  return undefined
}

function sameOriginClientListUrl(value: string): URL | undefined {
  try {
    let url = new URL(value, window.location.href)
    return url.origin === window.location.origin &&
      url.pathname === routes.admin.clients.index.href()
      ? url
      : undefined
  } catch {
    return undefined
  }
}

function isClientListUrl(value: string): boolean {
  return sameOriginClientListUrl(value) !== undefined
}

function editingIdOf(url: URL): number | undefined {
  let raw = url.searchParams.get('editing')
  if (!raw || !/^\d+$/.test(raw)) return undefined
  let id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : undefined
}

function isCreating(url: URL): boolean {
  return url.searchParams.get('creating') === 'true'
}

/**
 * Runs a frame commit inside a type-scoped View Transition.
 *
 * The type is added before the browser captures snapshots, activating only the
 * matching item's CSS name rule while the root snapshots stay suppressed.
 * Browsers without transition-type support, reduced-motion users, aborts, and
 * refused starts all fall back to a plain commit exactly once.
 */
export async function commitFrameWithTypeTransition(
  commitFrame: () => Promise<void>,
  signal: AbortSignal,
  type: string,
): Promise<void> {
  let viewTransitionDocument = document as ViewTransitionDocument
  if (
    typeof viewTransitionDocument.startViewTransition !== 'function' ||
    !supportsViewTransitionTypes() ||
    prefersReducedMotion() ||
    signal.aborted
  ) {
    await commitFrame()
    return
  }

  let token = {}
  activeTransition = token
  document.documentElement.setAttribute('data-frame-transition', '')

  let started = false
  let transition: ViewTransitionLike
  try {
    transition = viewTransitionDocument.startViewTransition(async () => {
      started = true
      await commitFrame()
    })
  } catch {
    clearTransitionState(token)
    if (!started) await commitFrame()
    return
  }

  if (!transition.types) {
    // The feature probe passed but the implementation did not expose types.
    // Skip the animation; the update callback still commits the frame.
    transition.skipTransition()
    void transition.ready.catch(() => {})
    try {
      await transition.finished
    } finally {
      clearTransitionState(token)
    }
    return
  }
  transition.types.add(type)

  let skip = () => transition.skipTransition()
  signal.addEventListener('abort', skip, { once: true })
  void transition.ready.catch(() => {})
  try {
    await transition.finished
  } finally {
    signal.removeEventListener('abort', skip)
    clearTransitionState(token)
  }
}

function supportsViewTransitionTypes(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('selector(:active-view-transition-type(client-edit-1))')
  )
}

function isAdminListsUrl(value: string): boolean {
  try {
    let url = new URL(value, window.location.href)
    return url.origin === window.location.origin && url.pathname === ADMIN_LISTS_PATH
  } catch {
    return false
  }
}

function opensPanel(value: string): boolean {
  let url = new URL(value, window.location.href)
  return url.searchParams.has('editing') || url.searchParams.has('creating')
}

/**
 * Names the single marked region for the old capture. Returns false when the region is
 * missing or ambiguous (`view-transition-name` must be unique per document).
 */
function nameRegion(): boolean {
  let regions = document.querySelectorAll<HTMLElement>(ADMIN_LISTS_TRANSITION_SELECTOR)
  if (regions.length !== 1) return false
  regions[0]!.style.setProperty('view-transition-name', ADMIN_LISTS_TRANSITION_NAME)
  return true
}

/**
 * Names the page content region for the active target. Multiple nested markers
 * can exist (document shell + frame content); the innermost marker for unit
 * tests and the target-specific marker in production is selected.
 */
function namePageRegion(target: string | undefined): boolean {
  let selector =
    target === undefined
      ? FRAME_PAGE_TRANSITION_DOCUMENT_SELECTOR
      : FRAME_PAGE_TRANSITION_CONTENT_SELECTOR
  let regions = document.querySelectorAll<HTMLElement>(selector)
  let region = regions[regions.length - 1]
  if (!region) return false
  region.style.setProperty('view-transition-name', FRAME_PAGE_TRANSITION_NAME)
  return true
}

// The newest transition owns the region name. A rapid second navigation skips the
// previous transition; its `finished` handler must not clear the newer transition's
// name while that one still needs it for its snapshots.
let activeTransition: object | undefined

function clearTransitionState(token: object): void {
  if (activeTransition !== token) return
  activeTransition = undefined
  for (let region of document.querySelectorAll<HTMLElement>(ADMIN_LISTS_TRANSITION_SELECTOR)) {
    region.style.removeProperty('view-transition-name')
  }
  for (let region of document.querySelectorAll<HTMLElement>(FRAME_PAGE_TRANSITION_SELECTOR)) {
    region.style.removeProperty('view-transition-name')
  }
  document.documentElement.removeAttribute('data-frame-transition')
}
