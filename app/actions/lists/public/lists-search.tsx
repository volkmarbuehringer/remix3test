import { clientEntry, css, ref, type Handle } from 'remix/component'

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
    let controllers: AbortController[] = []
    /** Set by a submit from the focused search field; consumed after frame reload. */
    let restoreFocusAfterReload = false

    function wire() {
      // The sidebar DOM can be reused or replaced by a frame reload; drop the
      // previous listeners first so a re-bind cannot stack them.
      for (let ac of controllers) ac.abort()
      controllers = []

      let input = document.getElementById('lists-sidebar-search') as HTMLInputElement | null
      let form = input?.closest('form') as HTMLFormElement | null
      if (!input || !form) return

      let ac = new AbortController()
      controllers.push(ac)
      let timer: ReturnType<typeof setTimeout> | null = null
      let submit = () => {
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
        form.requestSubmit()
      }

      input.addEventListener(
        'input',
        () => {
          if (timer) clearTimeout(timer)
          timer = setTimeout(() => {
            timer = null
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
            if (timer) {
              clearTimeout(timer)
              timer = null
            }
            return
          }
          if (!input.value) return
          event.preventDefault()
          if (timer) {
            clearTimeout(timer)
            timer = null
          }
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
          if (timer) {
            clearTimeout(timer)
            timer = null
          }
          if (document.activeElement === input) restoreFocusAfterReload = true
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
          if (timer) {
            clearTimeout(timer)
            timer = null
          }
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
            if (timer) {
              clearTimeout(timer)
              timer = null
            }
            submit()
          },
          { signal: ac.signal },
        )
      }

      ac.signal.addEventListener('abort', () => {
        if (timer) clearTimeout(timer)
      })

      // Hydration marker for e2e: the form is server-rendered, so only this
      // client-side attribute proves the change listeners are attached.
      form.setAttribute('data-lists-search-ready', 'true')

      if (restoreFocusAfterReload) {
        restoreFocusAfterReload = false
        input.focus({ preventScroll: true })
        let end = input.value.length
        input.setSelectionRange(end, end)
      }
    }

    function mount() {
      wire()
      let input = document.getElementById('lists-sidebar-search') as HTMLInputElement | null
      if (input && input.value.trim()) input.focus()
    }

    // Frame reload events only fire in the browser. Registering during SSR passes
    // @remix-run/component's frozen AbortSignal-shaped `handle.signal` stub to
    // native addEventListener, which Bun rejects (`TypeError: Type error`); Node
    // tolerates it. See remix3 (§ Tooling > Bun Runtime).
    if (handle.frame && typeof document !== 'undefined') {
      handle.frame.addEventListener('reloadComplete', wire, { signal: handle.signal })
    }

    return () => (
      <div
        mix={[
          css({ display: 'none' }),
          ref((_el, signal) => {
            if (typeof document === 'undefined') return
            // The { signal } listeners below are element-owned. Abort them when
            // this hidden mount node is removed (a frame swap disposes the
            // entry) so a pending debounce cannot submit a dead form, and the
            // next entry installs a fresh set (guide 05 §"DOM references, global
            // events, and cleanup").
            signal.addEventListener(
              'abort',
              () => {
                for (let ac of controllers) ac.abort()
                controllers = []
              },
              { once: true },
            )
            mount()
          }),
        ]}
      />
    )
  },
)
