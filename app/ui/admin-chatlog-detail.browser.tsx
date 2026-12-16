import {
  clientEntry,
  css,
  ref,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
} from 'remix/component'
import { frames } from '../routes.ts'
import { prefersReducedMotion } from '../utils/motion.ts'

/**
 * Master–detail behaviour for /admin/chatlog.
 *
 * The page always renders the conversation list and a transcript pane. Picking
 * a row loads that thread into the nested `admin-chatlog-detail` frame, so the
 * list — its page, its scroll position, its other entries — never goes away.
 * Before this, the transcript replaced the outer `admin-content` frame and the
 * whole list (plus the page the user was on) was lost on every open.
 *
 * The server render owns the layout contract (`data-chatlog-detail-open` drives
 * the two-column CSS, `?detail=` opens a pane on a fresh document). This entry
 * adds what the server cannot do across frame swap cycles:
 *
 * 1. In-frame transcript loading. Frame navigations come from here rather than
 *    from `data-rmx-target` on the row links, so the pane layout, the history
 *    entry and the focus handling stay in one place. A `data-rmx-target` on the
 *    link would race this: the runtime resolves the target once per click and
 *    falls back to the top frame when the nested frame is not registered yet,
 *    which replaces the list with the transcript again.
 * 2. Persistence across frame reloads. Delete redirects and SSE invalidations
 *    reload the whole admin content frame, which would otherwise collapse an
 *    open transcript. The open thread id — not the URL, which is the list route
 *    — is remembered in sessionStorage and restored on the next render.
 * 3. Focus management. Opening a transcript moves focus into the pane once the
 *    frame settles; dismissing it returns focus to the row that opened it.
 *
 * Progressive enhancement: the row links keep a working `href` to the fragment
 * page, so without JS a transcript still opens (as its own page).
 */

const OPEN_KEY = 'admin-chatlog-detail-open'
const DETAIL_FRAME = frames.adminChatlogDetail
const PAGE_SELECTOR = '[data-chatlog-page]'
const PANE_SELECTOR = '[data-chatlog-detail-panel]'
const OPEN_SELECTOR = '[data-chatlog-master-detail], ' + PANE_SELECTOR
const hiddenHostStyle = css({ display: 'none' })

interface PaneWatch {
  observer: MutationObserver | undefined
  pane: HTMLElement | undefined
}

/**
 * Stateful controller for the chatlog master–detail behavior.
 *
 * Constructed once in `AdminChatlogDetail` setup and passed directly to the
 * hidden host's `mix` prop. Owns remembered-selection restoration, pane
 * watching, delegated click handling, focus/missing-thread handling, and
 * cleanup.
 */
class AdminChatlogDetailController implements Mixable<HTMLElement> {
  readonly #handle: Handle
  #paneWatch: PaneWatch = { observer: undefined, pane: undefined }

  constructor(handle: Handle) {
    this.#handle = handle
    this.#handle.signal.addEventListener('abort', this.#disconnectPaneWatch, { once: true })
  }

  [toMixin](): MixInput<HTMLElement> {
    return [hiddenHostStyle, ref<HTMLElement>(this.#bindHost)]
  }

  start(): void {
    this.#handle.queueTask(() => {
      if (this.#handle.signal.aborted) return
      // ── Restore the remembered transcript after a frame reload ──────────
      void this.#restoreSelection()

      // Focus and missing-thread handling run off the pane DOM, which survives
      // the frame handle being replaced across a parent frame reload.
      this.#watchPaneSettled(this.#handle.signal)
    })
  }

  readonly #bindHost = (_element: HTMLElement, signal: AbortSignal): void => {
    if (typeof document === 'undefined') return

    // ── One delegated click listener per entry ───────────────────────────
    //
    // The ref signal removes it when the hidden host is removed (a parent
    // frame reload disposes this entry); the replacement entry installs its
    // own listener bound to its own handle, instead of a module-scoped
    // listener outliving the handle it captured (guide 05 §"DOM references,
    // global events, and cleanup").
    document.addEventListener('click', this.#handleDocumentClick, { signal })
  }

  readonly #disconnectPaneWatch = (): void => {
    this.#paneWatch.observer?.disconnect()
    this.#paneWatch.observer = undefined
    this.#paneWatch.pane = undefined
  }

  /** Read the remembered thread id, tolerating disabled/unavailable storage. */
  #readOpenId(): string {
    try {
      return sessionStorage.getItem(OPEN_KEY) ?? ''
    } catch {
      return ''
    }
  }

  #rememberOpenId(id: string): void {
    try {
      if (id) sessionStorage.setItem(OPEN_KEY, id)
      else sessionStorage.removeItem(OPEN_KEY)
    } catch {
      /* storage unavailable */
    }
  }

  #rowLink(id: string): HTMLAnchorElement | null {
    if (!id) return null
    return document.querySelector<HTMLAnchorElement>(`a[data-chatlog-open="${CSS.escape(id)}"]`)
  }

  #detailFrame() {
    return this.#handle.frames.get(DETAIL_FRAME)
  }

  /** Applies the open/closed layout state. `id === ''` collapses the pane. */
  #setOpenState(id: string): void {
    let page = document.querySelector<HTMLElement>(PAGE_SELECTOR)
    if (!page) return

    let row = this.#rowLink(id)
    let open = id !== ''
    page.setAttribute('data-open-id', open ? id : '')

    for (let el of document.querySelectorAll<HTMLElement>(OPEN_SELECTOR)) {
      el.setAttribute('data-chatlog-detail-open', String(open))
    }
    for (let active of document.querySelectorAll('[data-chatlog-row-active]')) {
      active.removeAttribute('data-chatlog-row-active')
    }
    if (open && row) {
      row.closest('tr')?.setAttribute('data-chatlog-row-active', 'true')
    }
  }

  #collapsePane(returnId: string): void {
    this.#rememberOpenId('')
    this.#setOpenState('')
    this.#rowLink(returnId)?.focus()
  }

  #focusDetailPane(): void {
    let pane = document.querySelector<HTMLElement>(PANE_SELECTOR)
    if (!pane || pane.getAttribute('data-chatlog-detail-open') !== 'true') return
    pane.focus({ preventScroll: true })
    pane.scrollIntoView({
      block: 'start',
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    })
  }

  /** Whether the transcript currently rendered in the pane is readable. */
  #paneIsMissing(): boolean {
    return (
      document
        .querySelector<HTMLElement>('[data-chatlog-detail="true"]')
        ?.getAttribute('data-chatlog-missing') === 'true'
    )
  }

  #paneIsOpen(): boolean {
    return (
      document
        .querySelector<HTMLElement>(PANE_SELECTOR)
        ?.getAttribute('data-chatlog-detail-open') === 'true'
    )
  }

  /** The pane's rendered content — empty until a transcript lands. */
  #paneHtml(): string {
    return document.querySelector<HTMLElement>('[data-chatlog-detail="true"]')?.innerHTML ?? ''
  }

  /**
   * The server-selected thread, when this document was rendered with `?detail=`.
   *
   * The page carries it as a data attribute because a deep link has no
   * sessionStorage entry yet, and the lazy pane's frame may not have loaded the
   * close link the entry could otherwise read the id from.
   */
  #serverSelectedId(): string {
    return (
      document
        .querySelector<HTMLElement>(PAGE_SELECTOR)
        ?.getAttribute('data-chatlog-selected-id') ?? ''
    )
  }

  /**
   * Re-opens the remembered transcript after a frame reload.
   *
   * The server only renders a transcript when the request carried `?detail=`, so
   * after a delete redirect or an SSE invalidate the pane comes back collapsed.
   * The selection is restored here as a frame reload — never a page one.
   *
   * A `?detail=` document is the other direction: the server opens the pane, so
   * that explicit selection overrides (and refreshes) the remembered one instead
   * of being collapsed on hydration.
   *
   * The settle check runs once the reload commits rather than from the mutation
   * observer: a pane already showing the same "not found" fragment (the remembered
   * thread was deleted) produces no DOM mutation at all, so the observer would
   * never fire and the dead transcript would stay open.
   */
  async #restoreSelection(): Promise<void> {
    let frame = this.#detailFrame()
    let remembered = this.#readOpenId()
    let serverSelected = this.#serverSelectedId()
    if (serverSelected) {
      remembered = serverSelected
      this.#rememberOpenId(serverSelected)
    }

    this.#setOpenState(remembered)
    if (!remembered || !frame) return

    let href = this.#rowLink(remembered)?.getAttribute('href')
    if (!href || href === frame.src) {
      // Already pointed at the remembered thread (a fresh `?detail=` document).
      this.#settleDetailFrame(false)
      return
    }

    try {
      await frame.reload({ src: href })
    } catch {
      /* the pane keeps its previous content on failure */
    }
    if (this.#handle.signal.aborted) return
    this.#settleDetailFrame(true)
  }

  /**
   * Runs after every transcript load.
   *
   * A thread that no longer exists resolves to the "missing" fragment rather than
   * to a failed request, so the pane marker is the only reliable way to notice it.
   * Dropping the remembered id keeps the next frame reload from re-opening a
   * conversation that is gone.
   */
  #settleDetailFrame(contentChanged: boolean): void {
    if (this.#paneIsMissing()) {
      if (this.#paneIsOpen()) this.#collapsePane('')
      return
    }
    if (contentChanged) this.#focusDetailPane()
  }

  /**
   * Watches the pane for settled frame loads.
   *
   * Listening on the frame handle alone is not enough: the handle resolved at
   * setup can be replaced by the time a transcript lands (the frame re-registers
   * across the hydration that follows a parent frame reload) and then its events
   * never fire. A mutation observer follows the DOM that actually changes.
   *
   * The watch belongs to the entry instance: the observer is disconnected from
   * `handle.signal` when the entry is disposed, so a parent frame reload cannot
   * leave an observer owned by a dead handle behind.
   */
  #watchPaneSettled(signal: AbortSignal): void {
    let pane = document.querySelector<HTMLElement>(PANE_SELECTOR)
    if (!pane) return
    // The pane element is recreated by a parent frame reload. An observer left on
    // the detached old node would silently stop reporting.
    if (this.#paneWatch.observer && this.#paneWatch.pane?.isConnected) return
    this.#paneWatch.observer?.disconnect()
    this.#paneWatch.pane = pane

    let previousHtml = this.#paneHtml()
    let settleScheduled = false
    this.#paneWatch.observer = new MutationObserver(() => {
      if (settleScheduled) return
      settleScheduled = true
      // Frame content is applied through several mutations; judge the settled DOM.
      queueMicrotask(() => {
        settleScheduled = false
        if (signal.aborted) return
        // The missing/collapse check runs on every batch: a repeated load of the
        // same "not found" fragment produces no DOM change but still has to be
        // noticed. Focus only moves when new content actually landed.
        let changed = this.#paneHtml() !== previousHtml
        previousHtml = this.#paneHtml()
        this.#settleDetailFrame(changed)
      })
    })
    this.#paneWatch.observer.observe(pane, {
      childList: true,
      subtree: true,
      characterData: true,
    })
  }

  readonly #handleDocumentClick = (event: MouseEvent): void => {
    // A handler closer to the target already dealt with this click.
    if (event.defaultPrevented) return
    let target = event.target as HTMLElement | null

    // Dismiss the transcript without leaving the list. The href stays as
    // the no-JS fallback, so the client path must cancel it explicitly —
    // otherwise the runtime refetches the list and steals the focus the
    // collapse just restored.
    let close = target?.closest<HTMLElement>('[data-chatlog-close]')
    if (close) {
      event.preventDefault()
      event.stopPropagation()
      this.#collapsePane(close.getAttribute('data-chatlog-return') ?? '')
      return
    }

    let link = target?.closest<HTMLAnchorElement>('a[data-chatlog-open]')
    let id = link?.getAttribute('data-chatlog-open') ?? ''
    if (!link || !id) return

    let current = this.#detailFrame()
    let href = link.getAttribute('href') ?? ''
    if (!current || !href) return

    // Load the transcript into the pane instead of the outer frame.
    event.preventDefault()
    event.stopPropagation()
    current.reload({ src: href }).catch(() => {
      /* the pane keeps its previous content on failure */
    })
    this.#setOpenState(id)
    this.#rememberOpenId(id)
  }
}

export const AdminChatlogDetail = clientEntry(
  import.meta.url + '#AdminChatlogDetail',
  function AdminChatlogDetail(handle: Handle) {
    let controller = new AdminChatlogDetailController(handle)
    controller.start()

    return () => <div mix={controller} data-chatlog-detail-entry="true" />
  },
)
