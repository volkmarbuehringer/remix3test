import {
  clientEntry,
  css,
  ref,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
} from 'remix/component'

const hiddenHostStyle = css({ display: 'none' })

/**
 * Stateful controller for the sidebar list search enhancement.
 *
 * Constructed once in `ListsSearch` setup and passed directly to the hidden
 * host's `mix` prop. Listener batches, debounced submits, focus restoration,
 * and frame reload wiring are owned here; all DOM access stays in the
 * browser-only ref callback or the frame event handler.
 */
class ListsSearchController implements Mixable<HTMLElement> {
  readonly #handle: Handle
  #controllers: AbortController[] = []
  #timer: ReturnType<typeof setTimeout> | null = null
  /** Set by a submit from the focused search field; consumed after frame reload. */
  #restoreFocusAfterReload = false
  #frameReloadRegistered = false

  constructor(handle: Handle) {
    this.#handle = handle
  }

  [toMixin](): MixInput<HTMLElement> {
    return [hiddenHostStyle, ref<HTMLElement>(this.#bindHost)]
  }

  listenForFrameReloads(): void {
    // Frame reload events only fire in the browser. Register from a queued task
    // (guide 04 §"Server and browser work"), which is a no-op during SSR; the
    // client entry's `handle.signal` is a real AbortSignal here. Registering
    // once per entry (not once per host insertion) avoids duplicate listeners.
    this.#handle.queueTask(() => {
      if (this.#handle.signal.aborted || this.#frameReloadRegistered || !this.#handle.frame) return
      this.#frameReloadRegistered = true
      this.#handle.frame.addEventListener('reloadComplete', this.#wire, {
        signal: this.#handle.signal,
      })
    })
  }

  readonly #bindHost = (_element: HTMLElement, signal: AbortSignal): void => {
    if (typeof document === 'undefined') return
    // The { signal } listeners below are element-owned. Abort them when this
    // hidden mount node is removed (a frame swap disposes the entry) so a
    // pending debounce cannot submit a dead form, and the next entry installs
    // a fresh set (guide 05 §"DOM references, global events, and cleanup").
    signal.addEventListener('abort', this.#abortListeners, { once: true })
    this.#mount()
  }

  readonly #abortListeners = (): void => {
    this.#clearTimer()
    for (let ac of this.#controllers) ac.abort()
    this.#controllers = []
  }

  #clearTimer(): void {
    if (this.#timer !== null) {
      clearTimeout(this.#timer)
      this.#timer = null
    }
  }

  #mount(): void {
    this.#wire()
    let input = document.getElementById('lists-sidebar-search') as HTMLInputElement | null
    if (input && input.value.trim()) input.focus()
  }

  readonly #wire = (): void => {
    // The sidebar DOM can be reused or replaced by a frame reload; drop the
    // previous listeners first so a re-bind cannot stack them.
    this.#abortListeners()

    let input = document.getElementById('lists-sidebar-search') as HTMLInputElement | null
    let form = input?.closest('form') as HTMLFormElement | null
    if (!input || !form) return

    let ac = new AbortController()
    this.#controllers.push(ac)
    let submit = () => {
      this.#clearTimer()
      form.requestSubmit()
    }

    input.addEventListener(
      'input',
      () => {
        this.#clearTimer()
        this.#timer = setTimeout(() => {
          this.#timer = null
          submit()
        }, 400)
      },
      { signal: ac.signal },
    )

    input.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape') return
        // While the FilterAutocomplete popup is open, Escape belongs to the
        // combobox: it closes the popup and keeps the typed query. The event
        // may already be prevented or still carry aria-expanded=true until
        // the close render commits. Do not clear, submit, or let a pending
        // typing debounce fire after the popup closed.
        if (event.defaultPrevented || input.getAttribute('aria-expanded') === 'true') {
          this.#clearTimer()
          return
        }
        if (!input.value) return
        event.preventDefault()
        this.#clearTimer()
        input.value = ''
        submit()
      },
      { signal: ac.signal },
    )

    // FilterAutocomplete submits the form directly on option selection. Clear
    // any debounce from the preceding keystrokes so the pick is the only
    // submit, and remember focus so the frame swap can put the caret back.
    form.addEventListener(
      'submit',
      () => {
        this.#clearTimer()
        if (document.activeElement === input) this.#restoreFocusAfterReload = true
      },
      { signal: ac.signal },
    )

    // The server renders a clear-search link next to the submit button while
    // a filter is active. It navigates to the filter-free URL; the frame
    // re-renders the input with an empty defaultValue, but the browser keeps
    // the field's dirty value across the DOM update, so clear it first.
    form.querySelector('[data-lists-search-clear]')?.addEventListener(
      'click',
      () => {
        this.#clearTimer()
        input.value = ''
      },
      { signal: ac.signal },
    )

    // Sort/page-size selects live in the same GET form; a change is an
    // explicit navigation, so submit immediately (no debounce).
    for (let select of Array.from(
      document.querySelectorAll<HTMLSelectElement>('[data-lists-sidebar-select]'),
    )) {
      select.addEventListener(
        'change',
        () => {
          this.#clearTimer()
          submit()
        },
        { signal: ac.signal },
      )
    }

    // Hydration marker for e2e: the form is server-rendered, so only this
    // client-side attribute proves the change listeners are attached.
    form.setAttribute('data-lists-search-ready', 'true')

    if (this.#restoreFocusAfterReload) {
      this.#restoreFocusAfterReload = false
      input.focus({ preventScroll: true })
      let end = input.value.length
      input.setSelectionRange(end, end)
    }
  }
}

/**
 * Progressive enhancement for the sidebar list search.
 *
 * The search is a plain GET form targeting the lists-content frame (the browser
 * serializes `filter` and the hidden open-list `load` id into the URL), so it
 * works without JS and no longer builds URLs in the client. This entry drives
 * the interactive layer: debounced typing into a submit, and clear + resubmit
 * on Escape. The form is marked `data-rmx-reset-focus="manual"` (remix #11939);
 * when a submit originated in the field, the rebind on `reloadComplete` also
 * restores the caret to the replacement input so typing can continue. Initial
 * mount still focuses a field that arrives with a filter already set (e.g.
 * `?filter=...` or back/forward navigation), which is not a navigation.
 */
export const ListsSearch = clientEntry(
  import.meta.url + '#ListsSearch',
  function ListsSearch(handle: Handle) {
    let controller = new ListsSearchController(handle)
    controller.listenForFrameReloads()

    return () => <div mix={controller} />
  },
)
