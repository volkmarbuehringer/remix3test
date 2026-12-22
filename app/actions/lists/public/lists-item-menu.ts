import { ref, toMixin, type MixInput, type Mixable } from 'remix/component'

/**
 * Callbacks bridging row-menu focus handling back to the ListsClient closure.
 * Built once in setup so the controller keeps a stable context across renders.
 */
type ListsItemMenuContext = {
  focusNewItem: () => void
  queueTask: (task: (signal?: AbortSignal) => void) => void
  update: () => void
  signal: AbortSignal
}

/**
 * Stateful row action menu for the lists editor.
 *
 * The open item id and its document-level outside-pointer/Escape listeners are
 * owned by one controller, so the menu state cannot outlive its host wiring.
 * Implementing `Mixable<HTMLElement>` lets the controller be composed directly
 * into the element-list container's `mix` prop alongside the drag controller;
 * `[toMixin]()` returns the browser-only `ref` that binds those listeners for
 * the container's lifetime.
 */
export class ListsItemMenuController implements Mixable<HTMLElement> {
  readonly #ctx: ListsItemMenuContext
  #openItemMenuId: string | null = null

  constructor(ctx: ListsItemMenuContext) {
    this.#ctx = ctx
  }

  get openItemMenuId(): string | null {
    return this.#openItemMenuId
  }

  set openItemMenuId(value: string | null) {
    this.#openItemMenuId = value
  }

  [toMixin](): MixInput<HTMLElement> {
    return ref<HTMLElement>(this.#bindHost)
  }

  toggle(id: string): void {
    this.#openItemMenuId = this.#openItemMenuId === id ? null : id
    this.#ctx.update()
  }

  close(): void {
    if (this.#openItemMenuId === null) return
    this.#openItemMenuId = null
    this.#ctx.update()
  }

  // Move focus back to the row that owned the menu after it closes, or to a
  // neighbouring row after a delete. On touch the kebab is the control the
  // menu was opened from and the row itself is a poor focus target; on a
  // pointer device the row is better because it keeps the arrow-key flow
  // working. Test the pointer capability rather than trigger visibility,
  // since the kebab now stays visible at every width.
  focusItemTrigger(id: string | null): void {
    this.#ctx.queueTask((signal) => {
      if (this.#ctx.signal.aborted || signal?.aborted) return
      if (id) {
        let escaped = CSS.escape(id)
        let trigger = document.querySelector<HTMLElement>(
          `[data-item-menu-button="${escaped}"], [data-nested-item-menu-button="${escaped}"]`,
        )
        let touchPointer = window.matchMedia('(hover: none)').matches
        if (touchPointer && trigger && trigger.offsetParent !== null) {
          trigger.focus()
          return
        }
        let row = document.querySelector<HTMLElement>(`[data-item-id="${escaped}"]`)
        if (row) {
          row.focus()
          return
        }
        // Nested rows are not in the roving top-level tab order, so restore
        // focus to their kebab trigger instead of the next top-level row.
        let nestedRow = document.querySelector<HTMLElement>(
          `[data-nested-item="${escaped}"], [data-nested-list-item="${escaped}"]`,
        )
        if (nestedRow && trigger) {
          trigger.focus()
          return
        }
      }
      this.#ctx.focusNewItem()
    })
  }

  /** Restore focus to a nested row's kebab trigger (after a nested move or
   *  delete). Falls back to the top-level trigger when the neighbour is the
   *  top-level container itself, then to the new-item field. */
  focusNestedTrigger(id: string | null): void {
    this.#ctx.queueTask((signal) => {
      if (this.#ctx.signal.aborted || signal?.aborted) return
      if (id) {
        let escaped = CSS.escape(id)
        let trigger =
          document.querySelector<HTMLElement>(`[data-nested-item-menu-button="${escaped}"]`) ??
          document.querySelector<HTMLElement>(`[data-item-menu-button="${escaped}"]`)
        if (trigger) {
          trigger.focus()
          return
        }
      }
      this.#ctx.focusNewItem()
    })
  }

  // Re-focus the same ↑/↓ button in the moved row. Reordering re-inserts the
  // row DOM node (up) or leaves it in place (down), and moving a focused
  // node detaches/blurs it; restoring the button keeps repeated Enter/click
  // moves on the same row and stops keyboard users landing on <body>. The
  // cluster's reveal is focus-visible-gated, so this mouse-restored focus
  // does not pin the toolbar open next to the row that slid under the pointer.
  focusItemAction(id: string, label: 'Nach oben' | 'Nach unten'): void {
    this.#ctx.queueTask((signal) => {
      if (this.#ctx.signal.aborted || signal?.aborted) return
      let row = document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(id)}"]`)
      let button = row?.querySelector<HTMLButtonElement>(
        `[data-item-actions] button[aria-label="${label}"]`,
      )
      if (button && !button.disabled) {
        button.focus()
        return
      }
      row?.focus()
    })
  }

  readonly #bindHost = (_host: HTMLElement, signal: AbortSignal): void => {
    // The row menu is not a menu-primitive surface, so it needs its own
    // outside-pointer dismissal. This covers both the inline touch menu and
    // the desktop pinned overlay. A tap on the kebab or inside the action
    // cluster is left to the action handlers, which manage the toggle.
    document.addEventListener(
      'pointerdown',
      (event) => {
        let target = event.target as Node | null
        if (this.#openItemMenuId !== null && target instanceof Element) {
          if (
            !target.closest('[data-item-menu]') &&
            !target.closest('[data-nested-item-menu]') &&
            !target.closest('[data-item-actions]') &&
            !target.closest('[data-item-menu-button]') &&
            !target.closest('[data-nested-item-menu-button]')
          ) {
            this.#openItemMenuId = null
            this.#ctx.update()
          }
        }
      },
      { signal },
    )

    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape') return
        // The row menu is the topmost transient surface: close it first and
        // return focus to the kebab that opened it.
        if (this.#openItemMenuId === null) return
        let id = this.#openItemMenuId
        this.#openItemMenuId = null
        this.#ctx.update()
        this.focusItemTrigger(id)
      },
      { signal },
    )
  }
}
