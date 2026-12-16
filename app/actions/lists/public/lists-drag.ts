import { toMixin, type Mixable, type MixInput } from 'remix/component'

import { theme } from '../../../ui/theme/theme.ts'
import { resolveDropZone, type RectLike, type SidebarRowRect } from './drop-zone.ts'
import { mergeListRequest, moveItemRequest, type ServerListState } from './lists-api.ts'
import type { ListItem } from './lists-state.ts'
import { sidebarRowLabel } from './sidebar-sync.ts'
import { requestConfirmDecision } from '../../../ui/confirm-delete.browser.tsx'
import { listsDragHost } from './lists-drag-mixin.ts'

export { wireListsDragHost } from './lists-drag-mixin.ts'

/**
 * Callbacks bridging `ListsDragController`'s transient drag state to the
 * ListsClient closure. Build once in setup so the controller keeps the same
 * stable context across renders.
 */
export type ListsDragContext = {
  getItems: () => ListItem[]
  getLoadedListId: () => number | null
  getLoadedUpdatedAt: () => number | null
  getListRef: () => HTMLDivElement | null
  isReorderLocked: () => boolean
  getCsrfHeaders: () => Record<string, string>
  flush: () => Promise<boolean>
  commitReorder: (items: ListItem[]) => void
  setSaveError: (message: string) => void
  showConflict: (state: ServerListState) => void
  reloadFrame: () => void
  update: () => void
  signal: AbortSignal
}

/**
 * Stateful drag-and-drop controller for /lists: intra-list item reorder, item
 * drop onto a sidebar row (move to another list), and list-onto-list drop
 * (merge). It owns only the transient drag state and the DOM wiring; all editor
 * state is reached through the context callbacks.
 *
 * Implementing `Mixable<HTMLElement>` lets the controller itself be passed to
 * the element-list container's `mix` prop; `[toMixin]()` returns the
 * browser-only host-wiring mixin descriptor.
 */
export class ListsDragController implements Mixable<HTMLElement> {
  readonly #ctx: ListsDragContext
  #dragIndex: number | null = null
  #dropIndex: number | null = null
  #draggedEl: HTMLElement | null = null
  #indicatorEl: HTMLElement | null = null

  // Cross-list drag state (sidebar rows as drop targets)
  #sidebarHighlightEl: HTMLElement | null = null
  #editorRect: RectLike | null = null
  #sidebarRows: SidebarRowRect[] = []
  #sidebarDragCleanup: (() => void) | null = null

  // List-to-list drag state (sidebar rows as draggable sources)
  #dragKind: 'item' | 'list' | null = null
  #draggedListId: number | null = null
  #listDragCleanup: (() => void) | null = null

  constructor(ctx: ListsDragContext) {
    this.#ctx = ctx

    // Register the delegated list-drag listeners once per controller lifetime.
    // The document guard keeps SSR a no-op. A drag owns temporary window/row
    // listeners until it finishes; lifetime cancellation must release them too,
    // or a frame swap mid-drag leaves them on detached nodes (guide 05
    // §"Events with on", §"Async work and cancellation").
    if (typeof document !== 'undefined' && !this.#ctx.signal.aborted) {
      document.addEventListener('dragstart', this.#onDocumentDragStart, {
        signal: this.#ctx.signal,
      })
      document.addEventListener('dragend', this.#onDocumentDragEnd, { signal: this.#ctx.signal })

      this.#ctx.signal.addEventListener(
        'abort',
        () => {
          this.#stopSidebarDragWiring()
          this.#stopListDragWiring()
          this.#clearDragOver()
          this.#clearSidebarHighlight()
          this.#dragIndex = null
          this.#dropIndex = null
          this.#dragKind = null
          this.#draggedListId = null
        },
        { once: true },
      )
    }
  }

  [toMixin](): MixInput<HTMLElement> {
    return listsDragHost(this)
  }

  #clearDragOver = () => {
    if (this.#draggedEl) {
      this.#draggedEl.style.opacity = ''
      this.#draggedEl = null
    }
    if (this.#indicatorEl) {
      this.#indicatorEl.style.borderTop = ''
      this.#indicatorEl.style.borderBottom = ''
      this.#indicatorEl = null
    }
  }

  handleDragStart = (e: DragEvent, index: number, row: HTMLElement) => {
    let target = e.target as HTMLElement
    if (target.closest('button, input, textarea, [contenteditable]')) {
      e.preventDefault()
      return
    }
    if (this.#ctx.isReorderLocked()) {
      e.preventDefault()
      return
    }
    this.#dragKind = 'item'
    this.#dragIndex = index
    this.#dropIndex = null
    e.dataTransfer!.effectAllowed = 'move'
    e.dataTransfer!.setData('text/plain', index.toString())
    this.#draggedEl = row
    row.style.opacity = '0.4'
    this.#clearSidebarHighlight()
    this.#measureDropZones()
    this.#startSidebarDragWiring()
  }

  #elByIndex = (i: number): HTMLElement | null => {
    let child = this.#ctx.getListRef()?.children[i]
    return child instanceof HTMLElement ? child : null
  }

  #showIndicator = (pos: number) => {
    if (this.#indicatorEl) {
      this.#indicatorEl.style.borderTop = ''
      this.#indicatorEl.style.borderBottom = ''
      this.#indicatorEl = null
    }
    this.#dropIndex = pos
    let isNoop =
      this.#dragIndex !== null &&
      (this.#dropIndex === this.#dragIndex || this.#dropIndex === this.#dragIndex + 1)
    if (isNoop) return
    if (this.#dropIndex < this.#ctx.getItems().length) {
      let el = this.#elByIndex(this.#dropIndex)
      if (el) {
        el.style.borderTop = `2px solid ${theme.colors.focus.ring}`
        this.#indicatorEl = el
      }
    } else if (this.#dropIndex === this.#ctx.getItems().length && this.#ctx.getItems().length > 0) {
      let el = this.#elByIndex(this.#ctx.getItems().length - 1)
      if (el) {
        el.style.borderBottom = `2px solid ${theme.colors.focus.ring}`
        this.#indicatorEl = el
      }
    }
  }

  handleDragOver = (e: DragEvent, index: number, row: HTMLElement) => {
    e.preventDefault()
    e.stopPropagation()
    if (this.#dragIndex === null) return
    let rect = row.getBoundingClientRect()
    let midY = rect.top + rect.height / 2
    let newDropIndex = e.clientY < midY ? index : index + 1
    let isNoop = newDropIndex === this.#dragIndex || newDropIndex === this.#dragIndex + 1
    e.dataTransfer!.dropEffect = isNoop ? 'none' : 'move'
    if (newDropIndex === this.#dropIndex) return
    this.#showIndicator(newDropIndex)
  }

  handleContainerDragOver = (e: DragEvent) => {
    e.preventDefault()
    if (this.#dragIndex === null || this.#ctx.getItems().length === 0) return
    let newDropIndex = this.#ctx.getItems().length
    for (let i = 0; i < this.#ctx.getItems().length; i++) {
      let el = this.#elByIndex(i)
      if (!el) continue
      let rect = el.getBoundingClientRect()
      if (e.clientY < rect.top + rect.height / 2) {
        newDropIndex = i
        break
      }
    }
    let isNoop = newDropIndex === this.#dragIndex || newDropIndex === this.#dragIndex + 1
    e.dataTransfer!.dropEffect = isNoop ? 'none' : 'move'
    if (newDropIndex === this.#dropIndex) return
    this.#showIndicator(newDropIndex)
  }

  // Scroll the element list toward a pointer near its top/bottom edge during a
  // drag, so an item can be reordered to a position far below the fold.
  autoScrollList = (clientY: number) => {
    let listRef = this.#ctx.getListRef()
    if (!listRef) return
    let rect = listRef.getBoundingClientRect()
    let edge = 48
    if (clientY < rect.top + edge) {
      listRef.scrollTop -= 14
    } else if (clientY > rect.bottom - edge) {
      listRef.scrollTop += 14
    }
  }

  handleDrop = (e: DragEvent) => {
    e.preventDefault()
    this.#clearDragOver()
    if (this.#dragIndex === null || this.#dropIndex === null) {
      this.#dragIndex = null
      this.#dropIndex = null
      return
    }
    if (this.#dropIndex === this.#dragIndex || this.#dropIndex === this.#dragIndex + 1) {
      this.#dragIndex = null
      this.#dropIndex = null
      return
    }
    let newItems = [...this.#ctx.getItems()]
    let [removed] = newItems.splice(this.#dragIndex, 1)
    let adjustedDrop = this.#dropIndex > this.#dragIndex ? this.#dropIndex - 1 : this.#dropIndex
    newItems.splice(adjustedDrop, 0, removed!)
    this.#dragIndex = null
    this.#dropIndex = null
    this.#ctx.commitReorder(newItems)
  }

  // Cross-list drag: sidebar rows as drop targets
  #rectOf = (el: HTMLElement): RectLike => {
    let r = el.getBoundingClientRect()
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }
  }

  #measureDropZones = () => {
    let listRef = this.#ctx.getListRef()
    this.#editorRect = listRef ? this.#rectOf(listRef) : null
    this.#sidebarRows = Array.from(document.querySelectorAll<HTMLElement>('[data-list-id]'))
      .map((el) => ({ listId: Number(el.dataset.listId), rect: this.#rectOf(el) }))
      .filter((row) => Number.isFinite(row.listId))
  }

  #showSidebarHighlight = (listId: number) => {
    if (this.#sidebarHighlightEl) this.#sidebarHighlightEl.style.boxShadow = ''
    let row = Array.from(document.querySelectorAll<HTMLElement>('[data-list-id]')).find(
      (el) => Number(el.dataset.listId) === listId,
    )
    this.#sidebarHighlightEl = row ?? null
    if (row) row.style.boxShadow = `inset 0 0 0 2px ${theme.colors.focus.ring}`
  }

  #clearSidebarHighlight = () => {
    if (this.#sidebarHighlightEl) {
      this.#sidebarHighlightEl.style.boxShadow = ''
      this.#sidebarHighlightEl = null
    }
  }

  #startSidebarDragWiring = () => {
    if (this.#ctx.signal.aborted) return
    this.#stopSidebarDragWiring()
    let ac = new AbortController()
    window.addEventListener(
      'dragover',
      (e) => {
        let zone = resolveDropZone(e.clientX, e.clientY, this.#editorRect, this.#sidebarRows)
        if (zone.zone === 'none') return
        e.preventDefault()
        if (zone.zone === 'editor') {
          this.#clearSidebarHighlight()
        } else {
          // Dismiss only the intra-list indicator — keep the dragged item lifted.
          if (this.#indicatorEl) {
            this.#indicatorEl.style.borderTop = ''
            this.#indicatorEl.style.borderBottom = ''
            this.#indicatorEl = null
          }
          this.#dropIndex = null
          this.#showSidebarHighlight(zone.listId)
        }
      },
      { capture: true, signal: ac.signal },
    )
    for (let row of Array.from(document.querySelectorAll<HTMLElement>('[data-list-id]'))) {
      row.addEventListener('drop', (e) => this.#handleSidebarDrop(e as DragEvent, row), {
        signal: ac.signal,
      })
    }
    this.#sidebarDragCleanup = () => ac.abort()
  }

  #stopSidebarDragWiring = () => {
    if (this.#sidebarDragCleanup) {
      this.#sidebarDragCleanup()
      this.#sidebarDragCleanup = null
    }
  }

  #handleSidebarDrop = async (e: DragEvent, row: HTMLElement) => {
    e.preventDefault()
    e.stopPropagation()
    if (this.#dragIndex === null) return
    let targetId = Number(row.dataset.listId)
    let sourceId = this.#ctx.getLoadedListId()
    let item = this.#ctx.getItems()[this.#dragIndex]
    this.#dragIndex = null
    this.#dropIndex = null
    this.#clearSidebarHighlight()
    this.#clearDragOver()
    this.#stopSidebarDragWiring()
    if (sourceId === null || !Number.isFinite(targetId) || !item) {
      this.#ctx.update()
      return
    }
    if (targetId === sourceId) {
      this.#ctx.setSaveError('Element kann nicht in dieselbe Liste verschoben werden')
      this.#ctx.update()
      return
    }

    // Persist any pending edits first so the reload reads a consistent row.
    let flushed = await this.#ctx.flush()
    if (this.#ctx.signal.aborted) return
    if (!flushed) {
      this.#ctx.update()
      return
    }

    try {
      let outcome = await moveItemRequest(
        this.#ctx.getCsrfHeaders(),
        sourceId,
        targetId,
        item.id,
        this.#ctx.signal,
      )
      if (this.#ctx.signal.aborted) return
      if (outcome.status === 'ok') {
        this.#ctx.reloadFrame()
      } else if (outcome.status === 'conflict') {
        this.#ctx.showConflict(outcome.state)
        this.#ctx.update()
      } else if (outcome.status === 'not_found') {
        this.#ctx.setSaveError('Liste nicht gefunden')
        this.#ctx.update()
      } else if (outcome.status === 'bad_request') {
        this.#ctx.setSaveError('Verschieben nicht möglich')
        this.#ctx.update()
      } else {
        this.#ctx.setSaveError(
          outcome.network
            ? 'Verschieben fehlgeschlagen (Netzwerkfehler)'
            : 'Verschieben fehlgeschlagen',
        )
        this.#ctx.update()
      }
    } catch {
      if (this.#ctx.signal.aborted) return
      this.#ctx.setSaveError('Verschieben fehlgeschlagen (Netzwerkfehler)')
      this.#ctx.update()
    }
  }

  // ── List-to-list drag (sidebar rows as draggable sources) ────────────────
  // Dropping list A on list B copies A's ctx.getItems() into B (fresh ids), leaving A
  // intact. Distinct from the item drag above: it uses a dedicated
  // dataTransfer type and never assigns `dragIndex`, so the editor's item
  // drop handlers (which bail on `dragIndex === null`) ignore it.
  #stopListDragWiring = () => {
    if (this.#listDragCleanup) {
      this.#listDragCleanup()
      this.#listDragCleanup = null
    }
  }

  #cleanupListDrag = () => {
    this.#clearSidebarHighlight()
    this.#stopListDragWiring()
    this.#draggedListId = null
    if (this.#dragKind === 'list') this.#dragKind = null
  }

  #parseListCount = (row: HTMLElement | null | undefined): number | null => {
    if (!row) return null
    let text = row.querySelector('[data-list-count]')?.textContent?.trim() ?? ''
    let match = text.match(/(\d+)\s*$/)
    return match ? Number(match[1]) : null
  }

  #handleListDragOver = (e: DragEvent, row: HTMLElement) => {
    if (this.#dragKind !== 'list' || this.#draggedListId === null) return
    let targetId = Number(row.dataset.listId)
    if (!Number.isFinite(targetId) || targetId === this.#draggedListId) {
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
      this.#clearSidebarHighlight()
      return
    }
    e.preventDefault()
    e.stopPropagation()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    this.#showSidebarHighlight(targetId)
  }

  #startListDragWiring = () => {
    if (this.#ctx.signal.aborted) return
    this.#stopListDragWiring()
    let ac = new AbortController()
    // Clear the highlight when the pointer leaves every sidebar row (e.g. over
    // the editor or empty space) so a stale target is never shown.
    window.addEventListener(
      'dragover',
      (e) => {
        if (this.#dragKind !== 'list') return
        let target = e.target as HTMLElement | null
        if (!target?.closest?.('[data-list-id]')) this.#clearSidebarHighlight()
      },
      { capture: true, signal: ac.signal },
    )
    for (let row of Array.from(document.querySelectorAll<HTMLElement>('[data-list-id]'))) {
      row.addEventListener('dragover', (e) => this.#handleListDragOver(e as DragEvent, row), {
        signal: ac.signal,
      })
      row.addEventListener('drop', (e) => this.#handleListDrop(e as DragEvent, row), {
        signal: ac.signal,
      })
    }
    this.#listDragCleanup = () => ac.abort()
  }

  #handleListDragStart = (e: DragEvent, row: HTMLElement) => {
    let target = e.target as HTMLElement
    // The row action menu lives inside a draggable row. Never turn a menu
    // interaction (or a drag out of its inline panel) into a list merge.
    if (
      target.closest(
        'button, input, textarea, [contenteditable], [data-list-menu], [data-list-menu-button]',
      )
    ) {
      e.preventDefault()
      return
    }
    let sourceId = Number(row.dataset.listId)
    if (!Number.isFinite(sourceId)) return
    this.#dragKind = 'list'
    this.#draggedListId = sourceId
    this.#dragIndex = null
    this.#dropIndex = null
    this.#clearDragOver()
    this.#clearSidebarHighlight()
    // Synthetic drag events in some browsers (Firefox) carry a null
    // dataTransfer; the wiring must proceed regardless.
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'copy'
      e.dataTransfer.setData('text/x-list-id', String(sourceId))
      e.dataTransfer.setData('text/plain', `list:${sourceId}`)
    }
    this.#startListDragWiring()
  }

  #handleListDrop = async (e: DragEvent, row: HTMLElement) => {
    e.preventDefault()
    e.stopPropagation()
    if (this.#dragKind !== 'list' || this.#draggedListId === null) return
    let sourceId = this.#draggedListId
    let targetId = Number(row.dataset.listId)
    let sourceRow = document.querySelector<HTMLElement>(`[data-list-id="${sourceId}"]`)
    let sourceName = sidebarRowLabel(sourceRow, sourceId)
    let targetName = sidebarRowLabel(row, targetId)
    let sourceUpdatedAt = Number(sourceRow?.dataset.updatedAt)
    let count = this.#parseListCount(sourceRow)
    this.#cleanupListDrag()
    if (!Number.isFinite(targetId) || targetId === sourceId) {
      this.#ctx.update()
      return
    }

    let message =
      count !== null
        ? `Alle ${count} Einträge von "${sourceName}" in "${targetName}" kopieren?`
        : `Alle Einträge von "${sourceName}" in "${targetName}" kopieren?`
    // Use the shared styled dialog when the page mounts one (the /lists layout
    // does). Keep the blocking prompt as the fallback for headless/unit tests
    // that render the mixin without <ConfirmDelete />.
    let decision = requestConfirmDecision({
      message,
      title: 'Zusammenführen bestätigen',
      confirmLabel: 'Kopieren',
    })
    let accepted = decision
      ? await decision
      : typeof window !== 'undefined'
        ? window.confirm(message)
        : false
    if (this.#ctx.signal.aborted) return
    if (!accepted) {
      this.#ctx.update()
      return
    }

    // Flush pending edits when the loaded list is either side of the merge,
    // otherwise the frame reload would discard them.
    if (
      this.#ctx.getLoadedListId() !== null &&
      (this.#ctx.getLoadedListId() === sourceId || this.#ctx.getLoadedListId() === targetId)
    ) {
      let flushed = await this.#ctx.flush()
      if (this.#ctx.signal.aborted) return
      if (!flushed) {
        this.#ctx.update()
        return
      }
    }

    // Resolve the precondition *after* the flush: saving the open list bumps
    // its `updated_at`, so the sidebar snapshot taken before the flush would
    // fail the server's If-Match with a spurious 409. The loaded list's live
    // timestamp is authoritative; every other row keeps its server snapshot.
    let sourcePrecondition =
      this.#ctx.getLoadedListId() === sourceId && this.#ctx.getLoadedUpdatedAt() !== null
        ? this.#ctx.getLoadedUpdatedAt()
        : sourceUpdatedAt

    let headers = this.#ctx.getCsrfHeaders()
    if (Number.isFinite(sourcePrecondition)) headers['If-Match'] = String(sourcePrecondition)
    else delete headers['If-Match']

    try {
      let outcome = await mergeListRequest(headers, sourceId, targetId, this.#ctx.signal)
      if (this.#ctx.signal.aborted) return
      if (outcome.status === 'ok') {
        this.#ctx.reloadFrame()
      } else if (outcome.status === 'conflict') {
        let server = outcome.state
        if (server.id === this.#ctx.getLoadedListId()) {
          // The open list is the one that moved on, so the conflict banner's
          // actions (reload / overwrite) target the right row.
          this.#ctx.showConflict(server)
        } else {
          // A *different* list's source row changed since this page rendered.
          // The conflict banner hydrates and saves the loaded list, so using
          // it here would silently switch the editor to another list. Refresh
          // the stale sidebar snapshot and ask the user to drag again.
          if (sourceRow && Number.isFinite(server.updated_at)) {
            sourceRow.setAttribute('data-updated-at', String(server.updated_at))
          }
          this.#ctx.setSaveError(
            `Die Liste "${sourceName}" wurde zwischenzeitlich geändert. Bitte erneut ziehen.`,
          )
        }
        this.#ctx.update()
      } else if (outcome.status === 'not_found') {
        this.#ctx.setSaveError('Liste nicht gefunden')
        this.#ctx.update()
      } else if (outcome.status === 'bad_request') {
        this.#ctx.setSaveError(
          count === 0 ? 'Die Quellliste ist leer' : 'Zusammenführen nicht möglich',
        )
        this.#ctx.update()
      } else {
        this.#ctx.setSaveError(
          outcome.network
            ? 'Zusammenführen fehlgeschlagen (Netzwerkfehler)'
            : 'Zusammenführen fehlgeschlagen',
        )
        this.#ctx.update()
      }
    } catch {
      if (this.#ctx.signal.aborted) return
      this.#ctx.setSaveError('Zusammenführen fehlgeschlagen (Netzwerkfehler)')
      this.#ctx.update()
    }
  }

  // Delegated listener: catches dragstart on any sidebar row regardless of
  // when the rows enter the DOM (the frame content is spliced in after this
  // client entry mounts). The event bubbles from the row to the document.
  #onDocumentDragStart = (e: DragEvent) => {
    if (this.#dragKind === 'list') return
    let target = e.target as HTMLElement | null
    let row = target?.closest?.('[data-list-id]') as HTMLElement | null
    if (!row) return
    this.#handleListDragStart(e, row)
  }

  #onDocumentDragEnd = () => {
    if (this.#dragKind !== 'list') return
    this.#cleanupListDrag()
    this.#ctx.update()
  }

  handleDragEnd = () => {
    let dirty = this.#draggedEl !== null || this.#indicatorEl !== null || this.#dragIndex !== null
    this.#clearDragOver()
    this.#clearSidebarHighlight()
    this.#stopSidebarDragWiring()
    this.#dragIndex = null
    this.#dropIndex = null
    this.#dragKind = null
    if (dirty) this.#ctx.update()
  }
}
