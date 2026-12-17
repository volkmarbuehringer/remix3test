import {
  clientEntry,
  css,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
} from 'remix/component'

import { prefersReducedMotion } from '../utils/motion.ts'

// The create/delete panel can load scrolled past its header: a frame navigation
// can carry a stale scroll offset into the new step, and the sticky column only
// sticks while its content is shorter than the grid row. On mobile the panel is
// stacked below the list, so it is off-screen entirely. Either way, reset the
// view and move focus to the panel heading on each step change. The heading
// announcement tells keyboard and screen-reader users that the frame swapped
// and which step they are now on.
function findScrollParent(element: HTMLElement): HTMLElement | null {
  let node = element.parentElement
  while (node) {
    let overflowY = getComputedStyle(node).overflowY
    if (/(auto|scroll|overlay)/.test(overflowY) && node.scrollHeight > node.clientHeight) {
      return node
    }
    node = node.parentElement
  }
  return null
}

function focusPanelHeading(panel: HTMLElement): void {
  let heading = panel.querySelector<HTMLElement>('[data-panel-heading]')
  heading?.focus({ preventScroll: true })
}

function revealPanel(panel: HTMLElement): void {
  if (window.matchMedia('(max-width: 768px)').matches) {
    // Stacked layout: the panel is below the list, so scroll it into view.
    panel.style.scrollMarginTop = '4.5rem'
    panel.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start',
    })
    return
  }

  // Desktop: the panel already sits at the top of its column, so a stale scroll
  // offset that pushed its header above the fold is fixed by returning to the
  // top of the page (which also restores the section heading).
  if (panel.getBoundingClientRect().top >= 0) return
  let scroller = findScrollParent(panel)
  if (scroller) {
    scroller.scrollTo({ top: 0, behavior: 'auto' })
  } else {
    window.scrollTo({ top: 0, behavior: 'auto' })
  }
}

const hiddenHostStyle = css({ display: 'none' })

/**
 * Stateful controller for the create-panel scroll reveal.
 *
 * Constructed once in `CreatePanelScrollLive` setup and mounted on the hidden
 * host. The last revealed navigation key lives on the controller so frame DOM
 * swaps reveal exactly once per step change instead of on every re-render.
 */
class CreatePanelScrollLiveController implements Mixable<HTMLElement> {
  readonly #handle: Handle
  #lastKey: string | null = null

  constructor(handle: Handle) {
    this.#handle = handle
  }

  [toMixin](): MixInput<HTMLElement> {
    return hiddenHostStyle
  }

  queueReveal(): void {
    // Keep DOM reads out of render (guide 04 §"Server and browser work");
    // rendering only discovers the work, the queued task performs it after
    // the commit and is a no-op during SSR.
    this.#handle.queueTask((signal?: AbortSignal) => {
      if (this.#handle.signal.aborted || signal?.aborted) return
      let panel = document.querySelector<HTMLElement>('[data-create-panel]')
      if (!panel) return

      let key = panel.getAttribute('data-panel-step') ?? 'panel'
      if (key === this.#lastKey) return
      this.#lastKey = key
      focusPanelHeading(panel)
      revealPanel(panel)
    })
  }
}

export const CreatePanelScrollLive = clientEntry(
  import.meta.url + '#CreatePanelScrollLive',
  function CreatePanelScrollLiveEntry(handle: Handle) {
    let controller = new CreatePanelScrollLiveController(handle)

    return () => {
      controller.queueReveal()
      return <div mix={controller} />
    }
  },
)
