import { type Mixable, type RemixNode, css, on, ref } from 'remix/component'
import { animateEntrance, animateExit } from '@remix-run/ui/animation'
import * as autocomplete from '@remix-run/ui/autocomplete'
import { button as buttonBehavior } from '@remix-run/ui/button'
import * as menu from '@remix-run/ui/menu'
import { onMenuSelect } from '@remix-run/ui/menu'
import * as tooltip from '@remix-run/ui/tooltip'
import { theme } from '../../../ui/theme/theme.ts'
import {
  autocompleteListStyle,
  autocompleteOptionStyle,
  autocompletePopoverStyle,
} from '../../../ui/autocomplete-popup-styles.ts'
import { Tooltip } from '../../../ui/theme/tooltip.tsx'
import { MenuItem, MenuList } from '../../../ui/theme/menu/index.tsx'
import { entrance, exit } from '../../../utils/motion.ts'
import { frames, routes } from '../../../routes.ts'
import button, { buttonLink } from '../../../ui/theme/button.ts'
import { Glyph } from '../../../ui/theme/glyph/glyph.tsx'

import type { ListTarget } from './lists-api.ts'
import { touchOnlyMenuItem } from './lists-touch-menu.ts'
import {
  type ItemPriority,
  type ListConflictState,
  type ListItem,
  type SortMode,
  type StatusCounts,
  type StatusFilter,
  type UndoKind,
  currentTagToken,
  distinctTags,
  dueBadge,
  priorityLabel,
  replaceCurrentTag,
} from './lists-state.ts'
import { UNTITLED_LIST_LABEL } from './sidebar-sync.ts'
import { listViewSearchParams } from './lists-view-params.ts'
import { media } from '../../../ui/theme/breakpoints.ts'
import { motion } from '../../../ui/theme/motion.ts'
import {
  multilineDisplayStyle,
  gripStyle,
  itemMainStyle,
  metaRowStyle,
  metaBadgeStyle,
  dueBadgeStyle,
  overdueBadgeStyle,
  tagChipStyle,
  tagChipButtonStyle,
  editTextareaStyle,
  metaEditorStyle,
  metaFieldStyle,
  priorityBadge,
  cardStyle,
  cardHeaderStyle,
  cardTitleWrapStyle,
  listContextStyle,
  titleHeadingStyle,
  titleInputStyle,
  visuallyHiddenStyle,
  cardHeaderActionsStyle,
  cardBodyStyle,
  panelHeaderStyle,
  panelLeftStyle,
  panelRightStyle,
  panelFilterInputStyle,
  iconToolbarBtnStyle,
  pressedControlStyle,
  touchOnlyToolbarActionStyle,
  shortcutListStyle,
  shortcutRowStyle,
  shortcutKeyStyle,
  menuTriggerStyle,
  menuTouchActionStyle,
  countTextStyle,
  dangerTextStyle,
  selectionCheckboxStyle,
  doneCheckboxStyle,
  bulkBarStyle,
  bulkCountStyle,
  bulkNoticeStyle,
  bulkErrorStyle,
  targetPickerOverlayStyle,
  targetPickerDialogStyle,
  targetPickerHeaderStyle,
  targetPickerTitleStyle,
  targetPickerCloseStyle,
  targetPickerBodyStyle,
  targetPickerSearchStyle,
  targetPickerResultsStyle,
  targetPickerOptionStyle,
  targetPickerOptionLabelStyle,
  targetPickerMetaStyle,
  targetPickerStateStyle,
  targetPickerHintStyle,
  sortSelectStyle,
  viewOnlyHintStyle,
  statusBarStyle,
  statusTabsStyle,
  statusTabStyle,
  statusCountStyle,
  hideDoneLabelStyle,
  resetFiltersStyle,
  filterInputStyle,
  descriptionHeadStyle,
  descriptionLabelStyle,
  collapseBtnStyle,
  descriptionTextareaStyle,
  showDescriptionBtnStyle,
  clearFilterBtnStyle,
  itemActionsStyle,
  itemEditActionsStyle,
  itemEditMainStyle,
  itemMenuButtonStyle,
  itemMenuItemStyle,
  itemMenuStyle,
  iconActionStyle,
  iconActionFirstStyle,
  iconActionLastStyle,
  iconActionDangerStyle,
} from './lists-styles.ts'

/** Mirrors the server-side item-label cap (`LIST_ITEM_LABEL_MAX_CHARS`). */
const ITEM_LABEL_MAX_LENGTH = 2_000

/**
 * Keeps the hover-revealed row toolbar visible while one of its tooltips is
 * open. The pointer can otherwise leave the row on the way to the popup and
 * fade the cluster out from under its own tooltip.
 */
function keepRowActionsVisible() {
  return tooltip.onTooltipOpenChange<HTMLElement>((event) => {
    let row = event.currentTarget.closest<HTMLElement>('[data-item-id]')
    if (!row) return
    if (event.open) row.setAttribute('data-tooltip-open', '')
    else row.removeAttribute('data-tooltip-open')
  })
}

/** Download URL for the open list's current view (filters and ordering). */
function pdfViewHref(
  listId: number,
  listFilter: string,
  statusFilter: StatusFilter,
  hideDone: boolean,
  sortMode: SortMode,
  reverseView: boolean,
): string {
  let search = listViewSearchParams({
    query: listFilter,
    status: statusFilter,
    hideDone,
    sort: sortMode,
    reverse: reverseView,
  }).toString()
  return routes.lists.pdf.href({ id: listId }) + (search ? `?${search}` : '')
}

/**
 * Presentational contract for the /lists editor. The ListsClient closure builds
 * this view and calls renderListsEditor; every mutation flows back through the
 * setter callbacks so the editor state stays owned by the client entry.
 */
export type ListsEditorView = {
  items: ListItem[]
  loadedListId: number | null
  title: string
  description: string
  saving: boolean
  loadingList: boolean
  saveError: string
  offline: boolean
  conflictState: ListConflictState
  draftRestored: boolean
  undoSnapshot: ListItem[] | null
  undoKind: UndoKind | null
  newItemLabel: string
  listFilter: string
  statusFilter: StatusFilter
  hideDone: boolean
  sortMode: SortMode
  reverseView: boolean
  editingIndex: number | null
  editText: string
  editPriority: '' | ItemPriority
  editDue: string
  editTags: string
  /** Current comma-delimited token used to filter tag suggestions. */
  tagQuery: string
  selectedItemIds: Set<string>
  /** Rows added client-side this commit; only these get an entrance animation. */
  enteringItemIds: ReadonlySet<string>
  copyBusy: boolean
  copyError: string
  copyNotice: string
  picker: {
    purpose: 'copy' | 'move'
    itemIds: string[]
    singleItemId: string | null
  } | null
  pickerQuery: string
  pickerResults: ListTarget[]
  pickerHasMore: boolean
  pickerLoading: boolean
  pickerError: string
  /** Browser-only search-input binding owned by the target-picker controller. */
  pickerInput: Mixable<HTMLInputElement>
  helpOpen: boolean
  grabbedId: string | null
  openItemMenuId: string | null
  drag: Mixable<HTMLElement>
  itemMenu: Mixable<HTMLElement>

  visibleItems: () => ListItem[]
  showDescription: () => boolean
  statusColor: () => string
  statusLabel: () => string
  isDirty: () => boolean
  activeItemId: () => string | null
  reorderLocked: () => boolean
  visibleReorderLocked: () => boolean
  viewOrderActive: () => boolean
  statusCounts: () => StatusCounts

  scheduleAutosave: (fast?: boolean) => void
  saveNow: (manual?: boolean) => Promise<boolean>
  retrySave: () => void
  dismissSaveError: () => void
  flushNow: () => Promise<boolean>
  discardChanges: () => void
  copyCurrentList: () => Promise<void>
  reloadFromServer: () => void
  forceOverwrite: () => void
  discardDraft: () => void
  undo: () => void
  addItem: () => void
  setStatusFilter: (status: StatusFilter) => void
  setHideDone: (value: boolean) => void
  setSortMode: (mode: SortMode) => void
  toggleReverse: () => void
  reshuffle: () => void
  resetFilters: () => void
  announce: (message: string) => void
  clearDone: () => void
  deleteSelected: () => void
  clearAll: () => void
  toggleSelectAllVisible: () => void
  setDoneSelected: (done: boolean) => void
  openBulkPicker: (purpose: 'copy' | 'move', trigger: HTMLElement | null) => void
  openItemMovePicker: (itemId: string, trigger: HTMLElement | null) => void
  selectPickerTarget: (target: ListTarget) => void
  closeTargetPicker: (restoreFocus?: boolean) => void
  setPickerQuery: (value: string) => void
  handlePickerKeyDown: (event: KeyboardEvent) => void
  toggleHelp: (trigger: HTMLElement | null) => void
  closeHelp: () => void
  clearSelectionAndError: () => void
  toggleSelected: (id: string) => void
  toggleDone: (index: number) => void
  startEditing: (index: number) => void
  saveEdit: () => void
  cancelEdit: () => void
  deleteItem: (index: number) => void
  moveUp: (index: number) => void
  moveDown: (index: number) => void
  handleRowKeyDown: (e: KeyboardEvent, index: number) => void
  toggleItemMenu: (id: string) => void
  closeItemMenu: () => void
  focusItemTrigger: (id: string | null) => void
  focusItemAction: (id: string, label: 'Nach oben' | 'Nach unten') => void

  setTitle: (value: string) => void
  setDescription: (value: string) => void
  setDescriptionMode: (mode: 'auto' | 'open' | 'closed') => void
  setNewItemLabel: (value: string) => void
  setListFilter: (value: string) => void
  clearListFilter: () => void
  applyTagFilter: (tag: string) => void
  setFocusedId: (id: string) => void
  setEditText: (value: string) => void
  setEditPriority: (value: '' | ItemPriority) => void
  setEditDue: (value: string) => void
  setEditTags: (value: string) => void
  setTagQuery: (value: string) => void

  onTitleInputRef: (el: HTMLInputElement | null) => void
  onDescriptionInputRef: (el: HTMLTextAreaElement | null) => void
  onNewItemRef: (el: HTMLTextAreaElement | null) => void
  onFilterInputRef: (el: HTMLInputElement | null) => void
  onSortSelectRef: (el: HTMLSelectElement | null) => void
  onListRef: (el: HTMLDivElement | null) => void
  onCopyFormRef: (el: HTMLFormElement | null) => void
  onCopyCsrfRef: (el: HTMLInputElement | null) => void
  onLiveRegion: (el: HTMLElement | null) => void
}

/**
 * Entrance for client-added rows only. Initial and frame-loaded rows never get
 * this mixin, so hydration and list switches do not flash the whole list;
 * `initial: false` is not used because it would skip the first insertion of
 * every new row key too. `entrance()` is evaluated at the mix site, not here:
 * the reduced-motion preference must be read when the row is inserted
 * (guide 08 §"Reduced-motion behavior"), so a mid-session OS change applies.
 */
const rowEntranceConfig = {
  opacity: 0,
  transform: 'translateY(4px)',
  duration: 140,
  easing: 'ease-out',
} as const

/**
 * Row removal (#12481): keep the keyed row in flow briefly, collapse its box,
 * then let the runtime remove it. `overflow` and `pointer-events` apply
 * immediately (duration 0) so the collapsing content is clipped and the
 * exiting row cannot be clicked; `exit()` disables the animation under reduced
 * motion.
 */
const rowExit = animateExit(
  exit({
    opacity: 0,
    height: '0px',
    paddingTop: '0px',
    paddingBottom: '0px',
    borderBottomWidth: '0px',
    overflow: 'hidden',
    pointerEvents: 'none',
    duration: 160,
    easing: 'ease-in',
    transition: {
      overflow: { duration: 0 },
      pointerEvents: { duration: 0 },
    },
  }),
)

export function renderListsEditor(view: ListsEditorView): RemixNode {
  // Loading feedback for a frame swap (list switch, sidebar-search submit,
  // pagination). A non-blocking placeholder, not an error takeover: the old
  // editor is replaced only for the duration of the reload, then reloadComplete
  // re-hydrates the real content.
  if (view.loadingList) {
    return (
      <div
        data-loading-list=""
        role="status"
        aria-live="polite"
        mix={css({
          fontFamily: theme.fontFamily.sans,
          maxWidth: 'min(1000px, calc(100% - 2rem))',
          width: '100%',
          margin: '0 auto',
          padding: theme.space.xxl,
          display: 'flex',
          flexDirection: 'column',
          gap: theme.space.md,
        })}
      >
        <span mix={visuallyHiddenStyle}>Liste wird geladen…</span>
        {[0, 1, 2].map((row) => (
          <span
            key={row}
            aria-hidden="true"
            mix={css({
              display: 'block',
              height: row === 0 ? '2rem' : '3rem',
              width: row === 0 ? '60%' : '100%',
              borderRadius: theme.radius.md,
              backgroundColor: theme.surface.lvl2,
            })}
          />
        ))}
      </div>
    )
  }

  let {
    items,
    loadedListId,
    title,
    description,
    saving,
    saveError,
    offline,
    conflictState,
    draftRestored,
    undoSnapshot,
    undoKind,
    newItemLabel,
    listFilter,
    statusFilter,
    hideDone,
    sortMode,
    reverseView,
    editingIndex,
    editText,
    editPriority,
    editDue,
    editTags,
    tagQuery,
    selectedItemIds,
    copyBusy,
    copyError,
    copyNotice,
    picker,
    pickerQuery,
    pickerResults,
    pickerHasMore,
    pickerLoading,
    pickerError,
    helpOpen,
    grabbedId,
    openItemMenuId,
    visibleItems,
    showDescription,
    statusColor,
    statusLabel,
    isDirty,
    activeItemId,
    reorderLocked,
    visibleReorderLocked,
    viewOrderActive,
    statusCounts,
    scheduleAutosave,
    saveNow,
    retrySave,
    dismissSaveError,
    flushNow,
    discardChanges,
    copyCurrentList,
    reloadFromServer,
    forceOverwrite,
    discardDraft,
    undo,
    addItem,
    setStatusFilter,
    setHideDone,
    setSortMode,
    toggleReverse,
    reshuffle,
    resetFilters,
    clearDone,
    deleteSelected,
    clearAll,
    toggleSelectAllVisible,
    setDoneSelected,
    openBulkPicker,
    openItemMovePicker,
    selectPickerTarget,
    closeTargetPicker,
    setPickerQuery,
    handlePickerKeyDown,
    toggleHelp,
    closeHelp,
    pickerInput,
    toggleSelected,
    toggleDone,
    startEditing,
    saveEdit,
    cancelEdit,
    deleteItem,
    moveUp,
    moveDown,
    handleRowKeyDown,
    toggleItemMenu,
    closeItemMenu,
    focusItemTrigger,
    focusItemAction,
    setTagQuery,
  } = view

  // Tag suggestions are already-used tags from the current list. Matching is
  // consumer-owned (vendor autocomplete): only the token after the last comma
  // narrows the list, so earlier tags stay visible context rather than search
  // terms.
  let normalizedTagQuery = tagQuery.trim().toLocaleLowerCase('de-DE')
  let tagMatches = distinctTags(items)
    .filter(
      (tag) =>
        normalizedTagQuery === '' || tag.toLocaleLowerCase('de-DE').includes(normalizedTagQuery),
    )
    .slice(0, 12)

  let vis = visibleItems()
  // One-pass visible→real index map. The row loop runs inside a `vis.map`, and
  // every visible row needs its position in the full `items` array (mutations
  // address the real array, and the filter can reorder/hide rows). Calling
  // `items.findIndex` per row made each `handle.update()` — fired on every
  // member edit commit — O(n²). This keeps the render linear.
  let realIndexById = new Map<string, number>()
  for (let i = 0; i < items.length; i++) {
    let id = items[i]!.id
    if (!realIndexById.has(id)) realIndexById.set(id, i)
  }
  // The roving-tabindex id and the reorder-disabled flag are constant for the
  // whole render. `activeItemId()` is O(n) (`items.some(...)` plus a full
  // `filterItems` allocation in the fallback branch) and `filterActive()` reads
  // the filter, so evaluating either inside `vis.map` turned the render into
  // O(n²) with n array copies — a multi-second stall once a list had enough
  // members. Compute them once here.
  let activeId = activeItemId()
  let rowDraggable = !reorderLocked()
  // ↑/↓ stepping works on the visible subsequence, so the buttons stay
  // available when "Erledigte ausblenden" hides completed rows.
  let rowMovable = !visibleReorderLocked()
  // Progress reflects the whole list, not the filtered view: hiding done rows
  // must not turn "4 von 10 erledigt" into a misleading "0 von 6".
  let doneCount = items.filter((item) => item.done === true).length
  let totalCount = items.length
  let counts = statusCounts()
  // The All tab count must match what the tab will actually show when the
  // hide-done shortcut is active.
  let allTabCount = hideDone && statusFilter !== 'done' ? counts.open : counts.all
  let allVisibleSelected = vis.length > 0 && vis.every((item) => selectedItemIds.has(item.id))
  let selectedExistingCount = items.filter((item) => selectedItemIds.has(item.id)).length
  let visibleSelectedCount = vis.filter((item) => selectedItemIds.has(item.id)).length
  let hiddenSelectedCount = Math.max(0, selectedExistingCount - visibleSelectedCount)

  return (
    <div
      mix={[
        cardStyle,
        // Hydration marker for e2e: refs are browser-only, so the attribute
        // never appears in server HTML. Wait for it before driving a click that
        // only works after the client entry installs its listeners.
        ref((el: HTMLDivElement) => {
          el.setAttribute('data-lists-ready', 'true')
        }),
      ]}
      data-lists-active-id={loadedListId === null ? undefined : String(loadedListId)}
    >
      {/* Card header: editable title + primary action + save status */}
      <div mix={cardHeaderStyle}>
        <div mix={cardTitleWrapStyle}>
          <span mix={listContextStyle} data-list-context>
            {loadedListId === null ? 'Neue Liste' : title.trim() ? 'Liste' : UNTITLED_LIST_LABEL}
          </span>
          <h1 mix={titleHeadingStyle}>
            <label mix={visuallyHiddenStyle} htmlFor="lists-title">
              Titel der Liste
            </label>
            <input
              id="lists-title"
              mix={[
                titleInputStyle,
                ref((el: HTMLInputElement) => view.onTitleInputRef(el)),
                on('input', (e) => {
                  view.setTitle(e.currentTarget.value)
                }),
                on('blur', () => {
                  scheduleAutosave(true)
                }),
              ]}
              type="text"
              placeholder={
                loadedListId === null ? 'Kurzer Titel für diese Liste…' : 'Titel der Liste…'
              }
              maxLength={200}
              defaultValue={title}
            />
          </h1>
        </div>
        <div mix={cardHeaderActionsStyle}>
          {loadedListId === null ? (
            <button
              mix={[
                button({ tone: 'primary' }),
                buttonBehavior({ disabled: saving, focusableWhenDisabled: true }),
                on('click', () => {
                  void saveNow(true)
                }),
              ]}
            >
              + Liste hinzufügen
            </button>
          ) : (
            <>
              <button
                mix={[
                  button({ tone: 'secondary' }),
                  buttonBehavior({ disabled: saving, focusableWhenDisabled: true }),
                  on('click', () => {
                    void copyCurrentList()
                  }),
                ]}
                title="Diese Liste duplizieren"
              >
                ⧉ Duplizieren
              </button>
              <a
                href={pdfViewHref(
                  loadedListId,
                  listFilter,
                  statusFilter,
                  hideDone,
                  sortMode,
                  reverseView,
                )}
                data-rmx-document
                data-list-pdf-view
                title="Aktuelle Ansicht (Filter und Sortierung) als PDF exportieren"
                aria-label="Liste in der aktuellen Ansicht als PDF exportieren"
                mix={buttonLink({ tone: 'secondary' })}
              >
                PDF exportieren
              </a>
              {isDirty() && (
                <button
                  mix={[
                    button({ tone: 'secondary' }),
                    buttonBehavior({ disabled: saving, focusableWhenDisabled: true }),
                    on('click', discardChanges),
                  ]}
                  title="Ungespeicherte Änderungen verwerfen"
                >
                  ↶ Verwerfen
                </button>
              )}
              <button
                data-manual-save
                mix={[
                  // Autosave is the default; this is the explicit escape hatch.
                  // Keep it quiet (secondary) and let the status pill carry the
                  // everyday save state.
                  button({ tone: 'secondary' }),
                  buttonBehavior({ disabled: !isDirty() || saving, focusableWhenDisabled: true }),
                  on('click', () => {
                    void flushNow()
                  }),
                ]}
                title="Jetzt speichern — Änderungen werden sonst automatisch gespeichert"
              >
                Speichern
              </button>
              {/* Hidden form used by Duplizieren — the frame runtime
                      intercepts the POST (data-rmx-target) and follows the
                      server redirect to the new list. */}
              <form
                method="POST"
                action={routes.lists.copy.href({ id: loadedListId })}
                data-rmx-target={frames.listsContent}
                hidden
                mix={[ref((el) => view.onCopyFormRef(el))]}
              >
                <input
                  type="hidden"
                  name="_csrf"
                  value=""
                  mix={[ref((el) => view.onCopyCsrfRef(el))]}
                />
              </form>
            </>
          )}
          {saveError ? (
            <button
              type="button"
              data-save-status-retry=""
              title={saveError}
              aria-label={`Speichern fehlgeschlagen: ${saveError}. Erneut versuchen`}
              mix={[
                button({ tone: 'secondary' }),
                css({
                  // When the action row wraps on a phone, the status belongs
                  // at the right edge of its own line instead of starting a
                  // left-aligned third row.
                  marginLeft: 'auto',
                  flexShrink: 0,
                  fontSize: theme.fontSize.xs,
                  fontWeight: theme.fontWeight.semibold,
                  color: statusColor(),
                  padding: `${theme.space.xs} ${theme.space.sm}`,
                  borderRadius: theme.radius.full,
                  backgroundColor: theme.surface.lvl3,
                }),
                on('click', retrySave),
              ]}
            >
              Fehler – Erneut versuchen
            </button>
          ) : (
            <span
              role="status"
              data-save-status=""
              aria-live="polite"
              title="Speicherstatus dieser Liste"
              mix={css({
                // See the save-error pill above: keep the status at the
                // right edge when the action row wraps.
                marginLeft: 'auto',
                flexShrink: 0,
                fontSize: theme.fontSize.xs,
                fontWeight: theme.fontWeight.semibold,
                color: statusColor(),
                padding: `${theme.space.xs} ${theme.space.sm}`,
                borderRadius: theme.radius.full,
                backgroundColor: theme.surface.lvl3,
              })}
            >
              {statusLabel()}
            </span>
          )}
        </div>
      </div>

      <div mix={cardBodyStyle}>
        {/* Conflict banner */}
        {conflictState.show && (
          <div
            mix={css({
              marginBottom: theme.space.md,
              padding: theme.space.md,
              borderRadius: theme.radius.md,
              backgroundColor: theme.colors.action.danger.background + '15',
              border: `1px solid ${theme.colors.action.danger.border}`,
              fontSize: theme.fontSize.sm,
              display: 'flex',
              gap: theme.space.sm,
              alignItems: 'center',
              flexWrap: 'wrap',
            })}
          >
            <span mix={css({ flex: 1 })}>Die Liste wurde in einem anderen Tab geändert.</span>
            <button
              mix={[
                button({ tone: 'secondary' }),
                css({ fontSize: theme.fontSize.xs }),
                on('click', reloadFromServer),
              ]}
            >
              Neu laden
            </button>
            <button
              mix={[
                button({ tone: 'danger' }),
                css({ fontSize: theme.fontSize.xs }),
                on('click', forceOverwrite),
              ]}
            >
              Trotzdem speichern
            </button>
          </div>
        )}

        {/* Save error — in place, never replaces the editor. "Erneut versuchen"
            re-runs the failed write; the banner clears on a successful save. */}
        {saveError && (
          <div
            role="alert"
            data-save-error-banner=""
            mix={css({
              marginBottom: theme.space.md,
              padding: theme.space.md,
              borderRadius: theme.radius.md,
              backgroundColor: theme.colors.action.danger.background + '15',
              border: `1px solid ${theme.colors.action.danger.border}`,
              fontSize: theme.fontSize.sm,
              display: 'flex',
              gap: theme.space.sm,
              alignItems: 'center',
              flexWrap: 'wrap',
            })}
          >
            <span mix={css({ flex: 1 })}>{saveError}</span>
            <button
              type="button"
              data-save-retry=""
              mix={[
                button({ tone: 'secondary' }),
                css({ fontSize: theme.fontSize.xs }),
                on('click', retrySave),
              ]}
            >
              Erneut versuchen
            </button>
            <button
              type="button"
              aria-label="Fehlermeldung schließen"
              title="Schließen"
              mix={[
                button({ tone: 'secondary' }),
                css({ fontSize: theme.fontSize.xs }),
                on('click', dismissSaveError),
              ]}
            >
              ×
            </button>
          </div>
        )}

        {/* Offline — keep the editor (and the dirty draft) usable and retry the
            pending write as soon as the browser reports connectivity. */}
        {offline && (
          <div
            role="status"
            data-offline-banner=""
            mix={css({
              marginBottom: theme.space.md,
              padding: theme.space.md,
              borderRadius: theme.radius.md,
              backgroundColor: theme.colors.warning.background + '20',
              border: `1px solid ${theme.colors.warning.border}`,
              fontSize: theme.fontSize.sm,
              display: 'flex',
              gap: theme.space.sm,
              alignItems: 'center',
            })}
          >
            <span mix={css({ flex: 1 })}>
              Offline — Änderungen werden gespeichert, sobald die Verbindung wieder da ist.
            </span>
          </div>
        )}

        {/* Restored unsaved draft for a brand-new list */}
        {draftRestored && loadedListId === null && (
          <div
            mix={css({
              marginBottom: theme.space.md,
              padding: theme.space.md,
              borderRadius: theme.radius.md,
              backgroundColor: theme.surface.lvl2,
              border: `1px solid ${theme.colors.border.default}`,
              fontSize: theme.fontSize.sm,
              display: 'flex',
              gap: theme.space.sm,
              alignItems: 'center',
              flexWrap: 'wrap',
            })}
          >
            <span mix={css({ flex: 1 })}>Ein ungespeicherter Entwurf wurde wiederhergestellt.</span>
            <button
              mix={[
                button({ tone: 'secondary' }),
                css({ fontSize: theme.fontSize.xs }),
                on('click', discardDraft),
              ]}
            >
              Entwurf verwerfen
            </button>
          </div>
        )}

        {/* Undo chip */}
        {undoSnapshot !== null && (
          <div
            mix={css({
              display: 'flex',
              alignItems: 'center',
              gap: theme.space.md,
              marginBottom: theme.space.md,
              padding: `${theme.space.sm} ${theme.space.md}`,
              borderRadius: theme.radius.md,
              backgroundColor: theme.surface.lvl2,
              border: `1px solid ${theme.colors.border.default}`,
              fontSize: theme.fontSize.sm,
            })}
          >
            <span mix={css({ flex: 1 })}>
              {undoKind === 'clear'
                ? 'Alle Elemente gelöscht.'
                : undoKind === 'clearDone'
                  ? 'Erledigte Elemente gelöscht.'
                  : undoKind === 'deleteSelected'
                    ? 'Ausgewählte Elemente gelöscht.'
                    : undoKind === 'bulkDone'
                      ? 'Auswahl als erledigt markiert.'
                      : undoKind === 'bulkOpen'
                        ? 'Auswahl als offen markiert.'
                        : 'Element gelöscht.'}
            </span>
            <Tooltip label="Rückgängig (Strg/Cmd+Z) – verfügbar bis zur nächsten Änderung">
              <button
                aria-keyshortcuts="Control+Z Meta+Z"
                mix={[
                  button({ tone: 'secondary' }),
                  css({ fontSize: theme.fontSize.xs }),
                  tooltip.trigger(),
                  on('click', undo),
                ]}
              >
                ↶ Rückgängig
              </button>
            </Tooltip>
          </div>
        )}

        {/* New-list helper hint */}
        {loadedListId === null && (
          <p
            mix={css({
              marginBottom: theme.space.md,
              fontSize: theme.fontSize.xs,
              color: theme.colors.text.muted,
            })}
          >
            {!title.trim() && !description.trim()
              ? 'Gib deiner Liste einen Titel oder eine Beschreibung.'
              : 'Bereit — klicke auf „+ Liste hinzufügen“, um die Liste zu speichern.'}
          </p>
        )}

        {/* Description — collapsed unless the list has one (or the user opens it) */}
        <div mix={css({ marginBottom: theme.space.md })}>
          {showDescription() ? (
            <>
              <div mix={descriptionHeadStyle}>
                <label mix={descriptionLabelStyle} htmlFor="lists-description">
                  Beschreibung
                </label>
                <button
                  type="button"
                  mix={[
                    collapseBtnStyle,
                    on('click', () => {
                      view.setDescriptionMode('closed')
                    }),
                  ]}
                  aria-label="Beschreibung ausblenden"
                  title="Beschreibung ausblenden"
                >
                  −
                </button>
              </div>
              <textarea
                id="lists-description"
                mix={[
                  descriptionTextareaStyle,
                  on('input', (e) => {
                    view.setDescription(e.currentTarget.value)
                  }),
                  on('blur', () => {
                    scheduleAutosave(true)
                  }),
                  ref((el: HTMLTextAreaElement) => view.onDescriptionInputRef(el)),
                ]}
                placeholder="Beschreibung für diese Liste eingeben…"
                maxLength={500}
                rows={2}
                wrap="soft"
                defaultValue={description}
              />
            </>
          ) : (
            <button
              type="button"
              mix={[
                showDescriptionBtnStyle,
                on('click', () => {
                  view.setDescriptionMode('open')
                }),
              ]}
            >
              + Beschreibung hinzufügen
            </button>
          )}
        </div>

        {/* Add item — one-line field; Enter adds, Shift+Enter inserts a newline */}
        <div
          mix={css({
            display: 'flex',
            flexWrap: 'wrap',
            gap: theme.space.sm,
            marginBottom: theme.space.md,
            alignItems: 'center',
          })}
        >
          <textarea
            mix={[
              css({
                padding: `${theme.space.xs} ${theme.space.sm}`,
                borderRadius: theme.radius.md,
                border: `1px solid ${theme.colors.border.control}`,
                // `1 1 220px` keeps the field on the same line as the button
                // wherever there is room and wraps it to a full row on a
                // phone. With `flex: 1` the field shrank to 129px at 390px
                // while the fixed-width button took the other half.
                flex: '1 1 220px',
                minWidth: 0,
                fontSize: theme.fontSize.md,
                outline: 'none',
                fontFamily: theme.fontFamily.sans,
                minHeight: '38px',
                resize: 'vertical',
                backgroundColor: theme.surface.lvl0,
                color: theme.colors.text.primary,
                '&::placeholder': {
                  color: theme.colors.text.muted,
                },
                '&:focus': {
                  borderColor: theme.colors.focus.ring,
                  boxShadow: `0 0 0 3px ${theme.colors.focus.ring}33`,
                },
              }),
              on('input', (e) => {
                view.setNewItemLabel(e.currentTarget.value)
              }),
              on('keydown', (e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  addItem()
                }
              }),
              ref((el) => view.onNewItemRef(el)),
            ]}
            placeholder="Neues Element eingeben…"
            aria-label="Neues Element"
            rows={1}
            maxLength={ITEM_LABEL_MAX_LENGTH}
            wrap="soft"
            defaultValue={newItemLabel}
          />
          {/*
            Full-width below 560px: as a 148px pill next to the field it left
            the field ~130px on a phone. It keeps its label so the primary
            action stays obvious.
          */}
          <button
            mix={[
              button({ tone: 'primary' }),
              css({
                flexShrink: 0,
                [media.lower.sm]: {
                  width: '100%',
                },
              }),
              on('click', addItem),
            ]}
          >
            + Element hinzufügen
          </button>
        </div>

        {/* Screen-reader live region for reorder/undo announcements */}
        <div
          aria-live="polite"
          mix={[
            css({
              position: 'absolute',
              width: '1px',
              height: '1px',
              overflow: 'hidden',
              clip: 'rect(0 0 0 0)',
              whiteSpace: 'nowrap',
            }),
            ref((el: HTMLElement) => view.onLiveRegion(el)),
          ]}
        />

        {/* Items list */}
        <div
          mix={css({
            border: `1px solid ${theme.colors.border.default}`,
            borderRadius: theme.radius.xl,
            overflow: 'hidden',
            // Flex column so the element list below fills the remaining
            // height of the bounded card and scrolls internally. Without
            // this the wrapper stayed `overflow: hidden` block, clipping
            // the (now flex) list so the last items were unreachable even
            // when scrolled. Auto basis keeps the list part of the card's
            // natural height when it is short.
            display: 'flex',
            flexDirection: 'column',
            flexGrow: 1,
            flexShrink: 1,
            flexBasis: 'auto',
            minHeight: 0,
          })}
        >
          <div mix={panelHeaderStyle}>
            <div mix={panelLeftStyle}>
              <h2 mix={visuallyHiddenStyle}>Elemente</h2>
              {items.length > 0 && (
                <>
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    indeterminate={selectedItemIds.size > 0 && !allVisibleSelected}
                    disabled={vis.length === 0}
                    aria-label="Alle sichtbaren Elemente auswählen"
                    title="Alle sichtbaren Elemente auswählen"
                    mix={[selectionCheckboxStyle, on('change', toggleSelectAllVisible)]}
                  />
                  <input
                    id="lists-inner-filter"
                    type="search"
                    placeholder="Elemente durchsuchen…"
                    maxLength={200}
                    aria-label="Elemente durchsuchen"
                    mix={[
                      filterInputStyle,
                      panelFilterInputStyle,
                      ref((el: HTMLInputElement) => view.onFilterInputRef(el)),
                      on('input', (e) => {
                        view.setListFilter(e.currentTarget.value)
                      }),
                      on('keydown', (e) => {
                        if (e.key === 'Escape' && listFilter) {
                          e.preventDefault()
                          view.clearListFilter()
                        }
                      }),
                    ]}
                    defaultValue={listFilter}
                  />
                  {listFilter.trim() && (
                    <button
                      type="button"
                      mix={[
                        clearFilterBtnStyle,
                        on('click', () => {
                          view.clearListFilter()
                        }),
                      ]}
                      aria-label="Suche zurücksetzen"
                      title="Suche zurücksetzen"
                    >
                      ✕
                    </button>
                  )}
                </>
              )}
            </div>
            <div mix={panelRightStyle}>
              <select
                mix={[
                  ref((el: HTMLSelectElement) => view.onSortSelectRef(el)),
                  sortSelectStyle,
                  on('change', (e) => {
                    setSortMode((e.currentTarget.value as SortMode) || 'manual')
                  }),
                ]}
                aria-label="Sortieren"
                title="Nur Ansicht – die gespeicherte Reihenfolge bleibt unverändert"
                data-sort-mode={sortMode}
              >
                <option value="manual">Manuell</option>
                <option value="az">A–Z</option>
                <option value="done">Nach Erledigt</option>
                <option value="due">Nach Fälligkeit</option>
                <option value="updated">Nach Änderung</option>
              </select>
              {viewOrderActive() && (
                <span
                  mix={viewOnlyHintStyle}
                  data-view-only-hint
                  title="Nur Ansicht – die gespeicherte Reihenfolge bleibt unverändert"
                >
                  Ansicht
                </span>
              )}
              <button
                type="button"
                mix={[
                  iconToolbarBtnStyle,
                  touchOnlyToolbarActionStyle,
                  ...(reverseView ? [pressedControlStyle] : []),
                  on('click', toggleReverse),
                ]}
                title="Ansicht umkehren (nicht gespeichert)"
                aria-label="Ansicht umkehren"
                aria-pressed={reverseView}
                data-reverse-toggle
              >
                ↺
              </button>
              <button
                type="button"
                mix={[iconToolbarBtnStyle, touchOnlyToolbarActionStyle, on('click', reshuffle)]}
                title="Ansicht mischen (nicht gespeichert)"
                aria-label="Ansicht mischen"
              >
                ⇄
              </button>
              <button
                type="button"
                data-help-button
                mix={[
                  iconToolbarBtnStyle,
                  touchOnlyToolbarActionStyle,
                  on('click', (event) => toggleHelp(event.currentTarget)),
                ]}
                title="Tastatur- und Maus-Hilfe"
                aria-label="Tastatur-Hilfe"
                aria-expanded={helpOpen}
                aria-controls="lists-help-dialog"
              >
                ?
              </button>
              {totalCount > 0 && (
                <div
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={totalCount}
                  aria-valuenow={doneCount}
                  aria-label={`${doneCount} von ${totalCount} erledigt`}
                  mix={css({
                    width: '60px',
                    height: '6px',
                    borderRadius: theme.radius.full,
                    backgroundColor: theme.surface.lvl0,
                    overflow: 'hidden',
                    // The text counter already states "X von Y erledigt"; the
                    // bar is redundant on a phone and stole a toolbar row.
                    [media.lower.md]: {
                      display: 'none',
                    },
                  })}
                >
                  <div
                    mix={css({
                      height: '100%',
                      width: `${(doneCount / totalCount) * 100}%`,
                      backgroundColor: theme.colors.success.background,
                      borderRadius: theme.radius.full,
                      transition: `width ${motion.duration.slow} ease`,
                    })}
                  />
                </div>
              )}
              <span mix={countTextStyle}>
                {totalCount > 0
                  ? `${doneCount} von ${totalCount} erledigt`
                  : `${totalCount} Einträge`}
              </span>
              <menu.Context label="Weitere Aktionen">
                <Tooltip label="Weitere Aktionen">
                  <button
                    type="button"
                    data-lists-more-trigger=""
                    aria-label="Weitere Aktionen"
                    mix={[
                      menuTriggerStyle,
                      menu.trigger({ placement: 'bottom-end', offset: 4 }),
                      tooltip.trigger(),
                    ]}
                  >
                    ⋯
                  </button>
                </Tooltip>
                <MenuList
                  data-lists-more-menu=""
                  mix={onMenuSelect((event) => {
                    switch (event.item.name) {
                      case 'reverse':
                        toggleReverse()
                        break
                      case 'shuffle':
                        reshuffle()
                        break
                      case 'help':
                        // On touch the visible "?" control is folded away, so
                        // the menu action owns focus restoration. The trigger
                        // stays mounted while the modal help sheet is open.
                        toggleHelp(document.querySelector<HTMLElement>('[data-lists-more-trigger]'))
                        break
                      case 'clearDone':
                        clearDone()
                        break
                      case 'deleteSelected':
                        deleteSelected()
                        break
                      case 'clearAll':
                        clearAll()
                        break
                    }
                  })}
                >
                  <MenuItem
                    name="reverse"
                    type="checkbox"
                    checked={reverseView}
                    label="Ansicht umkehren"
                    searchValue={['Ansicht umkehren', 'umkehren']}
                    data-reverse-menu-action=""
                    mix={[menuTouchActionStyle, touchOnlyMenuItem]}
                  >
                    ↺ Ansicht umkehren
                  </MenuItem>
                  <MenuItem
                    name="shuffle"
                    label="Ansicht mischen"
                    searchValue={['Ansicht mischen', 'mischen']}
                    mix={[menuTouchActionStyle, touchOnlyMenuItem]}
                  >
                    ⇄ Ansicht mischen
                  </MenuItem>
                  <MenuItem
                    name="help"
                    label="Tastatur-Hilfe"
                    searchValue={['Tastatur-Hilfe', 'hilfe']}
                    mix={[menuTouchActionStyle, touchOnlyMenuItem]}
                  >
                    ? Tastatur-Hilfe
                  </MenuItem>
                  <MenuItem
                    name="clearDone"
                    disabled={doneCount === 0}
                    label="Nur Erledigte löschen"
                    title="Alle erledigten Elemente aus der Liste entfernen"
                    mix={menuTouchActionStyle}
                  >
                    ✔ Nur Erledigte löschen
                  </MenuItem>
                  <MenuItem
                    name="deleteSelected"
                    disabled={selectedItemIds.size === 0}
                    label="Auswahl löschen"
                    title="Ausgewählte Elemente aus der Liste entfernen (auch verborgene)"
                    mix={[menuTouchActionStyle, dangerTextStyle]}
                  >
                    {selectedItemIds.size > 0
                      ? `✕ Auswahl löschen (${selectedItemIds.size})`
                      : '✕ Auswahl löschen'}
                  </MenuItem>
                  <MenuItem
                    name="clearAll"
                    disabled={items.length === 0}
                    label="Alle löschen"
                    title="Alle Elemente dieser Liste löschen"
                    mix={[menuTouchActionStyle, dangerTextStyle]}
                  >
                    ✕ Alle löschen
                  </MenuItem>
                </MenuList>
              </menu.Context>
            </div>
          </div>

          {items.length > 0 && (
            <div mix={statusBarStyle} data-status-bar>
              <div mix={statusTabsStyle} role="group" aria-label="Nach Status filtern">
                {(
                  [
                    ['all', 'Alle', allTabCount],
                    ['open', 'Offen', counts.open],
                    ['done', 'Erledigt', counts.done],
                    ['overdue', 'Überfällig', counts.overdue],
                  ] as const
                ).map(([value, label, count]) => (
                  <button
                    key={value}
                    type="button"
                    data-status-filter={value}
                    data-status-count={String(count)}
                    aria-pressed={statusFilter === value}
                    mix={[statusTabStyle, on('click', () => setStatusFilter(value))]}
                  >
                    {label}
                    <span mix={statusCountStyle}>{count}</span>
                  </button>
                ))}
              </div>
              <label
                mix={hideDoneLabelStyle}
                title={
                  statusFilter === 'done'
                    ? 'Im Tab „Erledigt“ nicht verfügbar'
                    : 'Erledigte Elemente ausblenden'
                }
              >
                <input
                  type="checkbox"
                  checked={hideDone}
                  disabled={statusFilter === 'done'}
                  data-hide-done
                  mix={[
                    selectionCheckboxStyle,
                    on('change', (e) => setHideDone(e.currentTarget.checked)),
                  ]}
                />
                Erledigte ausblenden
              </label>
            </div>
          )}

          {selectedItemIds.size > 0 && (
            <div mix={bulkBarStyle}>
              <span
                mix={bulkCountStyle}
                data-bulk-count={String(selectedItemIds.size)}
                data-bulk-hidden={hiddenSelectedCount > 0 ? String(hiddenSelectedCount) : undefined}
                title={
                  hiddenSelectedCount > 0
                    ? `${hiddenSelectedCount} ausgewählte Elemente sind in dieser Ansicht verborgen`
                    : undefined
                }
              >
                {selectedItemIds.size} ausgewählt
                {hiddenSelectedCount > 0 ? ` (inkl. ${hiddenSelectedCount} verborgener)` : ''}
              </span>
              <button
                type="button"
                mix={[button({ tone: 'secondary' }), on('click', toggleSelectAllVisible)]}
              >
                {allVisibleSelected
                  ? hiddenSelectedCount > 0
                    ? 'Sichtbare abwählen'
                    : 'Auswahl aufheben'
                  : 'Alle sichtbaren auswählen'}
              </button>
              <button
                type="button"
                mix={[
                  button({ tone: 'secondary' }),
                  buttonBehavior({ disabled: copyBusy, focusableWhenDisabled: true }),
                  on('click', () => setDoneSelected(true)),
                ]}
                title="Alle ausgewählten Elemente als erledigt markieren (auch verborgene)"
              >
                ✓ Als erledigt
              </button>
              <button
                type="button"
                mix={[
                  button({ tone: 'secondary' }),
                  buttonBehavior({ disabled: copyBusy, focusableWhenDisabled: true }),
                  on('click', () => setDoneSelected(false)),
                ]}
                title="Alle ausgewählten Elemente als offen markieren (auch verborgene)"
              >
                ○ Als offen
              </button>
              <span mix={css({ flex: 1 })} />
              <button
                type="button"
                mix={[
                  button({ tone: 'secondary' }),
                  buttonBehavior({ disabled: copyBusy, focusableWhenDisabled: true }),
                  on('click', (e) => openBulkPicker('copy', e.currentTarget)),
                ]}
                title="Ausgewählte Elemente in eine andere Liste kopieren"
              >
                ⧉ In Liste kopieren
              </button>
              <button
                type="button"
                mix={[
                  button({ tone: 'primary' }),
                  buttonBehavior({ disabled: copyBusy, focusableWhenDisabled: true }),
                  on('click', (e) => openBulkPicker('move', e.currentTarget)),
                ]}
                title="Ausgewählte Elemente in eine andere Liste verschieben"
              >
                → In Liste verschieben
              </button>
              <button
                type="button"
                mix={[
                  button({ tone: 'secondary' }),
                  on('click', () => {
                    view.clearSelectionAndError()
                  }),
                ]}
                title="Auswahl aufheben"
                aria-label="Auswahl aufheben"
              >
                ✕
              </button>
            </div>
          )}
          {copyError && (
            <div role="alert" mix={bulkErrorStyle}>
              {copyError}
            </div>
          )}
          {copyNotice && (
            <div role="status" aria-live="polite" mix={bulkNoticeStyle}>
              {copyNotice}
            </div>
          )}

          {picker && (
            <dialog
              data-target-picker-overlay
              aria-labelledby="target-picker-title"
              mix={[
                targetPickerOverlayStyle,
                ref((el) => {
                  if (el && !el.open) el.showModal()
                }),
                on('cancel', () => closeTargetPicker(true)),
                on('close', () => closeTargetPicker(true)),
                on('click', (event) => {
                  if (event.target === event.currentTarget) closeTargetPicker(true)
                }),
              ]}
            >
              <div
                data-target-picker-dialog
                mix={[
                  targetPickerDialogStyle,
                  on('keydown', (event) => handlePickerKeyDown(event)),
                ]}
              >
                <div mix={targetPickerHeaderStyle}>
                  <h2 id="target-picker-title" mix={targetPickerTitleStyle}>
                    {picker.purpose === 'copy' ? 'In Liste kopieren' : 'In Liste verschieben'}
                  </h2>
                  <button
                    type="button"
                    data-target-picker-close
                    aria-label="Ziel-Liste schließen"
                    title="Schließen"
                    mix={[targetPickerCloseStyle, on('click', () => closeTargetPicker(true))]}
                  >
                    ✕
                  </button>
                </div>
                <div mix={targetPickerBodyStyle}>
                  <p mix={targetPickerHintStyle} data-target-picker-count>
                    {picker.itemIds.length} {picker.itemIds.length === 1 ? 'Element' : 'Elemente'}{' '}
                    ausgewählt. Ziel-Liste suchen:
                  </p>
                  <input
                    type="search"
                    data-target-picker-search
                    placeholder="Liste suchen…"
                    aria-label="Ziel-Liste suchen"
                    defaultValue={pickerQuery}
                    autoFocus
                    mix={[
                      targetPickerSearchStyle,
                      pickerInput,
                      on('input', (event) => setPickerQuery(event.currentTarget.value)),
                    ]}
                  />
                  {pickerError ? (
                    <div role="alert" mix={targetPickerStateStyle} data-target-picker-error>
                      {pickerError}{' '}
                      <button
                        type="button"
                        mix={[
                          button({ tone: 'secondary' }),
                          on('click', () => setPickerQuery(pickerQuery)),
                        ]}
                      >
                        Erneut versuchen
                      </button>
                    </div>
                  ) : pickerLoading ? (
                    <p role="status" mix={targetPickerStateStyle} data-target-picker-loading>
                      Listen werden geladen…
                    </p>
                  ) : pickerResults.length === 0 ? (
                    <p mix={targetPickerStateStyle} data-target-picker-empty>
                      Keine Listen gefunden.
                    </p>
                  ) : (
                    <div
                      mix={targetPickerResultsStyle}
                      data-target-picker-results
                      role="group"
                      aria-label="Ziel-Listen"
                    >
                      {pickerResults.map((target) => {
                        let label =
                          target.title.trim() ||
                          target.description.trim() ||
                          `${UNTITLED_LIST_LABEL} (#${target.id})`
                        return (
                          <button
                            key={target.id}
                            type="button"
                            data-target-option={target.id}
                            title={`${label} – ${target.count} Einträge`}
                            mix={[
                              targetPickerOptionStyle,
                              on('click', () => selectPickerTarget(target)),
                            ]}
                          >
                            <span mix={targetPickerOptionLabelStyle}>{label}</span>
                            <span mix={targetPickerMetaStyle}>
                              {target.doneCount}/{target.count}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                  {pickerHasMore && !pickerLoading && !pickerError && (
                    <p mix={targetPickerHintStyle}>Weitere Listen vorhanden – Suche eingrenzen.</p>
                  )}
                  <p mix={targetPickerHintStyle}>
                    Pfeiltasten wechseln, Enter wählt, Esc schließt.
                  </p>
                </div>
              </div>
            </dialog>
          )}

          {helpOpen && (
            <dialog
              id="lists-help-dialog"
              data-help-overlay
              aria-labelledby="lists-help-title"
              mix={[
                targetPickerOverlayStyle,
                ref((el) => {
                  if (el && !el.open) el.showModal()
                }),
                on('cancel', closeHelp),
                on('close', closeHelp),
                on('click', (event) => {
                  if (event.target === event.currentTarget) closeHelp()
                }),
              ]}
            >
              <div data-help-dialog mix={targetPickerDialogStyle}>
                <div mix={targetPickerHeaderStyle}>
                  <h2 id="lists-help-title" mix={targetPickerTitleStyle}>
                    Tastatur & Maus
                  </h2>
                  <button
                    type="button"
                    data-help-close
                    aria-label="Hilfe schließen"
                    title="Schließen"
                    autoFocus
                    mix={[targetPickerCloseStyle, on('click', closeHelp)]}
                  >
                    ✕
                  </button>
                </div>
                <div mix={targetPickerBodyStyle}>
                  <ul mix={shortcutListStyle}>
                    <li mix={shortcutRowStyle}>
                      <kbd mix={shortcutKeyStyle}>Enter / Leertaste</kbd>
                      <span>Element aufnehmen bzw. ablegen (Greifmodus)</span>
                    </li>
                    <li mix={shortcutRowStyle}>
                      <kbd mix={shortcutKeyStyle}>↑ / ↓</kbd>
                      <span>Fokus bewegen; beim Greifen das Element verschieben</span>
                    </li>
                    <li mix={shortcutRowStyle}>
                      <kbd mix={shortcutKeyStyle}>Strg/Cmd + ↑↓</kbd>
                      <span>Element direkt verschieben</span>
                    </li>
                    <li mix={shortcutRowStyle}>
                      <kbd mix={shortcutKeyStyle}>Esc</kbd>
                      <span>Greifen abbrechen oder Dialog schließen</span>
                    </li>
                    <li mix={shortcutRowStyle}>
                      <kbd mix={shortcutKeyStyle}>Strg/Cmd + Z</kbd>
                      <span>Letzte Aktion rückgängig (außerhalb von Eingabefeldern)</span>
                    </li>
                    <li mix={shortcutRowStyle}>
                      <kbd mix={shortcutKeyStyle}>Doppelklick</kbd>
                      <span>Elementtext bearbeiten (oder Stift-Symbol)</span>
                    </li>
                    <li mix={shortcutRowStyle}>
                      <kbd mix={shortcutKeyStyle}>?</kbd>
                      <span>Diese Hilfe öffnen</span>
                    </li>
                  </ul>
                  <p mix={targetPickerHintStyle}>
                    Der Greifmodus bleibt aktiv, bis du Enter/Leertaste drückst oder Esc abbrichst.
                  </p>
                </div>
              </div>
            </dialog>
          )}

          {items.length === 0 ? (
            <div
              mix={css({
                padding: `${theme.space.xxl} ${theme.space.lg}`,
                textAlign: 'center',
                color: theme.colors.text.muted,
              })}
            >
              Noch keine Elemente. Füge oben eines hinzu.
            </div>
          ) : vis.length === 0 ? (
            <div
              mix={css({
                padding: `${theme.space.xl} ${theme.space.lg}`,
                textAlign: 'center',
                color: theme.colors.text.muted,
              })}
            >
              <p mix={css({ margin: 0 })}>
                {listFilter.trim()
                  ? `Keine Treffer für „${listFilter.trim()}“.`
                  : 'Keine Elemente in dieser Ansicht.'}
              </p>
              <button
                type="button"
                mix={[
                  button({ tone: 'secondary' }),
                  resetFiltersStyle,
                  on('click', () => resetFilters()),
                ]}
              >
                Filter zurücksetzen
              </button>
            </div>
          ) : (
            <div
              role="list"
              mix={[
                css({
                  // Fill the card's remaining height and scroll internally
                  // so the element list is always a bounded, scrollable
                  // region inside the viewport — with any number of items.
                  // (A fixed 320px cap grew the card past the viewport,
                  // pushing later elements below the fold.) Auto basis keeps
                  // items part of the card's natural height when short.
                  flexGrow: 1,
                  flexShrink: 1,
                  flexBasis: 'auto',
                  minHeight: 0,
                  overflowY: 'auto',
                  display: 'flex',
                  flexDirection: 'column',
                  // Use the standardized scrollbar properties (Chrome/Edge
                  // 121+, Firefox, Safari 18.2+) instead of the non-standard
                  // ::-webkit-scrollbar pseudo-elements, which Firefox
                  // ignores — that was leaving the element list without a
                  // scrollbar when it overflowed.
                  scrollbarWidth: 'thin',
                  scrollbarColor: `${theme.colors.border.strong} ${theme.surface.lvl2}`,
                }),
                ref((el) => view.onListRef(el)),
                // Browser-only `ListsDragController` Mixable: binds the
                // delegated drag-and-drop wiring (row reorder, cross-list
                // move, merge) to this container; see lists-drag.ts.
                view.drag,
                // Browser-only `ListsItemMenuController` Mixable: binds the
                // row menu's outside-pointer/Escape listeners to this container.
                view.itemMenu,
              ]}
            >
              {vis.map((item, index) => {
                let realIndex = realIndexById.get(item.id) ?? index
                // Humanized due date for the badge (heute/morgen/überfällig);
                // done items never read as overdue.
                let dueInfo = item.due != null ? dueBadge(item.due, item.done === true) : null
                let rowEditing = editingIndex === realIndex
                let menuOpen = openItemMenuId === item.id
                return (
                  <div
                    key={item.id}
                    data-grabbed={item.id === grabbedId ? '' : undefined}
                    data-item-actions-open={menuOpen ? '' : undefined}
                    mix={[
                      css({
                        position: 'relative',
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: theme.space.md,
                        alignItems: 'center',
                        // Dense rows: the comfortable `md` padding cost 49px
                        // per row, so more of the card's height goes to rows
                        // instead of whitespace. Keep padding as longhands:
                        // a `padding` shorthand alongside `paddingRight` in
                        // the same descriptor loses its top/bottom sides.
                        paddingTop: theme.space.sm,
                        paddingBottom: theme.space.sm,
                        paddingLeft: theme.space.md,
                        // Keep a right gutter for the overlay action cluster
                        // (edit, move, delete, up, down); the cluster itself is
                        // absolute and takes no layout space.
                        paddingRight: '12.5rem',
                        borderBottom:
                          index < vis.length - 1
                            ? `1px solid ${theme.colors.border.subtle}`
                            : 'none',
                        backgroundColor: index % 2 === 0 ? theme.surface.lvl0 : theme.surface.lvl1,
                        // Pointer reveal is gated on the row kebab (or the
                        // action cluster itself), not on the whole row. As soon
                        // as the cluster appears under a moving pointer it
                        // would otherwise steal clicks from the row content.
                        //
                        // Keyboard focus must still reveal the cluster, but
                        // `:focus-within` also matches a button a *mouse*
                        // click just focused. Moving a row down leaves the
                        // clicked row's DOM node in place, so its cluster
                        // stayed pinned open while the row that slid under the
                        // stationary cursor revealed its own — two toolbars
                        // visible at once. `:focus-visible` keeps pointer focus
                        // from pinning a cluster; it still matches the row and
                        // any descendant focused by keyboard.
                        '&:has([data-item-menu-button]:hover, [data-item-actions]:hover) [data-item-actions]':
                          {
                            opacity: '1',
                            pointerEvents: 'auto',
                          },
                        '&:focus-visible [data-item-actions]': {
                          opacity: '1',
                          pointerEvents: 'auto',
                        },
                        '&:has(:focus-visible) [data-item-actions]': {
                          opacity: '1',
                          pointerEvents: 'auto',
                        },
                        '&[data-item-actions-open] [data-item-actions]': {
                          opacity: '1',
                          pointerEvents: 'auto',
                        },
                        '&[data-tooltip-open] [data-item-actions]': {
                          opacity: '1',
                          pointerEvents: 'auto',
                        },
                        '&:focus-visible': {
                          outline: `2px solid ${theme.colors.focus.ring}`,
                          outlineOffset: '-2px',
                        },
                        // On touch the hover cluster is replaced by the
                        // kebab + inline menu, so the right gutter is no longer
                        // needed and the menu can wrap below the row.
                        //
                        // The same release applies below 900px: a mouse user on
                        // a narrow window now gets the kebab too (see
                        // itemActionsStyle), and keeping the 12.5rem gutter would
                        // leave the label with 2px at 390px (measured).
                        [media.hoverNoneOrLower.lg]: {
                          paddingRight: theme.space.md,
                          rowGap: theme.space.xs,
                        },
                        '&[data-grabbed]': {
                          boxShadow: `inset 0 0 0 2px ${theme.colors.focus.ring}`,
                        },
                      }),
                      on('keydown', (e) => handleRowKeyDown(e, index)),
                      on('click', (event) => {
                        view.setFocusedId(item.id)
                        // The second click of a native double click carries
                        // detail === 2; this is the row-level edit affordance
                        // alongside the pencil button. Ignore double clicks on
                        // nested controls (checkbox, kebab, action buttons, tag
                        // chips) so they keep their own behavior.
                        if (event.detail !== 2) return
                        let target = event.target
                        if (
                          target instanceof Element &&
                          target.closest('input, button, a, textarea, select')
                        ) {
                          return
                        }
                        startEditing(realIndex)
                      }),
                      ...(view.enteringItemIds.has(item.id)
                        ? [animateEntrance(entrance(rowEntranceConfig))]
                        : []),
                      rowExit,
                    ]}
                    role="listitem"
                    draggable={rowDraggable}
                    data-index={realIndex}
                    data-item-id={item.id}
                    tabIndex={item.id === activeId ? 0 : -1}
                  >
                    <input
                      type="checkbox"
                      data-select-item={item.id}
                      checked={selectedItemIds.has(item.id)}
                      aria-label={
                        selectedItemIds.has(item.id)
                          ? 'Element von der Auswahl entfernen'
                          : 'Element auswählen'
                      }
                      title={
                        selectedItemIds.has(item.id)
                          ? 'Element von der Auswahl entfernen'
                          : 'Element auswählen'
                      }
                      mix={[selectionCheckboxStyle, on('change', () => toggleSelected(item.id))]}
                    />
                    <span mix={gripStyle} data-grip="" aria-hidden="true">
                      ⠿
                    </span>
                    <input
                      type="checkbox"
                      data-done-item={item.id}
                      checked={item.done === true}
                      aria-label={
                        item.done === true ? 'Als offen markieren' : 'Als erledigt markieren'
                      }
                      title={item.done === true ? 'Als offen markieren' : 'Als erledigt markieren'}
                      mix={[
                        doneCheckboxStyle,
                        on('change', (e) => {
                          let idx = parseInt(
                            (e.currentTarget.closest('[data-index]') as HTMLElement | null)?.dataset
                              .index || '0',
                            10,
                          )
                          toggleDone(idx)
                        }),
                      ]}
                    />
                    {rowEditing ? (
                      <div mix={[itemMainStyle, itemEditMainStyle]}>
                        <textarea
                          mix={[
                            editTextareaStyle,
                            on('input', (e) => {
                              view.setEditText(e.currentTarget.value)
                            }),
                            on('keydown', (e) => {
                              if (e.key === 'Escape') cancelEdit()
                            }),
                          ]}
                          autoFocus
                          rows={3}
                          maxLength={ITEM_LABEL_MAX_LENGTH}
                          wrap="soft"
                          defaultValue={editText}
                        />
                        <div mix={metaEditorStyle}>
                          <select
                            mix={[
                              metaFieldStyle,
                              // Uncontrolled: `defaultValue` seeds the per-row choice and
                              // `saveEdit` reads the DOM value. The editor remounts when a
                              // different item opens, so no post-mount ref is needed.
                              on('change', (e) => {
                                view.setEditPriority(
                                  (e.currentTarget.value || '') as '' | ItemPriority,
                                )
                              }),
                            ]}
                            defaultValue={editPriority}
                            aria-label="Priorität"
                          >
                            <option value="">Priorität…</option>
                            <option value="low">Niedrig</option>
                            <option value="medium">Mittel</option>
                            <option value="high">Hoch</option>
                          </select>
                          <input
                            type="date"
                            mix={[
                              metaFieldStyle,
                              // Uncontrolled via `defaultValue` (mirrors the label
                              // textarea). A controlled `value={editDue}` makes the
                              // component runtime attach a reflection listener that
                              // restores the DOM value to the last render on every
                              // `change`, and `setEditDue` never re-renders — so a picked
                              // date visually vanishes until some unrelated re-render
                              // happens to sync it. `defaultValue` is applied only at
                              // mount, so nothing reverts it while editing.
                              on('change', (e) => {
                                view.setEditDue(e.currentTarget.value)
                              }),
                            ]}
                            aria-label="Fällig am"
                            defaultValue={editDue}
                          />
                          <autocomplete.Context
                            defaultValue={editTags}
                            announcement={
                              normalizedTagQuery !== '' && tagMatches.length === 0
                                ? 'Keine Tag-Vorschläge.'
                                : ''
                            }
                            autoHighlight
                            openOnInputClick
                            onQueryChange={(nextQuery) => {
                              setTagQuery(currentTagToken(nextQuery))
                            }}
                            onValueChange={(value, reason) => {
                              // Option values are the complete replaced field text,
                              // so the vendor has already written the final DOM value.
                              if (reason !== 'option-select') return
                              view.setEditTags(value)
                              setTagQuery('')
                            }}
                          >
                            <input
                              type="text"
                              mix={[
                                metaFieldStyle,
                                // Uncontrolled via `defaultValue` (same reason as the date
                                // field): a controlled `value={editTags}` is snapped back
                                // toward the empty last-render value after each keystroke,
                                // so the user can't type a tag at all until a later render.
                                on('input', (e) => {
                                  view.setEditTags(e.currentTarget.value)
                                }),
                                // Enter only ever selects a highlighted suggestion
                                // (handled by the autocomplete mixin). With no
                                // highlight it must not save/submit the row.
                                on('keydown', (e) => {
                                  if (e.key === 'Enter') e.preventDefault()
                                }),
                                autocomplete.input(),
                              ]}
                              placeholder="Tags, kommagetrennt"
                              aria-label="Tags"
                              defaultValue={editTags}
                            />
                            <autocomplete.Portal>
                              <autocomplete.PopoverContext>
                                <div mix={[autocompletePopoverStyle, autocomplete.popover()]}>
                                  <div
                                    aria-label="Tag-Vorschläge"
                                    mix={[autocompleteListStyle, autocomplete.list()]}
                                  >
                                    {tagMatches.map((tag) => (
                                      <div
                                        key={tag}
                                        mix={[
                                          autocompleteOptionStyle,
                                          autocomplete.option({
                                            value: replaceCurrentTag(editTags, tag),
                                          }),
                                        ]}
                                      >
                                        {tag}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </autocomplete.PopoverContext>
                            </autocomplete.Portal>
                          </autocomplete.Context>
                        </div>
                      </div>
                    ) : (
                      <div mix={itemMainStyle}>
                        <span
                          mix={[
                            multilineDisplayStyle,
                            item.done === true &&
                              css({
                                textDecoration: 'line-through',
                                color: theme.colors.text.muted,
                              }),
                          ].filter(Boolean)}
                          title="Doppelklick zum Bearbeiten"
                        >
                          {item.label}
                        </span>
                        {(item.priority != null ||
                          item.due != null ||
                          (item.tags != null && item.tags.length > 0)) && (
                          <div mix={metaRowStyle}>
                            {item.priority != null && (
                              <span mix={[metaBadgeStyle, priorityBadge(item.priority)]}>
                                {priorityLabel(item.priority)}
                              </span>
                            )}
                            {item.due != null && dueInfo && (
                              <span
                                data-due-badge=""
                                data-due-overdue={dueInfo.overdue ? '' : undefined}
                                title={`Fällig: ${item.due}`}
                                mix={[
                                  metaBadgeStyle,
                                  dueBadgeStyle,
                                  ...(dueInfo.overdue ? [overdueBadgeStyle] : []),
                                ]}
                              >
                                📅 {dueInfo.text}
                              </span>
                            )}
                            {Array.from(new Set(item.tags ?? [])).map((tag) => (
                              <button
                                key={tag}
                                type="button"
                                data-tag-filter={tag}
                                mix={[
                                  metaBadgeStyle,
                                  tagChipStyle,
                                  tagChipButtonStyle,
                                  on('click', () => view.applyTagFilter(tag)),
                                ]}
                                title={`Nach Tag „${tag}" filtern`}
                                aria-label={`Elemente mit Tag ${tag} anzeigen`}
                              >
                                #{tag}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <tooltip.GroupContext>
                      {!rowEditing && (
                        <Tooltip label="Weitere Aktionen">
                          <button
                            type="button"
                            draggable="false"
                            data-item-menu-button={item.id}
                            aria-label={`Weitere Aktionen für ${item.label}`}
                            aria-expanded={menuOpen}
                            mix={[
                              itemMenuButtonStyle,
                              tooltip.trigger(),
                              keepRowActionsVisible(),
                              on('click', () => toggleItemMenu(item.id)),
                            ]}
                          >
                            ⋯
                          </button>
                        </Tooltip>
                      )}
                      <div
                        draggable="false"
                        data-item-actions
                        mix={[
                          rowEditing ? itemEditActionsStyle : itemActionsStyle,
                          rowEditing && css({ opacity: 1, pointerEvents: 'auto' }),
                        ].filter(Boolean)}
                      >
                        {rowEditing ? (
                          <>
                            <Tooltip label="Speichern">
                              <button
                                mix={[
                                  iconActionStyle,
                                  iconActionFirstStyle,
                                  tooltip.trigger(),
                                  keepRowActionsVisible(),
                                  on('click', saveEdit),
                                ]}
                                aria-label="Speichern"
                              >
                                <Glyph name="check" width={16} height={16} />
                              </button>
                            </Tooltip>
                            <Tooltip label="Abbrechen">
                              <button
                                mix={[
                                  iconActionStyle,
                                  iconActionLastStyle,
                                  tooltip.trigger(),
                                  keepRowActionsVisible(),
                                  on('click', cancelEdit),
                                ]}
                                aria-label="Abbrechen"
                              >
                                <Glyph name="close" width={16} height={16} />
                              </button>
                            </Tooltip>
                          </>
                        ) : (
                          <>
                            <Tooltip label="Bearbeiten">
                              <button
                                mix={[
                                  iconActionStyle,
                                  iconActionFirstStyle,
                                  tooltip.trigger(),
                                  keepRowActionsVisible(),
                                  on('click', () => {
                                    closeItemMenu()
                                    startEditing(realIndex)
                                  }),
                                ]}
                                aria-label="Bearbeiten"
                              >
                                <Glyph name="edit" width={16} height={16} />
                              </button>
                            </Tooltip>
                            <Tooltip label="In Liste verschieben">
                              <button
                                data-item-move-button={item.id}
                                mix={[
                                  iconActionStyle,
                                  tooltip.trigger(),
                                  keepRowActionsVisible(),
                                  on('click', (event) => {
                                    closeItemMenu()
                                    openItemMovePicker(item.id, event.currentTarget)
                                  }),
                                ]}
                                aria-label="In Liste verschieben"
                              >
                                <Glyph name="arrowRight" width={16} height={16} />
                              </button>
                            </Tooltip>
                            <Tooltip label="Löschen">
                              <button
                                mix={[
                                  iconActionStyle,
                                  iconActionDangerStyle,
                                  tooltip.trigger(),
                                  keepRowActionsVisible(),
                                  on('click', () => {
                                    // deleteItem closes the menu in a separate
                                    // commit before the exit animation starts.
                                    deleteItem(realIndex)
                                  }),
                                ]}
                                aria-label="Löschen"
                              >
                                <Glyph name="trash" width={16} height={16} />
                              </button>
                            </Tooltip>
                            {rowMovable && (
                              <>
                                <Tooltip label="Nach oben">
                                  <button
                                    mix={[
                                      iconActionStyle,
                                      buttonBehavior({
                                        disabled: index === 0,
                                        focusableWhenDisabled: true,
                                      }),
                                      tooltip.trigger(),
                                      keepRowActionsVisible(),
                                      on('click', () => {
                                        closeItemMenu()
                                        moveUp(realIndex)
                                        focusItemAction(item.id, 'Nach oben')
                                      }),
                                    ]}
                                    aria-label="Nach oben"
                                  >
                                    ↑
                                  </button>
                                </Tooltip>
                                <Tooltip label="Nach unten">
                                  <button
                                    mix={[
                                      iconActionStyle,
                                      iconActionLastStyle,
                                      buttonBehavior({
                                        disabled: index === vis.length - 1,
                                        focusableWhenDisabled: true,
                                      }),
                                      tooltip.trigger(),
                                      keepRowActionsVisible(),
                                      on('click', () => {
                                        closeItemMenu()
                                        moveDown(realIndex)
                                        focusItemAction(item.id, 'Nach unten')
                                      }),
                                    ]}
                                    aria-label="Nach unten"
                                  >
                                    ↓
                                  </button>
                                </Tooltip>
                              </>
                            )}
                          </>
                        )}
                      </div>
                    </tooltip.GroupContext>
                    {menuOpen && (
                      <div
                        draggable="false"
                        data-item-menu={item.id}
                        role="group"
                        aria-label="Element-Aktionen"
                        mix={[
                          itemMenuStyle,
                          ref((el: HTMLElement) => {
                            // Move focus into the revealed actions once, when
                            // the kebab is activated, so keyboard users land on
                            // an action instead of having to re-enter the row.
                            // Desktop pins the floating cluster; narrow/touch
                            // layouts use the inline menu below the row.
                            if (el && !el.dataset.focusReady) {
                              el.dataset.focusReady = 'true'
                              let desktopOverlay = window.matchMedia(
                                '(hover: hover) and (min-width: 901px)',
                              ).matches
                              let target = desktopOverlay
                                ? el
                                    .closest<HTMLElement>('[data-item-id]')
                                    ?.querySelector<HTMLButtonElement>(
                                      '[data-item-actions] button:not(:disabled):not([aria-disabled="true"])',
                                    )
                                : el.querySelector<HTMLButtonElement>('button')
                              target?.focus()
                            }
                          }),
                        ]}
                      >
                        <button
                          type="button"
                          mix={[
                            button({ tone: 'secondary' }),
                            itemMenuItemStyle,
                            on('click', () => startEditing(realIndex)),
                          ]}
                        >
                          Bearbeiten
                        </button>
                        {/* ↑/↓ step through the visible order, so they stay
                            available when only completed rows are hidden.
                            Text/status filters and view-only orders still
                            hide them (visibleReorderLocked). The same guard
                            is enforced in moveVisibleStep. */}
                        {rowMovable && (
                          <>
                            <button
                              type="button"
                              mix={[
                                button({ tone: 'secondary' }),
                                itemMenuItemStyle,
                                buttonBehavior({
                                  disabled: index === 0,
                                  focusableWhenDisabled: true,
                                }),
                                on('click', () => {
                                  closeItemMenu()
                                  moveUp(realIndex)
                                  focusItemTrigger(item.id)
                                }),
                              ]}
                            >
                              Nach oben
                            </button>
                            <button
                              type="button"
                              mix={[
                                button({ tone: 'secondary' }),
                                itemMenuItemStyle,
                                buttonBehavior({
                                  disabled: index === vis.length - 1,
                                  focusableWhenDisabled: true,
                                }),
                                on('click', () => {
                                  closeItemMenu()
                                  moveDown(realIndex)
                                  focusItemTrigger(item.id)
                                }),
                              ]}
                            >
                              Nach unten
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          mix={[
                            button({ tone: 'secondary' }),
                            itemMenuItemStyle,
                            on('click', () => openItemMovePicker(item.id, null)),
                          ]}
                        >
                          In Liste verschieben
                        </button>
                        <button
                          type="button"
                          mix={[
                            button({ tone: 'dangerOutline' }),
                            itemMenuItemStyle,
                            on('click', () => {
                              // deleteItem closes the menu in a separate
                              // commit, focuses the neighbour, and starts the
                              // exit animation.
                              deleteItem(realIndex)
                            }),
                          ]}
                        >
                          Löschen
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
