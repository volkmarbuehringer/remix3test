import {
  css,
  ref,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
  type RemixNode,
} from 'remix/component'
import * as menu from '@remix-run/ui/menu'
import { onMenuSelect } from '@remix-run/ui/menu'

import { safeNavigate } from '../utils/frame-utils.ts'
import { gridStateToParams, type GridState } from '../utils/grid-state.ts'
import { MenuList } from './theme/menu/index.tsx'
import { requestConfirm } from './confirm-delete.browser.tsx'

/**
 * The row captured at right-click time. Passed to the menu's item renderer and
 * to its select handler, so a menu can read any per-row `data-*` attribute.
 */
interface RowMenuTarget {
  /** The row's `data-row-id` (empty string when the attribute has no value). */
  rowId: string
  /** The right-clicked row element. */
  row: HTMLElement
}

interface RowContextMenuOptions {
  /** Accessible label for `menu.Context`. */
  label: string
  /** Selector for the table whose rows open the menu (event delegation target). */
  tableSelector: string
  /**
   * Re-render after capturing a row. Set this when the *rendered* items depend
   * on per-row attributes (e.g. a row's status); `items` then sees the new
   * target on the next render.
   */
  reactive?: boolean
  /** The menu items. `target` is null until the first row is captured. */
  items: (target: RowMenuTarget | null) => RemixNode
  /** Dispatch a selected item name against the captured row. */
  onSelect: (name: string, target: RowMenuTarget, handle: Handle) => void
}

/*
 * Hidden trigger element, positioned at right-click coordinates. Uses
 * `opacity: 0` (not `display: none`) so the synthetic `contextmenu` event
 * dispatches correctly and `getBoundingClientRect()` works.
 */
const hiddenTrigger = css({
  position: 'fixed',
  width: 0,
  height: 0,
  opacity: 0,
  pointerEvents: 'none',
})

/**
 * Stateful controller shared by every grid row right-click menu.
 *
 * Owns the captured target row and binds the delegated `contextmenu` listener
 * through the browser-only `ref` descriptor. The same controller is mounted on
 * the hidden trigger host, read by the item renderer, and called by the
 * `MenuList` selection handler.
 */
class RowContextMenuController implements Mixable<HTMLElement> {
  readonly #handle: Handle
  readonly #options: RowContextMenuOptions
  #target: RowMenuTarget | null = null

  constructor(handle: Handle, options: RowContextMenuOptions) {
    this.#handle = handle
    this.#options = options
  }

  get target(): RowMenuTarget | null {
    return this.#target
  }

  [toMixin](): MixInput<HTMLElement> {
    return [menu.contextTrigger(), ref<HTMLElement>(this.#bindHost), hiddenTrigger]
  }

  select(name: string): void {
    let target = this.#target
    if (!target || !target.rowId) return
    this.#options.onSelect(name, target, this.#handle)
  }

  readonly #bindHost = (el: HTMLElement, signal: AbortSignal): void => {
    let table = document.querySelector(this.#options.tableSelector)
    if (!table) return

    table.addEventListener(
      'contextmenu',
      (event) => {
        let mouseEvent = event as MouseEvent
        mouseEvent.preventDefault()

        let element = mouseEvent.target as HTMLElement | null
        let row = element?.closest?.('[data-row-id]') as HTMLElement | null
        if (!row) return // header, pagination, or empty space

        this.#target = { rowId: row.dataset.rowId ?? '', row }
        if (this.#options.reactive) void this.#handle.update()

        el.style.left = mouseEvent.clientX + 'px'
        el.style.top = mouseEvent.clientY + 'px'

        // Dispatch a synthetic contextmenu; the contextTrigger mixin picks up
        // the coordinates and opens the menu.
        el.dispatchEvent(
          new MouseEvent('contextmenu', {
            clientX: mouseEvent.clientX,
            clientY: mouseEvent.clientY,
            bubbles: true,
            cancelable: true,
          }),
        )
      },
      { signal },
    )

    // Hydration signal for e2e: the clientEntry attaches this listener
    // asynchronously, so tests wait for the attribute before right-clicking to
    // avoid a hydration race.
    el.dataset.rowContextMenuReady = 'true'
  }
}

/**
 * Build the shared machinery for a grid row's right-click context menu: a hidden
 * `menu.contextTrigger()` element positioned at the pointer, a delegated
 * `contextmenu` listener that captures the row, and a `MenuList` that
 * dispatches the selected item to `onSelect`.
 *
 * Every admin/client row menu (`AdminOfferingsContextMenu`,
 * `ClientsContextMenu`, …) is just a `clientEntry` wrapping this factory with
 * its own label, table, items, and actions.
 */
export function createRowContextMenu(options: RowContextMenuOptions) {
  return function RowContextMenu(handle: Handle) {
    let controller = new RowContextMenuController(handle, options)

    return () => (
      <menu.Context label={options.label}>
        <div mix={controller} />

        <MenuList mix={onMenuSelect((event) => controller.select(event.item.name))}>
          {options.items(controller.target)}
        </MenuList>
      </menu.Context>
    )
  }
}

/** Only the frame lookup fields row navigation needs, so typed client entries can call it. */
type NavigationHandle = Pick<Handle, 'frame' | 'frames'>

/** Where a row menu's Edit (or config) action navigates. */
export interface GridNavigation {
  /** id of the page's `<script type="application/json">` grid-state blob. */
  stateElementId: string
  /** Base href used when the blob is absent or carries no `baseHref`. */
  fallbackBaseHref: string
  /** Sort applied when the blob carries no sort (the page's server default). */
  defaultSort: string
}

/**
 * Read the page's grid-state blob, append a navigation parameter (e.g.
 * `editing`), and frame-navigate. Uses the same `gridStateToParams` ordering
 * the server uses, and falls back to the bare `?<param>=<value>` URL when the
 * blob is missing or malformed.
 */
export function navigateGridParam(
  handle: NavigationHandle,
  navigation: GridNavigation,
  paramName: string,
  paramValue: string,
): void {
  let dataElement = document.getElementById(navigation.stateElementId)
  if (!dataElement) return

  try {
    let raw = JSON.parse(dataElement.textContent || '{}') as Partial<GridState> & {
      baseHref?: string
    }
    let state: GridState = {
      offset: raw.offset ?? '',
      sort: raw.sort || navigation.defaultSort,
      order: raw.order || 'asc',
      filter: raw.filter ?? '',
      period: raw.period,
      status: raw.status,
    }
    let params = new URLSearchParams()
    params.set(paramName, paramValue)
    for (let [key, value] of gridStateToParams(state)) {
      params.set(key, value)
    }
    let baseHref = raw.baseHref || navigation.fallbackBaseHref
    safeNavigate(baseHref + '?' + params.toString(), handle)
  } catch {
    safeNavigate(navigation.fallbackBaseHref + '?' + paramName + '=' + paramValue, handle)
  }
}

/** Submit the row's server-rendered form identified by `data-<attribute>=<rowId>`. */
export function submitRowForm(rowId: string, attribute: string): void {
  let form = document.querySelector<HTMLFormElement>(`form[${attribute}="${rowId}"]`)
  if (!form) return
  let submitter = form.querySelector<HTMLButtonElement>('button[type="submit"]')
  form.requestSubmit(submitter ?? undefined)
}

/** Confirm with `message`, then submit the row's form. */
export function confirmAndSubmitRowForm(
  rowId: string,
  message: string,
  attribute = 'data-delete-form',
): void {
  let submit = () => submitRowForm(rowId, attribute)
  // Prefer the page's styled dialog; fall back to window.confirm when none is
  // mounted (headless tests, pages without a grid).
  if (requestConfirm({ message, onConfirm: submit })) return
  if (!confirm(message)) return
  submit()
}

/**
 * Confirm using the row form's own `data-confirm` message (falling back to
 * `message`), then submit. A missing form means no prompt and no submit — the
 * behaviour the appointments menu relies on.
 */
export function confirmFromFormAndSubmit(
  rowId: string,
  message: string,
  attribute = 'data-delete-form',
): void {
  let form = document.querySelector<HTMLFormElement>('form[' + attribute + '="' + rowId + '"]')
  if (!form) return
  let text = form.getAttribute('data-confirm') || message
  let submit = () => form.requestSubmit()
  if (requestConfirm({ message: text, onConfirm: submit })) return
  if (!confirm(text)) return
  submit()
}
