import {
  clientEntry,
  css,
  on,
  ref,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
} from 'remix/component'
import { spring } from '@remix-run/ui/animation'
import { Glyph } from '../ui/theme/glyph/glyph.tsx'

import {
  previewMoveBlock,
  previewResizeBlockTime,
  type AppointmentLayoutBlock,
  type LayoutResult,
} from './schedule-layout.ts'
import {
  getTypeDragState,
  setTypeDragState,
  setPanelDropActive,
} from '../utils/appointtype-drag.ts'
import { interactionState } from './appointment-interaction-state.ts'
import { showToast } from './toast.ts'
import { clamp } from '../utils/math.ts'
import { prefersReducedMotion } from '../utils/motion.ts'

import {
  LABEL_WIDTH,
  DRAG_THRESHOLD,
  COLLISION_STATUS,
  SLOT_HEIGHT,
  type AppData,
  type DragState,
  type ResizeState,
  type GridMeasurement,
  type GestureKind,
} from './appointment-grid-types.ts'
import {
  handleMutationResponse,
  handleBatchMutationResponses,
  readData,
  computeVisibleDays,
  computeOfferingTimeRange,
  computeBookableSlots,
  copyAppt,
} from './appointment-grid-lib.ts'
import {
  gridWrapperStyle,
  headerRowStyle,
  cornerCellStyle,
  dayHeaderStyle,
  dayNameStyle,
  dayDateStyle,
  todayDayNameStyle,
  todayDayDateStyle,
  gridBodyStyle,
  timeColumnStyle,
  timeSlotRowStyle,
  timeLabelStyle,
  subTimeLabelStyle,
  dayColumnStyle,
  hourLineStyle,
  subHourLineStyle,
  blockBoxStyle,
  foreignBlockStyle,
  currentUserBlockStyle,
  draggingBlockStyle,
  blockTitleStyle,
  adminBlockInnerStyle,
  adminEmailStyle,
  hoveredBlockStyle,
  expandedTitleStyle,
  editingBlockStyle,
  hiddenStyle,
  inputStyle,
  draftBlockStyle,
  draftButtonsStyle,
  draftSaveButtonStyle,
  draftCancelButtonStyle,
  ghostBlockStyle,
  typeDragGhostStyle,
  resizeHandleStyle,
  activeResizeHandleStyle,
  startResizeHandleStyle,
  endResizeHandleStyle,
  trashcanZoneStyle,
  trashcanVisibleStyle,
  trashcanHoverStyle,
  nonOfferingSlotStyle,
  emptyStateWrapperStyle,
  emptyStateTextStyle,
} from './appointment-grid-styles.ts'

type AppointmentGridProps = {
  /**
   * Serializable grid data. The page passes it so the server renders the real
   * layout (guide 05 § "Progressive enhancement"); client-only mounts and tests
   * may omit it and fall back to the embedded `#appointment-data` script.
   */
  data?: AppData
}

type AppointmentGridOfferingRange = {
  startMin: number
  endMin: number
}

/**
 * Stable context shared by the grid controllers. Every render-derived value is
 * reached through a getter so a frame reload that refreshes `handle.props.data`
 * while the client entry survives is observed by event handlers without
 * rebuilding any controller.
 */
type AppointmentGridControllerContext = {
  currentData: () => AppData
  getVisibleDays: () => AppData['days']
  getOfferingRange: () => AppointmentGridOfferingRange
  getAppointmentHref: () => string
  getAppointmentTypesHref: () => string
  getSelectedResourceId: () => number
  getCsrfToken: () => string
  reloadAfterMutation: () => void
  update: () => Promise<AbortSignal>
  queueTask: (task: (signal: AbortSignal) => void) => void
  syncInteractionState: () => void
  signal: AbortSignal
}

type AppointmentGridGestureContext = AppointmentGridControllerContext & {
  isDraftActive: () => boolean
  isEditing: () => boolean
  requestEdit: (appointment: AppointmentLayoutBlock) => void
}

type AppointmentTypeDragContext = AppointmentGridControllerContext & {
  isGestureActive: () => boolean
  isDraftActive: () => boolean
  isEditing: () => boolean
  measureGrid: () => GridMeasurement | null
}

type AppointmentDraftEditContext = AppointmentGridControllerContext & {
  isGestureActive: () => boolean
  cancelSettleAnimation: () => void
}

type TypeDragPreview = {
  date: number
  startMinute: number
  dayIdx: number
}

type DraftState = {
  active: boolean
  dayIdx: number
  start: number
  end: number
}

/**
 * Owns drag/resize gesture state, hit testing, placement previews, velocity
 * sampling, spring settlement, and the gesture's temporary window listeners.
 *
 * The controller itself is passed to the grid body's `mix` prop. Its
 * browser-only `ref` descriptor captures the live grid body; all other
 * browser work happens from pointer/event callbacks after a gesture starts.
 */
export class AppointmentGridGestureController implements Mixable<HTMLElement> {
  readonly #ctx: AppointmentGridGestureContext
  #preview: LayoutResult | null = null
  #dragState: DragState | null = null
  #resizeState: ResizeState | null = null
  #activeGesture: GestureKind | null = null
  #gestureWindowEvents: AbortController | null = null
  #gridBodyElement: HTMLElement | null = null
  #draggedBlockOffset = { x: 0, y: 0 }
  #dragVelocity = { x: 0, y: 0 }
  #lastOffsetSample = { x: 0, y: 0, t: 0 }
  #isOverTrashcan = false
  #isOverTypesPanel = false
  #settleAnimation: Animation | null = null
  #lastClick = { time: 0, blockId: -1 }
  #sidebarColElement: HTMLElement | null = null
  #sidebarElement: HTMLElement | null = null
  #trashcanElement: HTMLElement | null = null

  constructor(ctx: AppointmentGridGestureContext) {
    this.#ctx = ctx
  }

  [toMixin](): MixInput<HTMLElement> {
    return ref<HTMLElement>(this.#bindGridBody)
  }

  get activeGesture(): GestureKind | null {
    return this.#activeGesture
  }

  get dragState(): DragState | null {
    return this.#dragState
  }

  get resizeState(): ResizeState | null {
    return this.#resizeState
  }

  get preview(): LayoutResult | null {
    return this.#preview
  }

  get draggedBlockOffset(): Readonly<{ x: number; y: number }> {
    return this.#draggedBlockOffset
  }

  get isOverTrashcan(): boolean {
    return this.#isOverTrashcan
  }

  get isOverTypesPanel(): boolean {
    return this.#isOverTypesPanel
  }

  get isGestureActive(): boolean {
    return this.#activeGesture !== null
  }

  readonly #bindGridBody = (element: HTMLElement, signal: AbortSignal): void => {
    this.#gridBodyElement = element
    signal.addEventListener(
      'abort',
      () => {
        if (this.#gridBodyElement === element) this.#gridBodyElement = null
      },
      { once: true },
    )
  }

  readonly registerTrashcanElement = (element: Element | null): void => {
    if (element instanceof HTMLElement) this.#trashcanElement = element
  }

  measureGrid(): GridMeasurement | null {
    let element = this.#gridBodyElement
    if (!element) return null
    let rect = element.getBoundingClientRect()
    let numDays = this.#ctx.getVisibleDays().length || 1
    return {
      dayWidth: Math.max(1, (rect.width - LABEL_WIDTH) / numDays),
      labelWidth: LABEL_WIDTH,
      left: rect.left,
      rowHeight: SLOT_HEIGHT,
      top: rect.top,
    }
  }

  handleBlockPointerDown(appt: AppointmentLayoutBlock, event: PointerEvent): void {
    // Ignore if gesture active, draft active, editing, or right-click
    if (
      this.#activeGesture ||
      this.#ctx.isDraftActive() ||
      this.#ctx.isEditing() ||
      event.button !== 0
    )
      return
    // Ignore if target is an input or button
    if (
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement ||
      event.target instanceof HTMLButtonElement
    )
      return

    // Foreign blocks are read-only for non-admin users
    let data = this.#ctx.currentData()
    if (!data.isAdmin && data.currentUserId > 0 && appt.user_id !== data.currentUserId) return

    // Detect double-click via timing (preventDefault kills native dblclick)
    let now = Date.now()
    if (now - this.#lastClick.time < 350 && this.#lastClick.blockId === appt.id) {
      this.#lastClick.time = 0
      this.#ctx.requestEdit(appt)
      return
    }
    this.#lastClick.time = now
    this.#lastClick.blockId = appt.id

    event.preventDefault()
    this.#startDrag(appt, event)
  }

  startResize(appt: AppointmentLayoutBlock, edge: 'start' | 'end', event: PointerEvent): void {
    if (this.#activeGesture || !this.#gridBodyElement) return
    this.cancelSettleAnimation()
    try {
      let grid = this.measureGrid()
      if (!grid) return
      let data = this.#ctx.currentData()
      let offeringRange = this.#ctx.getOfferingRange()

      this.#resizeState = {
        active: true,
        blockId: appt.id,
        edge,
        grid,
        moved: false,
        offsetY:
          event.clientY -
          (grid.top +
            (((edge === 'end' ? appt.end_min : appt.start_min) - offeringRange.startMin) / 60) *
              grid.rowHeight),
        originalBlock: copyAppt(appt),
        originalBlocks: data.appointments.map(copyAppt),
        pointerId: event.pointerId,
        startY: event.clientY,
      }
      this.#activeGesture = 'resize'
      this.#ctx.syncInteractionState()
      this.#bindWindowEvents()
    } catch (e) {
      console.error('[AppointmentGrid] startResize error:', e)
      this.#cancelResize()
      return
    }
    void this.#ctx.update()
  }

  cancelSettleAnimation(): void {
    this.#settleAnimation?.cancel()
    this.#settleAnimation = null
  }

  dispose(): void {
    this.#unbindWindowEvents()
    this.cancelSettleAnimation()
    this.#dragState = null
    this.#resizeState = null
    this.#preview = null
    this.#activeGesture = null
    this.#isOverTrashcan = false
    this.#isOverTypesPanel = false
    this.#draggedBlockOffset.x = 0
    this.#draggedBlockOffset.y = 0
    this.#sidebarColElement = null
    this.#sidebarElement = null
    setPanelDropActive(false)
  }

  #startDrag(appt: AppointmentLayoutBlock, event: PointerEvent): void {
    if (!this.#gridBodyElement) return
    this.cancelSettleAnimation()

    let grid = this.measureGrid()
    if (!grid) return
    let data = this.#ctx.currentData()
    let visibleDays = this.#ctx.getVisibleDays()
    let offeringRange = this.#ctx.getOfferingRange()
    let dayIdx = visibleDays.findIndex((d) => d.date === appt.date)
    if (dayIdx === -1) dayIdx = 0

    let blockLeft = grid.left + grid.labelWidth + dayIdx * grid.dayWidth
    let blockTop = grid.top + ((appt.start_min - offeringRange.startMin) / 60) * grid.rowHeight

    this.#dragState = {
      active: true,
      blockId: appt.id,
      grid,
      moved: false,
      offsetX: event.clientX - blockLeft,
      offsetY: event.clientY - blockTop,
      originalBlocks: data.appointments.map(copyAppt),
      placement: { date: appt.date, startMinute: appt.start_min },
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    }
    this.#activeGesture = 'drag'
    this.#ctx.syncInteractionState()
    // Reset release-velocity sampling for this gesture.
    this.#dragVelocity = { x: 0, y: 0 }
    this.#lastOffsetSample = {
      x: this.#draggedBlockOffset.x,
      y: this.#draggedBlockOffset.y,
      t: performance.now(),
    }
    this.#bindWindowEvents()
    void this.#ctx.update()
  }

  #moveDrag(event: PointerEvent): void {
    let dragState = this.#dragState
    if (!dragState || dragState.pointerId !== event.pointerId) return

    let distance = Math.hypot(event.clientX - dragState.startX, event.clientY - dragState.startY)
    if (!dragState.moved && distance < DRAG_THRESHOLD) return

    dragState.moved = true
    event.preventDefault()

    // Check if pointer is over the trashcan zone
    if (this.#trashcanElement) {
      let rect = this.#trashcanElement.getBoundingClientRect()
      let overTrashcan =
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom
      if (overTrashcan !== this.#isOverTrashcan) {
        this.#isOverTrashcan = overTrashcan
        if (this.#preview) this.#preview = null
        void this.#ctx.update()
      }
    }

    // Check if pointer is over the left column below the sidebar (types panel area)
    if (!this.#sidebarColElement) {
      this.#sidebarColElement = document.querySelector<HTMLElement>('[data-sidebar-col]')
    }
    if (!this.#sidebarElement) {
      this.#sidebarElement = document.querySelector<HTMLElement>('[data-appointment-sidebar]')
    }
    if (this.#sidebarColElement && this.#sidebarElement) {
      let colRect = this.#sidebarColElement.getBoundingClientRect()
      let sidebarRect = this.#sidebarElement.getBoundingClientRect()
      let overPanel =
        event.clientX >= colRect.left &&
        event.clientX <= colRect.right &&
        event.clientY > sidebarRect.bottom &&
        event.clientY <= colRect.bottom
      if (overPanel !== this.#isOverTypesPanel) {
        this.#isOverTypesPanel = overPanel
        setPanelDropActive(overPanel)
        if (this.#preview) this.#preview = null
        void this.#ctx.update()
      }
    }

    let visibleDays = this.#ctx.getVisibleDays()

    // When over trashcan or types panel, skip placement preview.
    // Still update draggedBlockOffset so the block tracks the cursor visually.
    if (this.#isOverTrashcan || this.#isOverTypesPanel) {
      if (this.#isOverTypesPanel) {
        let currentDrag = this.#dragState!
        let snappedDay = visibleDays.findIndex((d) => d.date === currentDrag.placement.date)
        if (snappedDay === -1) snappedDay = 0
        let snappedBlockLeft =
          currentDrag.grid.left +
          currentDrag.grid.labelWidth +
          snappedDay * currentDrag.grid.dayWidth
        let snappedBlockTop =
          currentDrag.grid.top +
          (currentDrag.placement.startMinute / 60) * currentDrag.grid.rowHeight
        this.#draggedBlockOffset.x = event.clientX - currentDrag.offsetX - snappedBlockLeft
        this.#draggedBlockOffset.y = event.clientY - currentDrag.offsetY - snappedBlockTop
        this.#recordDragVelocity(this.#draggedBlockOffset.x, this.#draggedBlockOffset.y)
        void this.#ctx.update()
      }
      return
    }

    let offeringRange = this.#ctx.getOfferingRange()
    let nextPlacement = this.#pointerToPlacement(event, dragState.grid, visibleDays)
    if (!nextPlacement) return

    // Compute visual offset for sub-cell snapping
    let snappedDay = visibleDays.findIndex((d) => d.date === nextPlacement.date)
    if (snappedDay === -1) snappedDay = 0
    let snappedBlockLeft =
      dragState.grid.left + dragState.grid.labelWidth + snappedDay * dragState.grid.dayWidth
    let snappedBlockTop =
      dragState.grid.top + (nextPlacement.startMinute / 60) * dragState.grid.rowHeight
    this.#draggedBlockOffset.x = event.clientX - dragState.offsetX - snappedBlockLeft
    this.#draggedBlockOffset.y = event.clientY - dragState.offsetY - snappedBlockTop
    this.#recordDragVelocity(this.#draggedBlockOffset.x, this.#draggedBlockOffset.y)

    // Check if placement actually changed
    if (
      nextPlacement.date === dragState.placement.date &&
      nextPlacement.startMinute === dragState.placement.startMinute
    ) {
      void this.#ctx.update()
      return
    }

    try {
      let nextPreview = previewMoveBlock(
        dragState.originalBlocks,
        dragState.blockId,
        nextPlacement,
        { minimumMinute: offeringRange.startMin, dayMinutes: offeringRange.endMin },
      )

      if (nextPreview.unresolved) {
        void this.#ctx.update()
        return
      }

      dragState.placement = nextPlacement
      this.#preview = nextPreview
      void this.#ctx.update()
    } catch {
      this.#cancelDrag()
    }
  }

  #recordDragVelocity(x: number, y: number): void {
    let now = performance.now()
    let dt = now - this.#lastOffsetSample.t
    if (dt < 8) return
    this.#dragVelocity.x = (x - this.#lastOffsetSample.x) / dt
    this.#dragVelocity.y = (y - this.#lastOffsetSample.y) / dt
    this.#lastOffsetSample = { x, y, t: now }
  }

  /**
   * Spring velocity (progress units per second, clamped to ±20 like the
   * guide's drag-release demo) along the offset axis with the larger
   * distance. The spring runs from the drop offset toward 0, so a shrinking
   * offset means positive velocity.
   */
  #settleVelocity(fromX: number, fromY: number): number {
    let useX = Math.abs(fromX) >= Math.abs(fromY)
    let distance = Math.max(useX ? Math.abs(fromX) : Math.abs(fromY), 1)
    let velocity = useX ? this.#dragVelocity.x : this.#dragVelocity.y
    return clamp((-velocity * 1000) / distance, -20, 20)
  }

  /**
   * Animate a dropped block from its last drag offset into its committed
   * slot with a spring. WAAPI overrides the inline transform during play;
   * the rendered inline value is already `none`, so the block rests in its
   * slot when the animation ends. Degradation is graceful: if a refresh
   * rebuilds the node mid-animation, the block just appears in place.
   */
  #startSettleAnimation(blockId: number): void {
    this.cancelSettleAnimation()
    if (prefersReducedMotion()) return
    let fromX = this.#draggedBlockOffset.x
    let fromY = this.#draggedBlockOffset.y
    if (fromX === 0 && fromY === 0) return
    let node = this.#gridBodyElement?.querySelector<HTMLElement>(`[data-block-id="${blockId}"]`)
    if (!node) return
    let animation = node.animate(
      [
        { transform: `translate(${fromX.toFixed(1)}px, ${fromY.toFixed(1)}px)` },
        { transform: 'none' },
      ],
      { ...spring('snappy', { velocity: this.#settleVelocity(fromX, fromY) }) },
    )
    this.#settleAnimation = animation
    animation.finished
      .catch(() => {})
      .finally(() => {
        if (this.#settleAnimation === animation) this.#settleAnimation = null
      })
  }

  #cancelDrag(): void {
    this.#unbindWindowEvents()
    if (this.#dragState?.blockId) this.#startSettleAnimation(this.#dragState.blockId)
    this.#draggedBlockOffset.x = 0
    this.#draggedBlockOffset.y = 0
    this.#preview = null
    this.#dragState = null
    this.#activeGesture = null
    this.#isOverTrashcan = false
    this.#isOverTypesPanel = false
    setPanelDropActive(false)
    this.#sidebarColElement = null
    this.#sidebarElement = null
    this.#ctx.syncInteractionState()
    void this.#ctx.update()
  }

  async #endDrag(event: PointerEvent): Promise<void> {
    let dragState = this.#dragState
    if (!dragState || dragState.pointerId !== event.pointerId) return

    this.#unbindWindowEvents()

    let blockId = dragState.blockId
    let wasMoved = dragState.moved
    let wasOverTrashcan = this.#isOverTrashcan
    let wasOverTypesPanel = this.#isOverTypesPanel
    // Capture title before dragState is nulled (used in types panel drop)
    let draggedTitle = dragState.originalBlocks.find((b) => b.id === blockId)?.title

    // Settle the block into its committed slot — except on trashcan or
    // types-panel drops, where the block is deleted or replaced.
    if (!(wasOverTrashcan || wasOverTypesPanel)) this.#startSettleAnimation(blockId)
    this.#draggedBlockOffset.x = 0
    this.#draggedBlockOffset.y = 0
    this.#dragState = null
    this.#isOverTrashcan = false
    this.#isOverTypesPanel = false
    setPanelDropActive(false)

    // Drop on trashcan → delete appointment
    if (wasOverTrashcan && blockId) {
      this.#activeGesture = null
      this.#ctx.syncInteractionState()
      let csrfToken = this.#ctx.getCsrfToken()
      this.#preview = null
      void this.#ctx.update()
      fetch(`${this.#ctx.getAppointmentHref()}/${blockId}`, {
        method: 'DELETE',
        headers: {
          Accept: 'application/json',
          'X-Csrf-Token': csrfToken,
        },
        signal: this.#ctx.signal,
      })
        .then((r) => {
          if (this.#ctx.signal.aborted) return
          if (handleMutationResponse(r, this.#ctx.reloadAfterMutation)) return
        })
        .catch((err) => {
          if (this.#ctx.signal.aborted) return
          console.warn('Failed to delete appointment:', err)
        })
      return
    }

    // Drop on types panel → create type from appointment title
    if (wasOverTypesPanel && blockId && draggedTitle) {
      this.#activeGesture = null
      this.#ctx.syncInteractionState()
      let csrfToken = this.#ctx.getCsrfToken()
      this.#preview = null
      void this.#ctx.update()
      fetch(this.#ctx.getAppointmentTypesHref(), {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Csrf-Token': csrfToken,
        },
        body: JSON.stringify({ title: draggedTitle }),
        signal: this.#ctx.signal,
      })
        .then((r) => {
          if (this.#ctx.signal.aborted) return
          if (r.ok) this.#ctx.reloadAfterMutation()
          else showToast('Fehler beim Erstellen des Typs.')
        })
        .catch((err) => {
          if (err instanceof DOMException && err.name === 'AbortError') return
          if (this.#ctx.signal.aborted) return
          showToast('Fehler beim Erstellen des Typs.')
        })
      return
    }

    let finalPreview = wasMoved && this.#preview && !this.#preview.unresolved ? this.#preview : null

    if (finalPreview) {
      event.preventDefault()
      // Save ALL changed blocks from solver result — wait for all PATCHes before reload
      let saves: Promise<Response>[] = []
      let csrfToken = this.#ctx.getCsrfToken()
      for (let change of finalPreview.changes) {
        if ((change.kind === 'moved' || change.kind === 'resized') && change.after) {
          saves.push(this.#saveBlockPosition(change.id, change.after, csrfToken))
        }
      }
      this.#preview = null
      void this.#ctx.update()
      if (saves.length > 0) {
        let results = await Promise.allSettled(saves)
        // The entry may have been disposed while the PATCHes were in flight.
        if (this.#ctx.signal.aborted) return
        this.#activeGesture = null
        this.#ctx.syncInteractionState()
        handleBatchMutationResponses(results, this.#ctx.reloadAfterMutation)
      } else {
        this.#activeGesture = null
        this.#ctx.syncInteractionState()
      }
      return
    }

    if (this.#preview) {
      this.#activeGesture = null
      this.#ctx.syncInteractionState()
      this.#preview = null
      void this.#ctx.update()
      return
    }

    this.#activeGesture = null
    this.#ctx.syncInteractionState()
    void this.#ctx.update()
  }

  #moveResize(event: PointerEvent): void {
    let resizeState = this.#resizeState
    if (!resizeState || resizeState.pointerId !== event.pointerId) return

    let distance = Math.abs(event.clientY - resizeState.startY)
    if (!resizeState.moved && distance < DRAG_THRESHOLD) return

    resizeState.moved = true
    event.preventDefault()

    try {
      let edgeMinute = this.#pointerToResizeMinute(event, resizeState)
      let offeringRange = this.#ctx.getOfferingRange()
      let nextPreview = previewResizeBlockTime(
        resizeState.originalBlocks,
        resizeState.blockId,
        { edge: resizeState.edge, minute: edgeMinute },
        { minimumMinute: offeringRange.startMin, dayMinutes: offeringRange.endMin },
      )

      if (nextPreview.unresolved) return

      this.#preview = nextPreview
      void this.#ctx.update()
    } catch {
      this.#cancelResize()
    }
  }

  #cancelResize(): void {
    this.#unbindWindowEvents()
    this.#preview = null
    this.#resizeState = null
    this.#activeGesture = null
    this.#ctx.syncInteractionState()
    void this.#ctx.update()
  }

  async #endResize(event: PointerEvent): Promise<void> {
    let resizeState = this.#resizeState
    if (!resizeState || resizeState.pointerId !== event.pointerId) return

    this.#unbindWindowEvents()
    let finalPreview =
      resizeState.moved && this.#preview && !this.#preview.unresolved ? this.#preview : null
    this.#resizeState = null

    if (finalPreview) {
      event.preventDefault()
      let saves: Promise<Response>[] = []
      let csrfToken = this.#ctx.getCsrfToken()
      for (let change of finalPreview.changes) {
        if ((change.kind === 'resized' || change.kind === 'moved') && change.after) {
          saves.push(this.#saveBlockPosition(change.id, change.after, csrfToken))
        }
      }
      this.#preview = null
      void this.#ctx.update()
      if (saves.length > 0) {
        let results = await Promise.allSettled(saves)
        // The entry may have been disposed while the PATCHes were in flight.
        if (this.#ctx.signal.aborted) return
        this.#activeGesture = null
        this.#ctx.syncInteractionState()
        handleBatchMutationResponses(results, this.#ctx.reloadAfterMutation)
      } else {
        this.#activeGesture = null
        this.#ctx.syncInteractionState()
      }
      return
    }

    if (this.#preview) {
      this.#activeGesture = null
      this.#ctx.syncInteractionState()
      this.#preview = null
      void this.#ctx.update()
      return
    }

    this.#activeGesture = null
    this.#ctx.syncInteractionState()
    void this.#ctx.update()
  }

  // ── Window event binding ──

  #bindWindowEvents(): void {
    // One controller per gesture: the listeners end with the gesture and are
    // also aborted from `handle.signal` when the entry is disposed.
    this.#unbindWindowEvents()
    let events = new AbortController()
    this.#gestureWindowEvents = events
    window.addEventListener('pointermove', this.#onWindowPointerMove, { signal: events.signal })
    window.addEventListener('pointerup', this.#onWindowPointerEnd, { signal: events.signal })
    window.addEventListener('pointercancel', this.#onWindowPointerCancel, {
      signal: events.signal,
    })
  }

  #unbindWindowEvents(): void {
    this.#gestureWindowEvents?.abort()
    this.#gestureWindowEvents = null
  }

  readonly #onWindowPointerMove = (event: PointerEvent): void => {
    if (this.#activeGesture === 'drag') {
      this.#moveDrag(event)
    } else if (this.#activeGesture === 'resize') {
      this.#moveResize(event)
    }
  }

  readonly #onWindowPointerEnd = (event: PointerEvent): void => {
    if (this.#activeGesture === 'drag') {
      void this.#endDrag(event)
    } else if (this.#activeGesture === 'resize') {
      void this.#endResize(event)
    }
  }

  readonly #onWindowPointerCancel = (): void => {
    // pointercancel = system interrupted gesture — revert, don't save
    if (this.#activeGesture === 'drag') {
      this.#cancelDrag()
    } else if (this.#activeGesture === 'resize') {
      this.#cancelResize()
    }
  }

  // ── Save ──

  #saveBlockPosition(
    id: number,
    after: AppointmentLayoutBlock,
    csrfToken: string,
  ): Promise<Response> {
    return fetch(`${this.#ctx.getAppointmentHref()}/${id}`, {
      method: 'PATCH',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Csrf-Token': csrfToken,
      },
      body: JSON.stringify({
        date: after.date,
        start_min: after.start_min,
        end_min: after.end_min,
      }),
      signal: this.#ctx.signal,
    })
  }

  // ── Pointer helpers ──

  #pointerToPlacement(
    event: PointerEvent,
    grid: GridMeasurement,
    days: AppData['days'],
  ): { date: number; startMinute: number } | null {
    let blockLeft = event.clientX - (this.#dragState?.offsetX ?? 0)
    let blockTop = event.clientY - (this.#dragState?.offsetY ?? 0)

    let rawDay = (blockLeft - grid.left - grid.labelWidth) / grid.dayWidth
    let dayIdx = clamp(Math.round(rawDay), 0, days.length - 1)
    let date = days[dayIdx]?.date
    if (!date) return null

    let offeringRange = this.#ctx.getOfferingRange()
    // Grid rows begin at currentOfferingStartMin, so add the offset
    let rawMinute = ((blockTop - grid.top) / grid.rowHeight) * 60 + offeringRange.startMin
    let snappedMinute = Math.round(rawMinute / 15) * 15
    let startMinute = clamp(snappedMinute, offeringRange.startMin, offeringRange.endMin - 15)

    return { date, startMinute }
  }

  #pointerToResizeMinute(event: PointerEvent, state: ResizeState): number {
    let edgeY = event.clientY - state.offsetY
    let offeringRange = this.#ctx.getOfferingRange()
    // Grid rows begin at currentOfferingStartMin, so add the offset
    let rawMinute = ((edgeY - state.grid.top) / state.grid.rowHeight) * 60 + offeringRange.startMin
    let snapped = Math.round(rawMinute / 15) * 15

    if (state.edge === 'start') {
      return clamp(snapped, offeringRange.startMin, state.originalBlock.end_min - 15)
    }
    return clamp(snapped, state.originalBlock.start_min + 15, offeringRange.endMin)
  }
}

/**
 * Owns type-drag preview state, document pointer listeners, grid snapping,
 * and the appointment POST/error handling for drops from the types panel.
 *
 * The controller is passed directly to the grid body's `mix` prop; its
 * browser-only `ref` installs the entry-lifetime document listeners once via
 * `handle.signal`, so disposal/cancellation removes them without ever touching
 * `document` during setup or `[toMixin]()`.
 */
export class AppointmentTypeDragController implements Mixable<HTMLElement> {
  readonly #ctx: AppointmentTypeDragContext
  #typeDragPreview: TypeDragPreview | null = null
  #documentEvents: AbortController | null = null

  constructor(ctx: AppointmentTypeDragContext) {
    this.#ctx = ctx
  }

  [toMixin](): MixInput<HTMLElement> {
    return ref<HTMLElement>(this.#bindHost)
  }

  get typeDragPreview(): TypeDragPreview | null {
    return this.#typeDragPreview
  }

  dispose(): void {
    this.#unbindDocumentEvents()
    this.#typeDragPreview = null
    if (getTypeDragState()) setTypeDragState(null)
    setPanelDropActive(false)
  }

  readonly #bindHost = (_host: HTMLElement, hostSignal: AbortSignal): void => {
    this.#unbindDocumentEvents()
    if (this.#ctx.signal.aborted || hostSignal.aborted) return

    // Document-level type drag listeners belong to the host binding but must
    // also stop on entry disposal (handle.signal), matching the previous
    // entry-lifetime listeners.
    let events = new AbortController()
    this.#documentEvents = events
    let abort = () => events.abort()
    hostSignal.addEventListener('abort', abort, { once: true })
    this.#ctx.signal.addEventListener('abort', abort, { once: true })
    events.signal.addEventListener(
      'abort',
      () => {
        hostSignal.removeEventListener('abort', abort)
        this.#ctx.signal.removeEventListener('abort', abort)
        if (this.#documentEvents === events) this.#documentEvents = null
      },
      { once: true },
    )

    document.addEventListener('pointermove', this.#onDocumentPointerMove, {
      signal: events.signal,
    })
    document.addEventListener('pointerup', this.#onDocumentPointerUp, {
      signal: events.signal,
    })
    document.addEventListener('pointercancel', this.#onDocumentPointerCancel, {
      signal: events.signal,
    })
  }

  #unbindDocumentEvents(): void {
    this.#documentEvents?.abort()
    this.#documentEvents = null
  }

  readonly #onDocumentPointerMove = (event: PointerEvent): void => {
    // Never preview while a drag/resize gesture, draft, or rename edit is active.
    if (this.#ctx.isGestureActive() || this.#ctx.isDraftActive() || this.#ctx.isEditing()) return
    let state = getTypeDragState()
    if (!state?.active) return
    let grid = this.#ctx.measureGrid()
    if (!grid) return
    let visibleDays = this.#ctx.getVisibleDays()
    let offeringRange = this.#ctx.getOfferingRange()

    // Compute snapped grid position (cursor point, no offset since not dragging a block)
    let rawDay = (event.clientX - grid.left - grid.labelWidth) / grid.dayWidth
    let dayIdx = clamp(Math.round(rawDay), 0, visibleDays.length - 1)
    let date = visibleDays[dayIdx]?.date
    if (!date) {
      this.#clearTypeDragPreview()
      return
    }

    let rawMinute = ((event.clientY - grid.top) / grid.rowHeight) * 60 + offeringRange.startMin
    let startMinute = clamp(
      Math.round(rawMinute / 15) * 15,
      offeringRange.startMin,
      offeringRange.endMin - 15,
    )

    if (
      this.#typeDragPreview &&
      this.#typeDragPreview.date === date &&
      this.#typeDragPreview.startMinute === startMinute
    )
      return

    this.#typeDragPreview = { date, startMinute, dayIdx }
    void this.#ctx.update()
  }

  readonly #onDocumentPointerUp = (_event: PointerEvent): void => {
    let state = getTypeDragState()
    if (!state?.active) return

    let typePreview = this.#typeDragPreview
    this.#clearTypeDragPreview()

    if (typePreview) {
      let csrfToken = this.#ctx.getCsrfToken()
      fetch(this.#ctx.getAppointmentHref(), {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Csrf-Token': csrfToken,
        },
        body: JSON.stringify({
          typeId: state.typeId,
          date: typePreview.date,
          start_min: typePreview.startMinute,
          resource_id: this.#ctx.getSelectedResourceId(),
        }),
        signal: this.#ctx.signal,
      })
        .then((r) => {
          if (this.#ctx.signal.aborted) return
          if (handleMutationResponse(r, this.#ctx.reloadAfterMutation)) return
          showToast('Fehler beim Erstellen des Termins.')
        })
        .catch((err) => {
          if (err instanceof DOMException && err.name === 'AbortError') return
          if (this.#ctx.signal.aborted) return
          showToast('Fehler beim Erstellen des Termins.')
        })
    }

    setTypeDragState(null)
  }

  readonly #onDocumentPointerCancel = (): void => {
    this.#clearTypeDragPreview()
    if (getTypeDragState()) setTypeDragState(null)
  }

  #clearTypeDragPreview(): void {
    if (this.#typeDragPreview) {
      this.#typeDragPreview = null
      void this.#ctx.update()
    }
  }
}

/**
 * Owns appointment draft/rename state, input registration, focus queues, and
 * the create/rename fetch mutations.
 *
 * The controller is passed directly to the grid body's `mix` prop. Input
 * registration uses stable controller callbacks so built-in `ref` descriptors
 * keep their identity across renders; no custom mixin factory is created while
 * rendering.
 */
export class AppointmentDraftEditController implements Mixable<HTMLElement> {
  readonly #ctx: AppointmentDraftEditContext
  #draftInput: HTMLTextAreaElement | null = null
  #renameInputs = new Map<number, HTMLTextAreaElement>()
  #renameInputSignals = new Map<number, AbortSignal>()
  #renameInputRefs = new Map<number, (element: Element, signal: AbortSignal) => void>()
  #draftState: DraftState = { active: false, dayIdx: 0, start: 0, end: 60 }
  #editingId: number | null = null

  constructor(ctx: AppointmentDraftEditContext) {
    this.#ctx = ctx
  }

  [toMixin](): MixInput<HTMLElement> {
    return ref<HTMLElement>(this.#bindHost)
  }

  get draftState(): DraftState {
    return this.#draftState
  }

  get editingId(): number | null {
    return this.#editingId
  }

  get isDraftActive(): boolean {
    return this.#draftState.active
  }

  get isEditing(): boolean {
    return this.#editingId !== null
  }

  get isInteractionActive(): boolean {
    return this.#draftState.active || this.#editingId !== null
  }

  readonly #bindHost = (_host: HTMLElement, signal: AbortSignal): void => {
    signal.addEventListener(
      'abort',
      () => {
        this.#draftInput = null
        this.#renameInputs.clear()
        this.#renameInputSignals.clear()
      },
      { once: true },
    )
  }

  readonly registerDraftInput = (element: Element, signal: AbortSignal): void => {
    if (!(element instanceof HTMLTextAreaElement)) return
    this.#draftInput = element
    signal.addEventListener(
      'abort',
      () => {
        if (this.#draftInput === element) this.#draftInput = null
      },
      { once: true },
    )
  }

  /**
   * Return one stable ref callback per appointment row. A row's hidden
   * textarea can be re-bound when conditional mix entries shift its descriptor
   * index; caching the callback avoids rebuilding a per-row mixin type while
   * still replacing the registered node on each insertion.
   */
  getRenameInputRef(id: number): (element: Element, signal: AbortSignal) => void {
    let callback = this.#renameInputRefs.get(id)
    if (callback) return callback
    callback = (element: Element, signal: AbortSignal): void => {
      if (!(element instanceof HTMLTextAreaElement)) return
      this.#renameInputs.set(id, element)
      this.#renameInputSignals.set(id, signal)
      signal.addEventListener(
        'abort',
        () => {
          if (this.#renameInputSignals.get(id) !== signal) return
          this.#renameInputSignals.delete(id)
          if (this.#renameInputs.get(id) === element) this.#renameInputs.delete(id)
        },
        { once: true },
      )
    }
    this.#renameInputRefs.set(id, callback)
    return callback
  }

  startDraft(dayIdx: number, startMin: number): void {
    if (this.#draftState.active || this.#ctx.isGestureActive()) return
    this.#draftState.active = true
    this.#ctx.syncInteractionState()
    this.#draftState.dayIdx = dayIdx
    this.#draftState.start = startMin
    this.#draftState.end = startMin + 15
    void this.#ctx.update()
    this.#ctx.queueTask((signal) => {
      if (this.#ctx.signal.aborted || signal.aborted) return
      this.#draftInput?.focus()
    })
  }

  cancelDraft(): void {
    this.#draftState.active = false
    this.#ctx.syncInteractionState()
    void this.#ctx.update()
  }

  async commitDraft(): Promise<void> {
    if (!this.#draftState.active) return
    let title = (this.#draftInput?.value ?? '').trim()
    if (!title) {
      this.cancelDraft()
      return
    }

    let date = this.#ctx.getVisibleDays()[this.#draftState.dayIdx]?.date ?? 0
    let start = this.#draftState.start
    let end = this.#draftState.end
    let resourceId = this.#ctx.getSelectedResourceId()

    this.#draftState.active = false
    this.#ctx.syncInteractionState()
    void this.#ctx.update()

    try {
      let response = await fetch(this.#ctx.getAppointmentHref(), {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Csrf-Token': this.#ctx.getCsrfToken(),
        },
        body: JSON.stringify({
          title,
          date,
          start_min: start,
          end_min: end,
          resource_id: resourceId,
        }),
        signal: this.#ctx.signal,
      })
      if (this.#ctx.signal.aborted) return
      if (response.ok || response.status === COLLISION_STATUS || response.status === 403) {
        handleMutationResponse(response, this.#ctx.reloadAfterMutation)
      }
    } catch {
      if (this.#ctx.signal.aborted) return
      // silent
    }
  }

  startEdit(appt: { id: number; title: string }): void {
    if (this.#editingId !== null || this.#ctx.isGestureActive()) return
    this.#ctx.cancelSettleAnimation()
    this.#editingId = appt.id
    this.#ctx.syncInteractionState()
    void this.#ctx.update()
    this.#ctx.queueTask((signal) => {
      if (this.#ctx.signal.aborted || signal.aborted) return
      let input = this.#renameInputs.get(appt.id)
      if (input) {
        input.value = appt.title
        input.focus()
        input.select()
      }
    })
  }

  cancelEdit(): void {
    this.#editingId = null
    this.#ctx.syncInteractionState()
    void this.#ctx.update()
  }

  commitEdit(appt: { id: number; title: string }): void {
    if (this.#editingId !== appt.id) return

    let newTitle = this.#getEditValue(appt.id)
    if (!newTitle || newTitle === appt.title) {
      this.#editingId = null
      this.#ctx.syncInteractionState()
      void this.#ctx.update()
      return
    }

    let id = appt.id
    let csrfToken = this.#ctx.getCsrfToken()
    this.#editingId = null
    this.#ctx.syncInteractionState()
    void this.#ctx.update()

    fetch(`${this.#ctx.getAppointmentHref()}/${id}`, {
      method: 'PATCH',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Csrf-Token': csrfToken,
      },
      body: JSON.stringify({ title: newTitle }),
      signal: this.#ctx.signal,
    })
      .then((r) => {
        if (this.#ctx.signal.aborted) return
        if (handleMutationResponse(r, this.#ctx.reloadAfterMutation)) return
      })
      .catch((err) => {
        if (this.#ctx.signal.aborted) return
        console.warn('Failed to update appointment title:', err)
      })
  }

  dispose(): void {
    this.#draftState.active = false
    this.#editingId = null
    this.#draftInput = null
    this.#renameInputs.clear()
    this.#renameInputSignals.clear()
    this.#renameInputRefs.clear()
  }

  #getEditValue(apptId: number): string {
    let input = this.#renameInputs.get(apptId)
    return input ? input.value.trim() : ''
  }
}

export const AppointmentGrid = clientEntry(
  import.meta.url + '#AppointmentGrid',
  function AppointmentGrid(handle: Handle<AppointmentGridProps>) {
    let hoveredBlockId: number | null = null
    // Corrected to the browser's local calendar day after the first commit.
    let localTodayMs: number | null = null

    // Route hrefs (updated from data each render)
    let apptHref = ''
    let apptTypesHref = ''

    // Current visible days (computed from offerings) — updated each render
    let currentVisibleDays: AppData['days'] = []
    // Offering time range for positioning calculations — the grid rows start
    // at currentOfferingStartMin, so all absolute pixel positions must be
    // relative to this offset rather than absolute midnight.
    let currentOfferingStartMin = 0
    let currentOfferingEndMin = 1440

    /**
     * Grid data for the current render. Props are the server-rendered source;
     * `readData()` remains the DOM fallback for client-only mounts and tests.
     */
    function currentData(): AppData {
      return handle.props.data ?? readData()
    }

    /**
     * Every mutation refreshes the content frame (grid, sidebar, and the
     * nested appointment-types frame), not the whole document: the client
     * entry keeps its state and the page keeps its scroll position.
     */
    function reloadAfterMutation(): void {
      handle.frame.reload().catch(() => window.location.reload())
    }

    let gestureController!: AppointmentGridGestureController
    let typeDragController!: AppointmentTypeDragController
    let draftEditController!: AppointmentDraftEditController

    // Sync interaction state for SSE subscriber. Each controller only updates
    // its own state and calls this after a transition; the flag is derived from
    // all three interaction sources so partial state cannot overwrite it.
    function syncInteractionState(): void {
      interactionState.active =
        gestureController.isGestureActive || draftEditController.isInteractionActive
    }

    let baseContext: AppointmentGridControllerContext = {
      currentData,
      getVisibleDays: () => currentVisibleDays,
      getOfferingRange: () => ({
        startMin: currentOfferingStartMin,
        endMin: currentOfferingEndMin,
      }),
      getAppointmentHref: () => apptHref,
      getAppointmentTypesHref: () => apptTypesHref,
      getSelectedResourceId: () => currentData().selectedResourceId,
      getCsrfToken: () => currentData().csrfToken,
      reloadAfterMutation,
      update: () => handle.update(),
      queueTask: (task) => handle.queueTask(task),
      syncInteractionState,
      signal: handle.signal,
    }

    // Construct every controller once; the render function below only reads
    // state and invokes these stable instances.
    gestureController = new AppointmentGridGestureController({
      ...baseContext,
      isDraftActive: () => draftEditController.isDraftActive,
      isEditing: () => draftEditController.isEditing,
      requestEdit: (appointment) => draftEditController.startEdit(appointment),
    })
    draftEditController = new AppointmentDraftEditController({
      ...baseContext,
      isGestureActive: () => gestureController.isGestureActive,
      cancelSettleAnimation: () => gestureController.cancelSettleAnimation(),
    })
    typeDragController = new AppointmentTypeDragController({
      ...baseContext,
      isGestureActive: () => gestureController.isGestureActive,
      isDraftActive: () => draftEditController.isDraftActive,
      isEditing: () => draftEditController.isEditing,
      measureGrid: () => gestureController.measureGrid(),
    })

    // The server renders its UTC day (props) so hydration matches; after the
    // commit, move the "today" highlight to the browser's local day when the
    // two disagree (guide 05: browser-only setup belongs in a queued task).
    handle.queueTask(() => {
      if (handle.signal.aborted) return
      let serverToday = handle.props.data?.todayMs
      if (serverToday === undefined) return
      let now = new Date()
      let localToday = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
      if (localToday === serverToday) return
      localTodayMs = localToday
      void handle.update()
    })

    // Entry-lifetime cleanup. A frame reload disposes the entry mid-gesture
    // without a pointerup, so release gesture listeners and all transient
    // state or the SSE subscriber would never reload the grid again (guide 05
    // §"Async work and cancellation").
    handle.queueTask(() => {
      if (handle.signal.aborted) return
      handle.signal.addEventListener(
        'abort',
        () => {
          gestureController.dispose()
          draftEditController.dispose()
          typeDragController.dispose()
          syncInteractionState()
        },
        { once: true },
      )
    })

    return () => {
      let data = currentData()
      let days = data.days
      let offerings = data.offerings ?? []
      apptHref = data.appointmentHref ?? ''
      apptTypesHref = data.appointmentTypesHref ?? ''

      let todayMs =
        localTodayMs ??
        data.todayMs ??
        (() => {
          let t = new Date()
          return Date.UTC(t.getFullYear(), t.getMonth(), t.getDate())
        })()

      // Compute visible days from offerings
      let visibleDays = computeVisibleDays(days, offerings)

      // Check if there are any bookable days
      let hasNoOfferings = visibleDays.length === 0 || offerings.length === 0

      // Compute the set of bookable minutes across all visible days.
      // Only rows with at least one bookable slot on any day are rendered.
      // Exclude the currently-dragged/resized block for self-exclusion.
      let excludeApptId =
        gestureController.activeGesture === 'drag'
          ? gestureController.dragState?.blockId
          : gestureController.activeGesture === 'resize'
            ? gestureController.resizeState?.blockId
            : undefined
      let bookableAppts =
        excludeApptId !== undefined
          ? data.appointments.filter((a) => a.id !== excludeApptId)
          : data.appointments
      let { allBookableMinutes, bookableByDay } = computeBookableSlots(
        offerings,
        visibleDays,
        bookableAppts,
      )
      let offeringRange = computeOfferingTimeRange(offerings)

      // Store visible days and offering range for event handler access
      currentVisibleDays = visibleDays
      currentOfferingStartMin = offeringRange.startMin
      currentOfferingEndMin = offeringRange.endMin

      let dragState = gestureController.dragState
      let resizeState = gestureController.resizeState
      let preview = gestureController.preview
      let draftState = draftEditController.draftState
      let typeDragPreview = typeDragController.typeDragPreview

      // Use preview blocks if available, otherwise original appointments
      let sourceBlocks: AppointmentLayoutBlock[] = preview?.blocks ?? data.appointments

      // Group appointments by visible day (O(n) via Map)
      let byDate = new Map<number, AppointmentLayoutBlock[]>()
      for (let appt of sourceBlocks) {
        let list = byDate.get(appt.date)
        if (!list) {
          list = []
          byDate.set(appt.date, list)
        }
        list.push(appt)
      }
      let groups = visibleDays.map((d) => byDate.get(d.date) ?? [])

      let isDragging = dragState?.active === true
      let isResizing = resizeState?.active === true

      // Empty state when no offerings exist
      if (hasNoOfferings) {
        return (
          <div data-appointment-grid mix={emptyStateWrapperStyle}>
            <p mix={emptyStateTextStyle}>No bookable slots this week.</p>
          </div>
        )
      }

      let numDays = visibleDays.length
      let gridTemplateCols = `${LABEL_WIDTH}px repeat(${numDays}, 1fr)`

      return (
        <div
          aria-label="Wöchentliche Terminübersicht"
          data-appointment-grid
          data-dragging={isDragging ? 'true' : undefined}
          data-resizing={isResizing ? 'true' : undefined}
          mix={gridWrapperStyle}
        >
          <div mix={[headerRowStyle, css({ gridTemplateColumns: gridTemplateCols })]}>
            <div mix={cornerCellStyle}>
              {/* Trashcan — visible during drag */}
              <div
                aria-label="Termin löschen"
                mix={[
                  trashcanZoneStyle,
                  isDragging ? trashcanVisibleStyle : undefined,
                  gestureController.isOverTrashcan ? trashcanHoverStyle : undefined,
                  ref(gestureController.registerTrashcanElement),
                ]}
              >
                <Glyph name="trash" width={18} height={18} />
              </div>
            </div>
            {visibleDays.map((day) => {
              let isToday = day.date === todayMs
              return (
                <div key={day.date} data-day-date={day.date} mix={dayHeaderStyle}>
                  <span mix={isToday ? todayDayNameStyle : dayNameStyle}>{day.dayName}</span>
                  <span mix={isToday ? todayDayDateStyle : dayDateStyle}>{day.dateStr}</span>
                </div>
              )
            })}
          </div>

          <div
            mix={[
              gridBodyStyle,
              css({ gridTemplateColumns: gridTemplateCols }),
              gestureController,
              typeDragController,
              draftEditController,
            ]}
          >
            <div mix={timeColumnStyle}>
              {allBookableMinutes.map((minute: number) => {
                let isHour = minute % 60 === 0
                let isHalf = minute % 60 === 30
                return (
                  <div key={`t${minute}`} mix={timeSlotRowStyle}>
                    {isHour && minute > 0 ? (
                      <span mix={timeLabelStyle}>{minute / 60}:00</span>
                    ) : isHalf ? (
                      <span mix={subTimeLabelStyle}>:30</span>
                    ) : null}
                  </div>
                )
              })}
            </div>

            {visibleDays.map((day, dayIdx) => {
              let date = day.date
              return (
                <div
                  key={`day${date}`}
                  mix={[
                    dayColumnStyle,
                    css({
                      minHeight: `${((offeringRange.endMin - offeringRange.startMin) / 60) * SLOT_HEIGHT}px`,
                    }),
                  ]}
                >
                  {allBookableMinutes.map((minute: number) => {
                    let isHour = minute % 60 === 0
                    let dayBookable = bookableByDay.get(date)
                    let bookable = dayBookable?.has(minute) ?? false
                    return (
                      <div
                        key={`m${minute}`}
                        mix={[
                          isHour ? hourLineStyle : subHourLineStyle,
                          bookable ? undefined : nonOfferingSlotStyle,
                          bookable
                            ? on('click', () => draftEditController.startDraft(dayIdx, minute))
                            : undefined,
                        ]}
                      />
                    )
                  })}

                  {groups[dayIdx]!.map((appt) => {
                    let isEditing = draftEditController.editingId === appt.id
                    let isForeign = data.currentUserId > 0 && appt.user_id !== data.currentUserId
                    let isCurrentUser =
                      data.currentUserId > 0 && appt.user_id === data.currentUserId
                    let isRestrictedBlock = isForeign && !data.isAdmin
                    // Position relative to offering start — grid rows begin at currentOfferingStartMin
                    let topPx = ((appt.start_min - currentOfferingStartMin) / 60) * SLOT_HEIGHT
                    let heightPx = Math.max(
                      isEditing ? 84 : ((appt.end_min - appt.start_min) / 60) * SLOT_HEIGHT,
                    )
                    let isBlockDragging = isDragging && dragState?.blockId === appt.id
                    let isBlockResizing = isResizing && resizeState?.blockId === appt.id
                    let isHovered =
                      hoveredBlockId === appt.id && !isDragging && !isResizing && !isRestrictedBlock

                    return (
                      <div
                        key={`a${appt.id}`}
                        data-appointment-block="true"
                        data-block-id={appt.id}
                        mix={[
                          blockBoxStyle,
                          isRestrictedBlock ? foreignBlockStyle : undefined,
                          isCurrentUser ? currentUserBlockStyle : undefined,
                          isBlockDragging ? draggingBlockStyle : undefined,
                          isHovered ? hoveredBlockStyle : undefined,
                          isEditing ? editingBlockStyle : undefined,
                          on('pointerdown', (e) =>
                            gestureController.handleBlockPointerDown(appt, e),
                          ),
                          on('mouseenter', () => {
                            if (gestureController.activeGesture) return
                            if (isRestrictedBlock) return
                            hoveredBlockId = appt.id
                            void handle.update()
                          }),
                          on('mouseleave', () => {
                            if (isRestrictedBlock) return
                            hoveredBlockId = null
                            void handle.update()
                          }),
                          css({ top: `${topPx}px`, height: `${heightPx}px` }),
                          // Transform changes on every pointer move; CSSOM keeps
                          // it off the style-property/class path (CSP-safe, no
                          // per-pixel generated classes).
                          ref((el) => {
                            if (!(el instanceof HTMLElement)) return
                            el.style.transform = isBlockDragging
                              ? `translate(${gestureController.draggedBlockOffset.x.toFixed(1)}px, ${gestureController.draggedBlockOffset.y.toFixed(1)}px)`
                              : ''
                          }),
                        ]}
                        title={undefined}
                      >
                        {!isEditing ? (
                          data.isAdmin && appt.user_email && !isRestrictedBlock ? (
                            <div mix={adminBlockInnerStyle}>
                              <span mix={adminEmailStyle}>{appt.user_email}</span>
                              <span
                                mix={[blockTitleStyle, isHovered ? expandedTitleStyle : undefined]}
                              >
                                {appt.title}
                              </span>
                            </div>
                          ) : (
                            <span
                              mix={[blockTitleStyle, isHovered ? expandedTitleStyle : undefined]}
                            >
                              {isRestrictedBlock ? '' : appt.title}
                            </span>
                          )
                        ) : null}
                        <textarea
                          aria-label="Termintitel"
                          rows={2}
                          defaultValue={appt.title}
                          mix={[
                            inputStyle,
                            isEditing ? undefined : hiddenStyle,
                            ref(draftEditController.getRenameInputRef(appt.id)),
                            on('keydown', (e) => {
                              if (e.key === 'Escape') {
                                draftEditController.cancelEdit()
                                return
                              }
                              if (e.key === 'Enter') {
                                if (e.shiftKey) {
                                  e.preventDefault()
                                  draftEditController.commitEdit(appt)
                                }
                                return
                              }
                            }),
                            on('blur', () => draftEditController.cancelEdit()),
                          ]}
                        />
                        {isEditing ? (
                          <div mix={draftButtonsStyle}>
                            <button
                              type="button"
                              aria-label="Save appointment"
                              mix={[
                                draftSaveButtonStyle,
                                on('pointerdown', (e) => {
                                  e.preventDefault()
                                  draftEditController.commitEdit(appt)
                                }),
                              ]}
                            >
                              Speichern
                            </button>
                            <button
                              type="button"
                              aria-label="Termin abbrechen"
                              mix={[
                                draftCancelButtonStyle,
                                on('pointerdown', (e) => {
                                  e.preventDefault()
                                  draftEditController.cancelEdit()
                                }),
                              ]}
                            >
                              Abbrechen
                            </button>
                          </div>
                        ) : null}
                        {/* Resize handles — only when own block, not dragging or editing */}
                        {!isRestrictedBlock && !isDragging && !isEditing ? (
                          <>
                            <div
                              aria-label="Start verschieben"
                              mix={[
                                resizeHandleStyle,
                                startResizeHandleStyle,
                                isBlockResizing && resizeState?.edge === 'start'
                                  ? activeResizeHandleStyle
                                  : undefined,
                                on('pointerdown', (e) => {
                                  e.preventDefault()
                                  e.stopPropagation()
                                  gestureController.startResize(appt, 'start', e)
                                }),
                              ]}
                            />
                            <div
                              aria-label="Ende verschieben"
                              mix={[
                                resizeHandleStyle,
                                endResizeHandleStyle,
                                isBlockResizing && resizeState?.edge === 'end'
                                  ? activeResizeHandleStyle
                                  : undefined,
                                on('pointerdown', (e) => {
                                  e.preventDefault()
                                  e.stopPropagation()
                                  gestureController.startResize(appt, 'end', e)
                                }),
                              ]}
                            />
                          </>
                        ) : null}
                      </div>
                    )
                  })}

                  {/* Ghost block during drag — show where dropped block will land */}
                  {isDragging && preview
                    ? preview.blocks
                        .filter((b) => b.id === dragState?.blockId)
                        .map((ghost) => (
                          <div
                            key="ghost"
                            mix={[
                              ghostBlockStyle,
                              ref((el) => {
                                if (!(el instanceof HTMLElement)) return
                                el.style.top = `${((ghost.start_min - currentOfferingStartMin) / 60) * SLOT_HEIGHT}px`
                                el.style.height = `${Math.max(20, ((ghost.end_min - ghost.start_min) / 60) * SLOT_HEIGHT)}px`
                              }),
                            ]}
                          />
                        ))
                    : null}

                  {/* Ghost block during type-drag from types panel */}
                  {typeDragPreview &&
                  typeDragPreview.dayIdx === dayIdx &&
                  !isDragging &&
                  !isResizing ? (
                    <div
                      key="type-ghost"
                      mix={[
                        typeDragGhostStyle,
                        ref((el) => {
                          if (!(el instanceof HTMLElement)) return
                          let currentPreview = typeDragController.typeDragPreview
                          if (!currentPreview) return
                          el.style.top = `${((currentPreview.startMinute - currentOfferingStartMin) / 60) * SLOT_HEIGHT}px`
                          el.style.height = `${Math.max(20, (15 / 60) * SLOT_HEIGHT)}px`
                        }),
                      ]}
                    />
                  ) : null}

                  {draftState.active && draftState.dayIdx === dayIdx ? (
                    <div
                      key="draft"
                      mix={[
                        draftBlockStyle,
                        ref((el) => {
                          if (!(el instanceof HTMLElement)) return
                          el.style.top = `${((draftState.start - currentOfferingStartMin) / 60) * SLOT_HEIGHT}px`
                          el.style.height = `${Math.max(84, ((draftState.end - draftState.start) / 60) * SLOT_HEIGHT)}px`
                        }),
                      ]}
                    >
                      <textarea
                        aria-label="Neuer Termintitel"
                        rows={2}
                        placeholder="Titel"
                        mix={[
                          inputStyle,
                          ref(draftEditController.registerDraftInput),
                          on('keydown', (e) => {
                            if (e.key === 'Escape') {
                              draftEditController.cancelDraft()
                              return
                            }
                            if (e.key === 'Enter' && e.shiftKey) {
                              e.preventDefault()
                              void draftEditController.commitDraft()
                            }
                          }),
                          on('blur', () => draftEditController.cancelDraft()),
                        ]}
                      />
                      <div mix={draftButtonsStyle}>
                        <button
                          type="button"
                          aria-label="Termin speichern"
                          mix={[
                            draftSaveButtonStyle,
                            on('pointerdown', (e) => {
                              e.preventDefault()
                              void draftEditController.commitDraft()
                            }),
                          ]}
                        >
                          Speichern
                        </button>
                        <button
                          type="button"
                          aria-label="Termin abbrechen"
                          mix={[
                            draftCancelButtonStyle,
                            on('pointerdown', (e) => {
                              e.preventDefault()
                              draftEditController.cancelDraft()
                            }),
                          ]}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        </div>
      )
    }
  },
)
