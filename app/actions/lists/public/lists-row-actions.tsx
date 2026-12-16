import {
  clientEntry,
  css,
  ref,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
} from 'remix/component'

const TRIGGER_SELECTOR = '[data-list-menu-button]'
const MENU_SELECTOR = '[data-list-menu]'
/** Presence marker set once the deferred entry has wired its listeners. */
const ROW_ACTIONS_READY_ATTRIBUTE = 'data-lists-row-actions-ready'
const hiddenHostStyle = css({ display: 'none' })

type OpenMenu = {
  trigger: HTMLButtonElement
  menu: HTMLElement
}

/**
 * Stateful sidebar kebab-menu controller.
 *
 * Constructed once in `ListsRowActions` setup and passed directly to the
 * hidden host's `mix` prop. Open state, listener batches, document-level
 * dismissal, and focus fallback are owned here. The sidebar markup is
 * server-rendered and spliced in by the lists frame, so open/close state lives
 * in the DOM (data-list-menu-open + aria-expanded) instead of component state.
 */
class ListsRowActionsController implements Mixable<HTMLElement> {
  readonly #handle: Handle
  #controllers: AbortController[] = []
  #open: OpenMenu | null = null
  #frameReloadRegistered = false

  constructor(handle: Handle) {
    this.#handle = handle
  }

  [toMixin](): MixInput<HTMLElement> {
    return [hiddenHostStyle, ref<HTMLElement>(this.#bindHost)]
  }

  listenForFrameReloads(): void {
    // Register once per entry, not from `ref`: a re-inserted hidden host must
    // not stack duplicate `reloadComplete` listeners.
    this.#handle.queueTask(() => {
      if (this.#handle.signal.aborted || this.#frameReloadRegistered || !this.#handle.frame) return
      this.#frameReloadRegistered = true
      this.#handle.frame.addEventListener('reloadComplete', this.#onReloadComplete, {
        signal: this.#handle.signal,
      })
    })
  }

  readonly #bindHost = (element: HTMLElement, signal: AbortSignal): void => {
    if (typeof document === 'undefined') return
    signal.addEventListener('abort', this.#abortListeners, { once: true })
    this.#init()
    // Hydration signal for e2e: the trigger listeners attach with this
    // deferred client entry, so a click in the hydration gap (or right after a
    // frame swap) is a silent no-op. Tests wait for the marker before touching
    // a trigger instead of racing the entry.
    element.setAttribute(ROW_ACTIONS_READY_ATTRIBUTE, 'true')
  }

  readonly #onReloadComplete = (): void => {
    this.#init()
  }

  readonly #close = (restoreFocus: boolean): void => {
    let current = this.#open
    if (!current) return
    this.#open = null
    current.menu.removeAttribute('data-list-menu-open')
    current.trigger.setAttribute('aria-expanded', 'false')
    if (restoreFocus) current.trigger.focus()
  }

  // Every listener batch belongs to this entry. Aborting on disposal (not only
  // before the next `init`) keeps a torn-down entry from handling document
  // pointerdown/keydown/click after its rows are gone (guide 05 §"DOM
  // references, global events, and cleanup").
  readonly #abortListeners = (): void => {
    for (let ac of this.#controllers) ac.abort()
    this.#controllers = []
    this.#open = null
  }

  readonly #init = (): void => {
    this.#abortListeners()
    // A frame reload replaces the sidebar rows; drop any transient state from
    // the previous render instead of leaving a menu open on a detached row.
    this.#open = null
    for (let menu of Array.from(
      document.querySelectorAll<HTMLElement>(`${MENU_SELECTOR}[data-list-menu-open]`),
    )) {
      menu.removeAttribute('data-list-menu-open')
    }
    for (let trigger of Array.from(document.querySelectorAll<HTMLElement>(TRIGGER_SELECTOR))) {
      trigger.setAttribute('aria-expanded', 'false')
    }

    let rows = Array.from(document.querySelectorAll<HTMLElement>('[data-list-id]'))
    if (rows.length === 0) return

    let ac = new AbortController()
    this.#controllers.push(ac)

    for (let row of rows) {
      let trigger = row.querySelector<HTMLButtonElement>(TRIGGER_SELECTOR)
      let menu = row.querySelector<HTMLElement>(MENU_SELECTOR)
      if (!trigger || !menu) continue

      trigger.addEventListener(
        'click',
        () => {
          if (this.#open?.menu === menu) {
            this.#close(false)
            return
          }
          // Opening another row's menu closes the previous one without
          // stealing focus from the trigger the user just activated.
          this.#close(false)
          this.#open = { trigger, menu }
          menu.setAttribute('data-list-menu-open', '')
          trigger.setAttribute('aria-expanded', 'true')
          // Land keyboard users on an action instead of making them tab
          // through the row again.
          menu.querySelector<HTMLButtonElement>('button')?.focus()
        },
        { signal: ac.signal },
      )
    }

    document.addEventListener(
      'pointerdown',
      (e) => {
        if (!this.#open) return
        let target = e.target
        if (
          target instanceof Element &&
          (target.closest(TRIGGER_SELECTOR) || target.closest(MENU_SELECTOR))
        ) {
          return
        }
        this.#close(false)
      },
      { capture: true, signal: ac.signal },
    )

    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape' || !this.#open) return
        this.#close(true)
      },
      { signal: ac.signal },
    )

    // Close when an action is chosen. Capture phase is required: the rename
    // handler stops propagation in its own document-capture listener, which
    // would otherwise hide this click from a bubble-phase handler. Closing
    // does not steal focus from the rename input or the confirm dialog; the
    // queued fallback only fires when focus fell back to <body>.
    document.addEventListener(
      'click',
      (e) => {
        let current = this.#open
        if (!current) return
        let target = e.target
        if (!(target instanceof Element) || !target.closest(MENU_SELECTOR)) return
        let { trigger, menu } = current
        this.#close(false)
        // queueTask is drained by a component update, and this entry only
        // mutates DOM attributes while a menu is open — schedule the update
        // so the focus fallback actually runs after the menu is hidden.
        void this.#handle.update()
        this.#handle.queueTask((signal?: AbortSignal) => {
          if (this.#handle.signal.aborted || signal?.aborted || !trigger.isConnected) return
          let active = document.activeElement
          if (active === null || active === document.body || menu.contains(active)) {
            trigger.focus()
          }
        })
      },
      { capture: true, signal: ac.signal },
    )
  }
}

/**
 * Sidebar kebab-menu controller.
 *
 * The kebab stays visible at every width. Desktop rows reveal their action
 * group through CSS on hover/focus (see lists-layout.tsx); on touch and narrow
 * browsers this entry opens/closes the same group as an inline menu. The
 * sidebar markup is server-rendered and spliced in by the lists frame, so
 * open/close state lives in the DOM (data-list-menu-open + aria-expanded)
 * instead of component state.
 */
export const ListsRowActions = clientEntry(
  import.meta.url + '#ListsRowActions',
  function ListsRowActions(handle: Handle) {
    let controller = new ListsRowActionsController(handle)
    controller.listenForFrameReloads()

    return () => <div mix={controller} />
  },
)
