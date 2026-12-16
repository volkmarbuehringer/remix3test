import { createMixin } from 'remix/component'

import type { ListsDragController } from './lists-drag.ts'

/**
 * Browser-only host wiring for `ListsDragController`
 * (`createMixin(..., { ssr: false })`).
 *
 * `ListsDragController` is a `Mixable<HTMLElement>`: its `[toMixin]()` returns
 * this descriptor. The server skips both setup and render, so the behavior
 * contributes no server HTML (the per-row `ref()` wiring it replaced was
 * browser-only too) and SSR output is unchanged.
 *
 * One delegated set of listeners on the element-list container survives
 * re-renders and covers every row. On `insert` the delegated wiring is bound to
 * the host node; a replaced host takes its old listeners with it and the fresh
 * node is wired anew. Listener teardown is owned by the mixin slot's scope
 * signal; the per-binding controller lets a changed controller replace stale
 * listeners without leaking them.
 */
export const listsDragHost = createMixin<HTMLElement, [ListsDragController]>(
  (handle) => {
    let currentNode: HTMLElement | null = null
    let controller: ListsDragController | null = null
    let wiredNode: HTMLElement | null = null
    let wiredController: ListsDragController | null = null
    let wiring: AbortController | null = null

    function unbind() {
      wiring?.abort()
      wiring = null
      wiredNode = null
      wiredController = null
    }

    function bind() {
      if (!currentNode || !controller) return
      if (currentNode === wiredNode && controller === wiredController) return
      unbind()
      wiredNode = currentNode
      wiredController = controller
      wiring = new AbortController()
      wireListsDragHost(currentNode, controller, wiring.signal)
    }

    handle.addEventListener('insert', (event) => {
      currentNode = event.node as HTMLElement
      bind()
    })

    handle.addEventListener('remove', () => {
      currentNode = null
      unbind()
    })

    handle.signal.addEventListener('abort', unbind, { once: true })

    return (nextController) => {
      controller = nextController
      bind()
      return handle.element
    }
  },
  { ssr: false },
)

/**
 * Delegated drag wiring for the element-list container: one set of listeners
 * on the container survives re-renders and covers every row via event
 * delegation (rows resolve through their `[role="listitem"]` ancestor and the
 * row's `data-index` attribute — the same attributes the per-row `ref()`
 * wiring previously read). Container-level dragover/drop handlers keep their
 * original phase semantics: auto-scroll stays capture-phase so it fires even
 * while the pointer is over a row (rows stop the bubble-phase dragover).
 *
 * This is the wiring the browser-only `listsDragHost` mixin installs on its
 * host; it is exported so the browser tests drive the exact production path.
 */
export function wireListsDragHost(
  host: HTMLElement,
  controller: ListsDragController,
  signal: AbortSignal,
): void {
  let rowOf = (target: EventTarget | null): HTMLElement | null => {
    if (!(target instanceof Element)) return null
    return target.closest<HTMLElement>('[role="listitem"]')
  }
  let rowIndexOf = (row: HTMLElement): number => parseInt(row.dataset.index || '0', 10)

  // Capture-phase so it fires even while over a row (rows stop the
  // bubble-phase dragover), enabling edge auto-scroll.
  host.addEventListener('dragover', (e) => controller.autoScrollList(e.clientY), {
    capture: true,
    signal,
  })
  host.addEventListener(
    'dragover',
    (e) => {
      let row = rowOf(e.target)
      if (row) controller.handleDragOver(e, rowIndexOf(row), row)
      else controller.handleContainerDragOver(e)
    },
    { signal },
  )
  host.addEventListener('drop', (e) => controller.handleDrop(e), { signal })
  host.addEventListener(
    'dragstart',
    (e) => {
      let row = rowOf(e.target)
      if (!row) return
      controller.handleDragStart(e, rowIndexOf(row), row)
    },
    { signal },
  )
  host.addEventListener('dragend', () => controller.handleDragEnd(), { signal })
}
