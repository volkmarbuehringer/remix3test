import { ref, toMixin, type MixInput, type Mixable } from 'remix/component'

import { searchListTargetsRequest, type ListTarget } from './lists-api.ts'

type ListsTargetPickerPurpose = 'copy' | 'move' | 'insert'

type ListsTargetPickerState = {
  purpose: ListsTargetPickerPurpose
  itemIds: string[]
  trigger: HTMLElement | null
  singleItemId: string | null
}

/**
 * Callbacks bridging the target picker to the ListsClient closure. Built once
 * in setup so the controller keeps the same stable context across renders.
 */
type ListsTargetPickerContext = {
  getLoadedListId: () => number | null
  setError: (message: string) => void
  copyItems: (target: ListTarget, itemIds: string[]) => void | Promise<void>
  moveItem: (itemId: string, target: ListTarget) => void | Promise<void>
  moveItems: (target: ListTarget, itemIds: string[]) => void | Promise<void>
  insertList: (target: ListTarget) => void | Promise<void>
  queueTask: (task: (signal?: AbortSignal) => void) => void
  update: () => void
  signal: AbortSignal
}

/**
 * Stateful searchable target picker for bulk copy/move and single-row moves.
 *
 * Owns the picker's open/query/results/loading state and its debounced,
 * cancellable target search. The controller itself is a
 * `Mixable<HTMLInputElement>`: `[toMixin]()` returns the browser-only `ref`
 * that binds the dialog's search input so open-focus can target the live node.
 */
export class ListsTargetPickerController implements Mixable<HTMLInputElement> {
  readonly #ctx: ListsTargetPickerContext
  #picker: ListsTargetPickerState | null = null
  #query = ''
  #results: ListTarget[] = []
  #hasMore = false
  #loading = false
  #error = ''
  #requestId = 0
  #debounce: ReturnType<typeof setTimeout> | null = null
  #searchController: AbortController | null = null
  #searchInput: HTMLInputElement | null = null

  constructor(ctx: ListsTargetPickerContext) {
    this.#ctx = ctx
    // The debounce owns a timer and may start a fetch; tie both to the entry
    // lifetime so an unmount cannot fire stale search work (guide 14 §"Cancel
    // browser work with component signals"). The SSR signal's addEventListener
    // is a no-op, so this stays safe during server rendering.
    ctx.signal.addEventListener('abort', () => this.clear(), { once: true })
  }

  get picker(): ListsTargetPickerState | null {
    return this.#picker
  }

  get query(): string {
    return this.#query
  }

  get results(): ListTarget[] {
    return this.#results
  }

  get hasMore(): boolean {
    return this.#hasMore
  }

  get loading(): boolean {
    return this.#loading
  }

  get error(): string {
    return this.#error
  }

  [toMixin](): MixInput<HTMLInputElement> {
    return ref<HTMLInputElement>(this.#bindSearchInput)
  }

  readonly #bindSearchInput = (input: HTMLInputElement, signal: AbortSignal): void => {
    this.#searchInput = input
    signal.addEventListener(
      'abort',
      () => {
        if (this.#searchInput === input) this.#searchInput = null
      },
      { once: true },
    )
  }

  async #search(query: string): Promise<void> {
    let requestId = ++this.#requestId
    this.#searchController?.abort()
    let controller = new AbortController()
    this.#searchController = controller
    let signal = AbortSignal.any([this.#ctx.signal, controller.signal])
    this.#loading = true
    this.#error = ''
    this.#ctx.update()
    let outcome = await searchListTargetsRequest(query, signal)
    // A slower earlier request must never overwrite a newer search.
    if (requestId !== this.#requestId || signal.aborted) return
    if (this.#searchController === controller) this.#searchController = null
    this.#loading = false
    if (outcome.status === 'ok') {
      // The loaded list is never a valid target (server rejects it too).
      let loadedListId = this.#ctx.getLoadedListId()
      this.#results = outcome.targets.filter((target) => target.id !== loadedListId)
      this.#hasMore = outcome.hasMore
    } else {
      this.#results = []
      this.#hasMore = false
      this.#error = outcome.network
        ? 'Listen konnten nicht geladen werden (Netzwerkfehler).'
        : 'Listen konnten nicht geladen werden.'
    }
    this.#ctx.update()
  }

  setQuery(value: string): void {
    this.#query = value
    if (this.#debounce) clearTimeout(this.#debounce)
    this.#debounce = setTimeout(() => {
      this.#debounce = null
      void this.#search(this.#query)
    }, 250)
    this.#ctx.update()
  }

  #clearSearchState(): void {
    this.#query = ''
    this.#results = []
    this.#hasMore = false
    this.#loading = false
    this.#error = ''
    // Invalidate any in-flight search so its late response cannot reopen the
    // result list after the dialog closed.
    this.#requestId++
    this.#searchController?.abort()
    this.#searchController = null
    if (this.#debounce) {
      clearTimeout(this.#debounce)
      this.#debounce = null
    }
  }

  /** Reset without focus restoration, for hydration/list switches/disposal. */
  clear(): void {
    this.#picker = null
    this.#clearSearchState()
  }

  close(restoreFocus = true): void {
    let current = this.#picker
    if (!current) return
    this.#picker = null
    this.#clearSearchState()
    if (!restoreFocus) {
      this.#ctx.update()
      return
    }
    this.#ctx.queueTask((signal) => {
      if (this.#ctx.signal.aborted || signal?.aborted) return
      let trigger = current.trigger
      if (trigger && trigger.isConnected && trigger.offsetParent !== null) {
        trigger.focus()
        return
      }
      if (current.singleItemId) {
        let row = document.querySelector<HTMLElement>(
          `[data-item-id="${CSS.escape(current.singleItemId)}"]`,
        )
        row?.focus()
      }
    })
    // queueTask is drained by the next component update, so schedule it
    // after queueing (otherwise the task can be left waiting forever).
    this.#ctx.update()
  }

  open(
    purpose: ListsTargetPickerPurpose,
    itemIds: string[],
    trigger: HTMLElement | null,
    singleItemId: string | null = null,
  ): void {
    if (this.#ctx.getLoadedListId() === null) {
      this.#ctx.setError('Bitte zuerst eine Liste öffnen')
      this.#ctx.update()
      return
    }
    if (itemIds.length === 0) {
      this.#ctx.setError('Keine Elemente ausgewählt')
      this.#ctx.update()
      return
    }
    this.#picker = { purpose, itemIds, trigger, singleItemId }
    this.#clearSearchState()
    this.#loading = true
    this.#ctx.queueTask((signal) => {
      if (this.#ctx.signal.aborted || signal?.aborted) return
      this.#searchInput?.focus()
    })
    this.#ctx.update()
    void this.#search('')
  }

  /** Open the picker to copy an entire list in as a read-only nested element. */
  openInsert(trigger: HTMLElement | null): void {
    if (this.#ctx.getLoadedListId() === null) {
      this.#ctx.setError('Bitte zuerst eine Liste öffnen')
      this.#ctx.update()
      return
    }
    this.#picker = { purpose: 'insert', itemIds: [], trigger, singleItemId: null }
    this.#clearSearchState()
    this.#loading = true
    this.#ctx.queueTask((signal) => {
      if (this.#ctx.signal.aborted || signal?.aborted) return
      this.#searchInput?.focus()
    })
    this.#ctx.update()
    void this.#search('')
  }

  select(target: ListTarget): void {
    let current = this.#picker
    if (!current) return
    this.close(true)
    if (current.purpose === 'insert') {
      void this.#ctx.insertList(target)
    } else if (current.purpose === 'copy') {
      void this.#ctx.copyItems(target, current.itemIds)
    } else if (current.singleItemId) {
      void this.#ctx.moveItem(current.singleItemId, target)
    } else {
      void this.#ctx.moveItems(target, current.itemIds)
    }
  }

  handleKeyDown(event: KeyboardEvent): void {
    if (!this.#picker) return
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    let buttons = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-target-option]'),
    ).filter((button) => button.offsetParent !== null)
    if (buttons.length === 0) return
    event.preventDefault()
    let index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    let next =
      event.key === 'ArrowDown'
        ? index < 0
          ? 0
          : Math.min(buttons.length - 1, index + 1)
        : index < 0
          ? buttons.length - 1
          : Math.max(0, index - 1)
    buttons[next]?.focus()
  }
}
