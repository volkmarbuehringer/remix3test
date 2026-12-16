import {
  clientEntry,
  css,
  ref,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
} from 'remix/component'
import { findTypeaheadTarget, nextFocusIndex } from '../../../utils/lists-keyboard.ts'

const hiddenHostStyle = css({ display: 'none' })

/**
 * Stateful roving-tabindex controller for sidebar list rows.
 *
 * Constructed once in `ListsSidebarKeyboard` setup and passed directly to the
 * hidden host's `mix` prop. Per-row keydown controllers and frame reload
 * rebinding are owned here; the DOM work runs only from the browser-only ref
 * callback or a frame reload event.
 */
class ListsSidebarKeyboardController implements Mixable<HTMLElement> {
  readonly #handle: Handle
  #rovingControllers: AbortController[] = []
  #frameReloadRegistered = false

  constructor(handle: Handle) {
    this.#handle = handle
  }

  [toMixin](): MixInput<HTMLElement> {
    return [hiddenHostStyle, ref<HTMLElement>(this.#bindHost)]
  }

  listenForFrameReloads(): void {
    // Register once per entry rather than from `ref`, which can run more than
    // once if the hidden host is re-inserted. The frame listener belongs to
    // the entry lifetime (`handle.signal`). During SSR the queued task is a
    // no-op (guide 04 §"Server and browser work").
    this.#handle.queueTask(() => {
      if (this.#handle.signal.aborted || this.#frameReloadRegistered || !this.#handle.frame) return
      this.#frameReloadRegistered = true
      this.#handle.frame.addEventListener('reloadComplete', this.#onReloadComplete, {
        signal: this.#handle.signal,
      })
    })
  }

  readonly #bindHost = (_element: HTMLElement, signal: AbortSignal): void => {
    if (typeof document === 'undefined') return
    // The row listeners are element-owned; abort them with the hidden mount
    // node so a disposed entry cannot keep moving a roving tab stop or reload
    // a frame through a stale handle (guide 05 §"DOM references, global
    // events, and cleanup").
    signal.addEventListener('abort', this.#abortRoving, { once: true })
    this.#initRoving()
  }

  readonly #onReloadComplete = (): void => {
    this.#initRoving()
  }

  readonly #abortRoving = (): void => {
    for (let ac of this.#rovingControllers) ac.abort()
    this.#rovingControllers = []
  }

  #initRoving(): void {
    // The sidebar DOM persists across frame reloads, so a re-init would
    // otherwise stack a new listener on every row per navigation. Abort the
    // previous batch first.
    this.#abortRoving()

    let rows = Array.from(document.querySelectorAll<HTMLElement>('[data-list-id]')).filter((el) =>
      Number.isFinite(Number(el.dataset.listId)),
    )
    // The roving tab stop must be the row's anchor, not the wrapper: the anchor
    // is the interactive element, so leaving it natively tabbable made *every*
    // row a tab stop (the wrapper's tabindex never removed them). Focus and
    // arrow navigation therefore live on the links.
    let links = rows
      .map((row) => row.querySelector<HTMLAnchorElement>('a[href]'))
      .filter((link): link is HTMLAnchorElement => link !== null)
    if (links.length === 0) return

    // Drop any wrapper tabindex left by an older render so it cannot add a
    // second tab stop per row.
    for (let row of rows) row.removeAttribute('tabindex')

    function moveFocus(target: number) {
      if (target < 0 || target >= links.length) return
      links.forEach((link) => link.setAttribute('tabindex', '-1'))
      links[target]!.setAttribute('tabindex', '0')
      links[target]!.focus()
    }

    // Single tab stop: first row tabbable, the rest skipped (roving tabindex)
    links.forEach((link, i) => link.setAttribute('tabindex', i === 0 ? '0' : '-1'))

    links.forEach((link, idx) => {
      let ac = new AbortController()
      this.#rovingControllers.push(ac)
      link.addEventListener(
        'keydown',
        (e) => {
          switch (e.key) {
            case 'ArrowDown':
            case 'ArrowUp':
            case 'Home':
            case 'End': {
              e.preventDefault()
              moveFocus(nextFocusIndex(links.length, idx, e.key))
              break
            }
            case ' ':
              // Enter activates an anchor natively; Space does not, so mirror
              // the frame navigation to keep activate-on-Space working.
              e.preventDefault()
              let href = link.getAttribute('href')
              if (href && this.#handle.frame) {
                this.#handle.frame.reload({ src: href }).catch(() => {})
              }
              break
            default:
              if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
                let labels = links.map(
                  (l) =>
                    ({
                      label:
                        l.querySelector('[data-list-name]')?.textContent ?? l.textContent ?? '',
                    }) as { label: string },
                )
                let target = findTypeaheadTarget(labels, idx, e.key)
                if (target !== -1) {
                  e.preventDefault()
                  moveFocus(target)
                }
              }
              break
          }
        },
        { signal: ac.signal },
      )
    })
  }
}

export const ListsSidebarKeyboard = clientEntry(
  import.meta.url + '#ListsSidebarKeyboard',
  function ListsSidebarKeyboard(handle: Handle) {
    let controller = new ListsSidebarKeyboardController(handle)
    controller.listenForFrameReloads()

    return () => <div mix={controller} />
  },
)
