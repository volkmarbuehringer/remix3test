import { clientEntry, type Handle } from 'remix/component'

/**
 * The app scrolls inside the shared page container (main > div, marked with
 * data-page-scroller), not the document. The frame runtime's default scroll
 * reset runs the Navigation API's event.scroll(), which only scrolls the
 * document, so a nested frame navigation (pagination, sort, filter) kept the
 * old container offset. When the destination page is shorter the browser
 * clamps that offset; with variable row heights the clamp lands unpredictably,
 * which reads as the page jumping.
 *
 * Reset the app scroller after each same-document navigation, matching the
 * framework's after-transition default. A link/form that sets
 * data-rmx-reset-scroll="manual" opts out; the legacy boolean alias "false" is
 * still honored because 3.1 keeps accepting it. SSE frame reloads
 * (handle.frame.reload()) are not Navigation API navigations and stay
 * unaffected, so a live grid does not yank the reader to the top.
 */

type NavigateEventLike = {
  navigationType: string
  sourceElement?: Element | null
}

/**
 * Whether the navigation opted out of the default scroll reset.
 *
 * Mirrors the runtime's attribute lookup: a link carries the attribute itself, while a form
 * submission's source element is the submitter (or the form), so a `data-rmx-reset-scroll`
 * on the `<form>` must still apply. `"manual"` is the current value; `"false"` is the legacy
 * boolean alias. A `"true"`/absent value keeps the default reset.
 */
export function isManualScrollReset(source: Element | null | undefined): boolean {
  if (!source) return false
  let value = source.getAttribute('data-rmx-reset-scroll')
  if (value == null && typeof HTMLButtonElement !== 'undefined') {
    if (source instanceof HTMLButtonElement || source instanceof HTMLInputElement) {
      value = source.form?.getAttribute('data-rmx-reset-scroll') ?? null
    }
  }
  return value === 'manual' || value === 'false'
}

type NavigationLike = {
  addEventListener(
    type: 'navigate',
    listener: (event: NavigateEventLike) => void,
    options?: { signal?: AbortSignal },
  ): void
  addEventListener(
    type: 'navigatesuccess',
    listener: () => void,
    options?: { signal?: AbortSignal },
  ): void
}

function navigationApi(): NavigationLike | undefined {
  return (window as unknown as { navigation?: NavigationLike }).navigation
}

function resetScrollContainers(): void {
  for (let scroller of document.querySelectorAll<HTMLElement>(
    '[data-page-scroller], [data-grid-scroll]',
  )) {
    scroller.scrollTo({ top: 0, behavior: 'auto' })
  }
}

export const PageScrollReset = clientEntry(
  import.meta.url + '#PageScrollReset',
  function PageScrollResetEntry(handle: Handle) {
    let installed = false

    return () => {
      handle.queueTask((signal?: AbortSignal) => {
        if (handle.signal.aborted || signal?.aborted || installed) return
        let navigation = navigationApi()
        if (!navigation) return
        installed = true

        let pendingReset = false

        navigation.addEventListener(
          'navigate',
          (event) => {
            if (event.navigationType !== 'push' && event.navigationType !== 'replace') {
              pendingReset = false
              return
            }
            // "manual" is the 3.1 Navigation API value; "false" is the legacy boolean.
            // A form submission reports its submitter as the source element, so the
            // form's own attribute is checked as a fallback.
            pendingReset = !isManualScrollReset(event.sourceElement)
          },
          { signal: handle.signal },
        )

        navigation.addEventListener(
          'navigatesuccess',
          () => {
            if (!pendingReset) return
            pendingReset = false
            // The appointment create/delete panel manages its own scroll
            // (CreatePanelScrollLive) so a step change keeps the panel header
            // visible on mobile; leave that page's scroll alone.
            if (document.querySelector('[data-create-panel]')) return
            resetScrollContainers()
          },
          { signal: handle.signal },
        )

        // Hydration marker for e2e: only installed listeners reset the nested
        // scroller on a frame navigation. Removed with the entry so a later
        // document (or a remounted runtime) cannot inherit a stale marker.
        document.documentElement.setAttribute('data-page-scroll-reset-ready', 'true')
        handle.signal.addEventListener('abort', () => {
          document.documentElement.removeAttribute('data-page-scroll-reset-ready')
        })
      })

      return null
    }
  },
)
