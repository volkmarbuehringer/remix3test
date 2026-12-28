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
  findNestedItemLabel,
  isNestedListItem,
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
  listItemRowStyle,
  listItemRowToneStyle,
  listItemDoneStyle,
  nestedListRowStyle,
  nestedListMarkerStyle,
  nestedListGroupMarkerStyle,
  nestedListTitleStyle,
  nestedListBlockStyle,
  nestedTopLevelBlockStyle,
  nestedSubListBlockStyle,
  nestedListMetaBadgeStyle,
  nestedListTypeBadgeStyle,
  nestedListDoneBadgeStyle,
  nestedListItemsStyle,
  nestedListItemRowStyle,
  nestedListGroupRowStyle,
  nestedListItemMainStyle,
  nestedListItemLabelStyle,
  nestedListItemDoneStyle,
  nestedListItemCheckboxStyle,
  nestedListItemMenuButtonStyle,
  nestedListItemMenuStyle,
  nestedListItemMenuItemStyle,
  nestedListItemMenuItemDangerStyle,
  nestedListItemMenuGlyphStyle,
  nestedListItemEditStyle,
  nestedListItemEditTextareaStyle,
  nestedListItemEditActionsStyle,
  nestedListItemEditButtonStyle,
  nestedListComposerStyle,
  nestedSubListComposerStyle,
  nestedListComposerInputStyle,
  nestedListComposerButtonStyle,
  nestedListEmptyStyle,
  rowActionsForcedStyle,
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

const tooltipTrigger = tooltip.trigger()

/**
 * Keeps the hover-revealed row toolbar visible while one of its tooltips is
 * open. The pointer can otherwise leave the row on the way to the popup and
 * fade the cluster out from under its own tooltip.
 *
 * One shared descriptor keeps the per-row render path from minting a new
 * handler and `on()` descriptor for every tooltip button; `currentTarget`
 * identifies the button's row.
 */
const rowActionsKeepVisible = tooltip.onTooltipOpenChange<HTMLElement>((event) => {
  let row = event.currentTarget.closest<HTMLElement>('[data-item-id]')
  if (!row) return
  if (event.open) row.setAttribute('data-tooltip-open', '')
  else row.removeAttribute('data-tooltip-open')
})

// The ↑/↓ buttons exist on every row. Reuse the two behavior descriptors
// instead of minting a fresh `buttonBehavior({ disabled: … })` descriptor per
// button during each render.
const rowMoveButtonEnabled = buttonBehavior({ focusableWhenDisabled: true })
const rowMoveButtonDisabled = buttonBehavior({ disabled: true, focusableWhenDisabled: true })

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
  editingNestedId: string | null
  nestedEditText: string
  focusedNestedComposerRowId: string | null
  /** Current comma-delimited token used to filter tag suggestions. */
  tagQuery: string
  selectedItemIds: Set<string>
  /** Rows added client-side this commit; only these get an entrance animation. */
  enteringItemIds: ReadonlySet<string>
  copyBusy: boolean
  copyError: string
  copyNotice: string
  picker: {
    purpose: 'copy' | 'move' | 'insert'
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
  openInsertPicker: (trigger: HTMLElement | null) => void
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
  toggleNestedDone: (id: string) => void
  deleteNestedItem: (id: string) => void
  moveNestedItem: (id: string, direction: -1 | 1) => void
  startNestedEdit: (id: string) => void
  saveNestedEdit: () => void
  cancelNestedEdit: () => void
  setNestedEditText: (value: string) => void
  setNestedComposerRowFocus: (rowId: string | null) => void
  addNestedItem: (parentId: string, label: string) => boolean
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
  setDescriptionMode: (mode: 'open' | 'closed') => void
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

function renderNestedRowMenu(
  child: ListItem,
  index: number,
  total: number,
  menuOpen: boolean,
): RemixNode {
  if (!child.id) return null
  let label = child.label || UNTITLED_LIST_LABEL
  return (
    <>
      <button
        type="button"
        draggable="false"
        data-nested-item-menu-button={child.id}
        aria-label={`Weitere Aktionen für ${label}`}
        aria-expanded={menuOpen}
        mix={nestedListItemMenuButtonStyle}
      >
        ⋯
      </button>
      {menuOpen && (
        <div
          draggable="false"
          data-nested-item-menu={child.id}
          role="group"
          aria-label="Element-Aktionen"
          mix={[
            nestedListItemMenuStyle,
            ref((el: HTMLElement) => {
              if (el && !el.dataset.focusReady) {
                el.dataset.focusReady = 'true'
                el.querySelector<HTMLButtonElement>(
                  'button:not(:disabled):not([aria-disabled="true"])',
                )?.focus()
              }
            }),
          ]}
        >
          {!isNestedListItem(child) && (
            <button type="button" data-nested-row-action="edit" mix={nestedListItemMenuItemStyle}>
              <span mix={nestedListItemMenuGlyphStyle} aria-hidden="true">
                <Glyph name="edit" width={14} height={14} />
              </span>
              Bearbeiten
            </button>
          )}
          <button
            type="button"
            data-nested-row-action="up"
            mix={[
              nestedListItemMenuItemStyle,
              index === 0 ? rowMoveButtonDisabled : rowMoveButtonEnabled,
            ]}
          >
            <span mix={nestedListItemMenuGlyphStyle} aria-hidden="true">
              <Glyph name="chevronUp" width={14} height={14} />
            </span>
            Nach oben
          </button>
          <button
            type="button"
            data-nested-row-action="down"
            mix={[
              nestedListItemMenuItemStyle,
              index === total - 1 ? rowMoveButtonDisabled : rowMoveButtonEnabled,
            ]}
          >
            <span mix={nestedListItemMenuGlyphStyle} aria-hidden="true">
              <Glyph name="chevronDown" width={14} height={14} />
            </span>
            Nach unten
          </button>
          <button
            type="button"
            data-nested-row-action="delete"
            mix={[nestedListItemMenuItemStyle, nestedListItemMenuItemDangerStyle]}
          >
            <span mix={nestedListItemMenuGlyphStyle} aria-hidden="true">
              <Glyph name="trash" width={14} height={14} />
            </span>
            Löschen
          </button>
        </div>
      )}
    </>
  )
}

function submitNestedComposer(
  view: ListsEditorView,
  parentId: string,
  input: HTMLTextAreaElement,
): void {
  if (!view.addNestedItem(parentId, input.value)) return
  input.value = ''
  input.focus()
}

function renderNestedComposer(
  view: ListsEditorView,
  parentId: string | undefined,
  parentLabel: string | undefined,
  depth = 0,
): RemixNode {
  if (!parentId) return null
  let label = parentLabel?.trim() || UNTITLED_LIST_LABEL
  return (
    <div
      mix={[nestedListComposerStyle, ...(depth > 0 ? [nestedSubListComposerStyle] : [])]}
      data-nested-composer={parentId}
    >
      <textarea
        draggable="false"
        data-nested-new-item-input={parentId}
        aria-label={`Neues Element in ${label}`}
        placeholder="Neuer Eintrag…"
        rows={1}
        maxLength={ITEM_LABEL_MAX_LENGTH}
        wrap="soft"
        mix={[
          nestedListComposerInputStyle,
          on('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submitNestedComposer(view, parentId, e.currentTarget)
            }
          }),
          // Release the ancestor row's drag gesture before focus/caret handling
          // runs, mirroring the top-level row's inline-edit drag lock.
          on('pointerdown', (e) => {
            let row = e.currentTarget.closest<HTMLElement>('[data-item-id]')
            if (row) row.draggable = false
          }),
          on('focus', (e) => {
            let rowId = e.currentTarget.closest<HTMLElement>('[data-item-id]')?.dataset.itemId
            view.setNestedComposerRowFocus(rowId ?? null)
          }),
          on('blur', () => {
            view.setNestedComposerRowFocus(null)
          }),
        ]}
      />
      <button
        type="button"
        draggable="false"
        data-nested-add-item={parentId}
        aria-label={`Element zu ${label} hinzufügen`}
        mix={[
          button({ tone: 'secondary' }),
          nestedListComposerButtonStyle,
          on('click', (e) => {
            let composer = e.currentTarget.closest<HTMLElement>('[data-nested-composer]')
            let input = composer?.querySelector<HTMLTextAreaElement>('[data-nested-new-item-input]')
            if (input) submitNestedComposer(view, parentId, input)
          }),
        ]}
      >
        + Eintrag
      </button>
    </div>
  )
}

function renderNestedListItems(
  items: ListItem[],
  view: ListsEditorView,
  parentId: string | undefined,
  parentLabel: string | undefined,
  depth = 0,
): RemixNode {
  let composer = renderNestedComposer(view, parentId, parentLabel, depth)
  let blockMix =
    depth === 0 ? [nestedListBlockStyle, nestedTopLevelBlockStyle] : nestedSubListBlockStyle
  if (items.length === 0) {
    return (
      <div mix={blockMix} data-nested-list="">
        <p mix={nestedListEmptyStyle}>Keine Einträge</p>
        {composer}
      </div>
    )
  }
  return (
    <div mix={blockMix} data-nested-list="">
      <ul mix={nestedListItemsStyle}>
        {items.map((child, index) => {
          // Key by the stable item id so reordering (move up/down) keeps each
          // row's DOM node and focus/state instead of remounting by index.
          let key = child.id || `nested-${index}`
          let menuOpen = child.id ? view.openItemMenuId === child.id : false
          if (isNestedListItem(child)) {
            return (
              <li
                key={key}
                data-nested-list-item={child.id || undefined}
                mix={nestedListGroupRowStyle}
              >
                <span mix={nestedListGroupMarkerStyle} aria-hidden="true">
                  <Glyph name="menu" width={12} height={12} />
                </span>
                <div mix={nestedListItemMainStyle}>
                  <span mix={[nestedListItemLabelStyle, nestedListTitleStyle]}>
                    {child.label || UNTITLED_LIST_LABEL}
                  </span>
                  {renderNestedListItems(
                    child.items ?? [],
                    view,
                    child.id,
                    child.label || UNTITLED_LIST_LABEL,
                    depth + 1,
                  )}
                </div>
                {renderNestedRowMenu(child, index, items.length, menuOpen)}
              </li>
            )
          }
          let nestedEditing = Boolean(child.id) && view.editingNestedId === child.id
          menuOpen = !nestedEditing && child.id ? view.openItemMenuId === child.id : false
          let dueInfo = child.due != null ? dueBadge(child.due, child.done === true) : null
          let hasMeta =
            child.priority != null ||
            child.due != null ||
            (child.tags != null && child.tags.length > 0)
          return (
            <li key={key} data-nested-item={child.id || undefined} mix={nestedListItemRowStyle}>
              <input
                type="checkbox"
                data-nested-done-item={child.id || undefined}
                checked={child.done === true}
                disabled={!child.id}
                aria-label={child.done === true ? 'Als offen markieren' : 'Als erledigt markieren'}
                title={child.done === true ? 'Als offen markieren' : 'Als erledigt markieren'}
                mix={[doneCheckboxStyle, nestedListItemCheckboxStyle]}
              />
              <div mix={nestedListItemMainStyle}>
                {nestedEditing ? (
                  <div mix={nestedListItemEditStyle}>
                    <textarea
                      data-nested-edit-input={child.id}
                      aria-label={`Name für ${child.label}`}
                      mix={[
                        nestedListItemEditTextareaStyle,
                        on('input', (e) => {
                          view.setNestedEditText(e.currentTarget.value)
                        }),
                        on('keydown', (e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault()
                            view.cancelNestedEdit()
                          } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                            e.preventDefault()
                            view.saveNestedEdit()
                          }
                        }),
                      ]}
                      autoFocus
                      rows={2}
                      maxLength={ITEM_LABEL_MAX_LENGTH}
                      wrap="soft"
                      defaultValue={view.nestedEditText}
                    />
                    <div mix={nestedListItemEditActionsStyle}>
                      <button
                        type="button"
                        data-nested-edit-action="cancel"
                        mix={[
                          button({ tone: 'secondary' }),
                          nestedListItemEditButtonStyle,
                          on('click', () => view.cancelNestedEdit()),
                        ]}
                      >
                        Abbrechen
                      </button>
                      <button
                        type="button"
                        data-nested-edit-action="save"
                        mix={[
                          button({ tone: 'primary' }),
                          nestedListItemEditButtonStyle,
                          on('click', () => view.saveNestedEdit()),
                        ]}
                      >
                        Speichern
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <span
                      title="Doppelklick zum Bearbeiten"
                      mix={[
                        nestedListItemLabelStyle,
                        ...(child.done === true ? [nestedListItemDoneStyle] : []),
                      ]}
                    >
                      {child.label}
                    </span>
                    {hasMeta && (
                      <div mix={metaRowStyle}>
                        {child.priority != null && (
                          <span mix={[metaBadgeStyle, priorityBadge(child.priority)]}>
                            {priorityLabel(child.priority)}
                          </span>
                        )}
                        {child.due != null && dueInfo && (
                          <span
                            mix={[
                              metaBadgeStyle,
                              dueBadgeStyle,
                              ...(dueInfo.overdue ? [overdueBadgeStyle] : []),
                            ]}
                          >
                            📅 {dueInfo.text}
                          </span>
                        )}
                        {Array.from(new Set(child.tags ?? [])).map((tag) => (
                          <span key={tag} mix={[metaBadgeStyle, tagChipStyle]}>
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
              {!nestedEditing && renderNestedRowMenu(child, index, items.length, menuOpen)}
            </li>
          )
        })}
      </ul>
      {composer}
    </div>
  )
}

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
    editingNestedId,
    focusedNestedComposerRowId,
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
    openInsertPicker,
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
    toggleNestedDone,
    deleteNestedItem,
    moveNestedItem,
    startNestedEdit,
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
  // terms. Only the single row being edited renders the autocomplete, so skip
  // the full-list distinct-tag scan on the common non-editing render.
  let editingAny = editingIndex !== null
  let normalizedTagQuery = editingAny ? tagQuery.trim().toLocaleLowerCase('de-DE') : ''
  let tagMatches = editingAny
    ? distinctTags(items)
        .filter(
          (tag) =>
            normalizedTagQuery === '' ||
            tag.toLocaleLowerCase('de-DE').includes(normalizedTagQuery),
        )
        .slice(0, 12)
    : []

  let vis = visibleItems()
  // One-pass visible→real index map and count aggregation. The row loop runs
  // inside a `vis.map`, and every visible row needs its position in the full
  // `items` array (mutations address the real array, and the filter can
  // reorder/hide rows). Calling `items.findIndex` per row made each
  // `handle.update()` — fired on every member edit commit — O(n²). This keeps
  // the render linear and avoids the extra `filter()` allocations for the
  // progress and selection counts.
  let realIndexById = new Map<string, number>()
  let doneCount = 0
  let selectedExistingCount = 0
  for (let i = 0; i < items.length; i++) {
    let item = items[i]!
    if (!realIndexById.has(item.id)) realIndexById.set(item.id, i)
    if (item.done === true) doneCount++
    if (selectedItemIds.has(item.id)) selectedExistingCount++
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
  let totalCount = items.length
  let counts = statusCounts()
  // The All tab count must match what the tab will actually show when the
  // hide-done shortcut is active.
  let allTabCount = hideDone && statusFilter !== 'done' ? counts.open : counts.all
  let visibleSelectedCount = 0
  for (let item of vis) {
    if (selectedItemIds.has(item.id)) visibleSelectedCount++
  }
  let allVisibleSelected = vis.length > 0 && visibleSelectedCount === vis.length
  let hiddenSelectedCount = Math.max(0, selectedExistingCount - visibleSelectedCount)

  // Delegate row interactions from the single element-list container. The row
  // loop used to mint a fresh closure + `on()` descriptor for every row,
  // checkbox, tag chip, kebab, and action button (dozens per row on every
  // handle.update). These descriptors are built once per render and resolve the
  // row id/index from the DOM when the event fires.
  let rowIndexOf = (row: HTMLElement): number => parseInt(row.dataset.index || '0', 10)

  let onListChange = on<HTMLDivElement, 'change'>('change', (event) => {
    let target = event.target
    if (!(target instanceof HTMLInputElement)) return
    if (target.dataset.nestedDoneItem !== undefined) {
      let itemId = target.dataset.nestedDoneItem
      if (itemId) toggleNestedDone(itemId)
      return
    }
    if (target.dataset.selectItem !== undefined) {
      toggleSelected(target.dataset.selectItem)
      return
    }
    if (target.dataset.doneItem !== undefined) {
      let row = target.closest<HTMLElement>('[data-item-id]')
      toggleDone(row ? rowIndexOf(row) : 0)
    }
  })

  let onListKeyDown = on<HTMLDivElement, 'keydown'>('keydown', (event) => {
    let target = event.target
    if (!(target instanceof HTMLElement) || !target.matches('[role="listitem"][data-item-id]')) {
      return
    }
    handleRowKeyDown(event, rowIndexOf(target))
  })

  let onListClick = on<HTMLDivElement, 'click'>('click', (event) => {
    let target = event.target
    if (!(target instanceof Element)) return
    let row = target.closest<HTMLElement>('[data-item-id]')
    if (!row) return
    let rowId = row.dataset.itemId
    // Clicking inside a text field only places the caret. Re-rendering for the
    // row's focus state here would reset the selection in Chromium, making
    // mouse caret positioning inside inline editors feel broken.
    let editingField = target.closest(
      'textarea, select, input:not([type="checkbox"]):not([type="radio"])',
    )
    if (rowId !== undefined && !editingField) view.setFocusedId(rowId)
    if (target.closest('[disabled], [aria-disabled="true"]')) return

    let tagTrigger = target.closest<HTMLElement>('[data-tag-filter]')
    if (tagTrigger) {
      let tag = tagTrigger.dataset.tagFilter
      if (tag !== undefined) view.applyTagFilter(tag)
      return
    }

    let menuTrigger = target.closest<HTMLElement>(
      '[data-item-menu-button], [data-nested-item-menu-button]',
    )
    if (menuTrigger) {
      let itemId = menuTrigger.dataset.itemMenuButton ?? menuTrigger.dataset.nestedItemMenuButton
      if (itemId !== undefined) toggleItemMenu(itemId)
      return
    }

    let nestedActionTrigger = target.closest<HTMLElement>('[data-nested-row-action]')
    if (nestedActionTrigger) {
      let nestedRow = nestedActionTrigger.closest<HTMLElement>(
        '[data-nested-item], [data-nested-list-item]',
      )
      let nestedId = nestedRow?.dataset.nestedItem ?? nestedRow?.dataset.nestedListItem
      if (nestedId) {
        switch (nestedActionTrigger.dataset.nestedRowAction) {
          case 'edit':
            startNestedEdit(nestedId)
            break
          case 'up':
            moveNestedItem(nestedId, -1)
            break
          case 'down':
            moveNestedItem(nestedId, 1)
            break
          case 'delete':
            deleteNestedItem(nestedId)
            break
        }
      }
      return
    }

    let actionTrigger = target.closest<HTMLElement>('[data-row-action]')
    if (actionTrigger) {
      if (rowId === undefined) return
      let index = rowIndexOf(row)
      switch (actionTrigger.dataset.rowAction) {
        case 'save':
          saveEdit()
          break
        case 'cancel':
          cancelEdit()
          break
        case 'edit':
          startEditing(index)
          break
        case 'move':
          openItemMovePicker(rowId, actionTrigger)
          break
        case 'menu-move':
          openItemMovePicker(rowId, null)
          break
        case 'delete':
          deleteItem(index)
          break
        case 'up':
          closeItemMenu()
          moveUp(index)
          focusItemAction(rowId, 'Nach oben')
          break
        case 'down':
          closeItemMenu()
          moveDown(index)
          focusItemAction(rowId, 'Nach unten')
          break
        case 'menu-up':
          closeItemMenu()
          moveUp(index)
          focusItemTrigger(rowId)
          break
        case 'menu-down':
          closeItemMenu()
          moveDown(index)
          focusItemTrigger(rowId)
          break
      }
      return
    }

    if (event.detail !== 2) return
    if (target.closest('input, button, a, textarea, select')) return
    let nestedRow = target.closest<HTMLElement>('[data-nested-item]')
    let nestedId = nestedRow?.dataset.nestedItem
    if (nestedId) {
      startNestedEdit(nestedId)
      return
    }
    startEditing(rowIndexOf(row))
  })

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
                  tooltipTrigger,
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

        {/* Description — collapsed by default; expands on demand */}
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
              data-lists-description-toggle=""
              mix={[
                showDescriptionBtnStyle,
                on('click', () => {
                  view.setDescriptionMode('open')
                }),
              ]}
            >
              {description.trim() ? 'Beschreibung bearbeiten' : '+ Beschreibung hinzufügen'}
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
          <button
            type="button"
            data-insert-list-trigger=""
            mix={[
              button({ tone: 'secondary' }),
              buttonBehavior({
                disabled: loadedListId === null || saving || copyBusy,
                focusableWhenDisabled: true,
              }),
              css({
                flexShrink: 0,
                [media.lower.sm]: {
                  width: '100%',
                },
              }),
              on('click', (event) => openInsertPicker(event.currentTarget)),
            ]}
            title={
              loadedListId === null
                ? 'Liste zuerst speichern, um eine andere Liste einzufügen'
                : 'Eine andere Liste als Kopie in diese Liste einfügen'
            }
          >
            ⧉ Liste einfügen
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
                      tooltipTrigger,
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
                    {picker.purpose === 'copy'
                      ? 'In Liste kopieren'
                      : picker.purpose === 'move'
                        ? 'In Liste verschieben'
                        : 'Liste einfügen'}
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
                    {picker.purpose === 'insert'
                      ? 'Liste suchen, die als Kopie in diese Liste eingefügt wird:'
                      : `${picker.itemIds.length} ${
                          picker.itemIds.length === 1 ? 'Element' : 'Elemente'
                        } ausgewählt. Ziel-Liste suchen:`}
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
                // One delegated listener set for every row action, checkbox,
                // tag chip, kebab, and keyboard step. Built once per render.
                onListClick,
                onListChange,
                onListKeyDown,
              ]}
            >
              {vis.map((item, index) => {
                let realIndex = realIndexById.get(item.id) ?? index
                let nestedList = isNestedListItem(item)
                let nestedItems = nestedList ? (item.items ?? []) : []
                let nestedDoneCount = nestedItems.filter(
                  (child) => !isNestedListItem(child) && child.done === true,
                ).length
                // Humanized due date for the badge (heute/morgen/überfällig);
                // done items never read as overdue.
                let dueInfo =
                  !nestedList && item.due != null ? dueBadge(item.due, item.done === true) : null
                let rowEditing = !nestedList && editingIndex === realIndex
                let rowContainsNestedEdit =
                  nestedList &&
                  editingNestedId !== null &&
                  findNestedItemLabel([item], editingNestedId) !== null
                let menuOpen = openItemMenuId === item.id
                let nestedPanel = nestedList
                  ? renderNestedListItems(
                      nestedItems,
                      view,
                      item.id,
                      item.label || UNTITLED_LIST_LABEL,
                    )
                  : null
                return (
                  <div
                    key={item.id}
                    data-grabbed={item.id === grabbedId ? '' : undefined}
                    data-item-actions-open={menuOpen ? '' : undefined}
                    data-item-kind={nestedList ? 'list' : undefined}
                    mix={[
                      listItemRowStyle,
                      listItemRowToneStyle(index, vis.length),
                      ...(nestedList ? [nestedListRowStyle] : []),
                      ...(view.enteringItemIds.has(item.id)
                        ? [animateEntrance(entrance(rowEntranceConfig))]
                        : []),
                      rowExit,
                    ]}
                    role="listitem"
                    // Firefox refuses caret placement inside a text field whose
                    // draggable ancestor claims the pointer gesture, so neither a
                    // row being edited nor a nested-list container whose inner
                    // element editor/composer owns focus may be draggable.
                    draggable={
                      rowDraggable &&
                      !rowEditing &&
                      !rowContainsNestedEdit &&
                      focusedNestedComposerRowId !== item.id
                    }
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
                      mix={selectionCheckboxStyle}
                    />
                    <span mix={gripStyle} data-grip="" aria-hidden="true">
                      ⠿
                    </span>
                    {nestedList ? (
                      <span mix={nestedListMarkerStyle} aria-hidden="true" title="Eingefügte Liste">
                        <Glyph name="menu" width={14} height={14} />
                      </span>
                    ) : (
                      <input
                        type="checkbox"
                        data-done-item={item.id}
                        checked={item.done === true}
                        aria-label={
                          item.done === true ? 'Als offen markieren' : 'Als erledigt markieren'
                        }
                        title={
                          item.done === true ? 'Als offen markieren' : 'Als erledigt markieren'
                        }
                        mix={doneCheckboxStyle}
                      />
                    )}
                    {nestedList ? (
                      <div mix={itemMainStyle}>
                        <span
                          mix={[multilineDisplayStyle, nestedListTitleStyle]}
                          title="Eingefügte Liste (Titel schreibgeschützt)"
                        >
                          {item.label || UNTITLED_LIST_LABEL}
                        </span>
                        <div mix={metaRowStyle} data-nested-list-meta="">
                          <span mix={[metaBadgeStyle, nestedListTypeBadgeStyle]}>Liste</span>
                          <span mix={[metaBadgeStyle, nestedListMetaBadgeStyle]}>
                            {nestedItems.length} {nestedItems.length === 1 ? 'Eintrag' : 'Einträge'}
                          </span>
                          {nestedDoneCount > 0 && (
                            <span mix={[metaBadgeStyle, nestedListDoneBadgeStyle]}>
                              {nestedDoneCount} erledigt
                            </span>
                          )}
                        </div>
                      </div>
                    ) : rowEditing ? (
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
                            item.done === true && listItemDoneStyle,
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
                                mix={[metaBadgeStyle, tagChipStyle, tagChipButtonStyle]}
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
                            mix={[itemMenuButtonStyle, tooltipTrigger, rowActionsKeepVisible]}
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
                          rowEditing && rowActionsForcedStyle,
                        ].filter(Boolean)}
                      >
                        {rowEditing ? (
                          <>
                            <Tooltip label="Speichern">
                              <button
                                data-row-action="save"
                                mix={[
                                  iconActionStyle,
                                  iconActionFirstStyle,
                                  tooltipTrigger,
                                  rowActionsKeepVisible,
                                ]}
                                aria-label="Speichern"
                              >
                                <Glyph name="check" width={16} height={16} />
                              </button>
                            </Tooltip>
                            <Tooltip label="Abbrechen">
                              <button
                                data-row-action="cancel"
                                mix={[
                                  iconActionStyle,
                                  iconActionLastStyle,
                                  tooltipTrigger,
                                  rowActionsKeepVisible,
                                ]}
                                aria-label="Abbrechen"
                              >
                                <Glyph name="close" width={16} height={16} />
                              </button>
                            </Tooltip>
                          </>
                        ) : (
                          <>
                            {!nestedList && (
                              <Tooltip label="Bearbeiten">
                                <button
                                  data-row-action="edit"
                                  mix={[
                                    iconActionStyle,
                                    iconActionFirstStyle,
                                    tooltipTrigger,
                                    rowActionsKeepVisible,
                                  ]}
                                  aria-label="Bearbeiten"
                                >
                                  <Glyph name="edit" width={16} height={16} />
                                </button>
                              </Tooltip>
                            )}
                            <Tooltip label="In Liste verschieben">
                              <button
                                data-item-move-button={item.id}
                                data-row-action="move"
                                mix={[
                                  iconActionStyle,
                                  ...(nestedList ? [iconActionFirstStyle] : []),
                                  tooltipTrigger,
                                  rowActionsKeepVisible,
                                ]}
                                aria-label="In Liste verschieben"
                              >
                                <Glyph name="arrowRight" width={16} height={16} />
                              </button>
                            </Tooltip>
                            <Tooltip label="Löschen">
                              <button
                                data-row-action="delete"
                                mix={[
                                  iconActionStyle,
                                  iconActionDangerStyle,
                                  tooltipTrigger,
                                  rowActionsKeepVisible,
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
                                    data-row-action="up"
                                    mix={[
                                      iconActionStyle,
                                      index === 0 ? rowMoveButtonDisabled : rowMoveButtonEnabled,
                                      tooltipTrigger,
                                      rowActionsKeepVisible,
                                    ]}
                                    aria-label="Nach oben"
                                  >
                                    ↑
                                  </button>
                                </Tooltip>
                                <Tooltip label="Nach unten">
                                  <button
                                    data-row-action="down"
                                    mix={[
                                      iconActionStyle,
                                      iconActionLastStyle,
                                      index === vis.length - 1
                                        ? rowMoveButtonDisabled
                                        : rowMoveButtonEnabled,
                                      tooltipTrigger,
                                      rowActionsKeepVisible,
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
                        {!nestedList && (
                          <button
                            type="button"
                            data-row-action="edit"
                            mix={[button({ tone: 'secondary' }), itemMenuItemStyle]}
                          >
                            Bearbeiten
                          </button>
                        )}
                        {/* ↑/↓ step through the visible order, so they stay
                            available when only completed rows are hidden.
                            Text/status filters and view-only orders still
                            hide them (visibleReorderLocked). The same guard
                            is enforced in moveVisibleStep. */}
                        {rowMovable && (
                          <>
                            <button
                              type="button"
                              data-row-action="menu-up"
                              mix={[
                                button({ tone: 'secondary' }),
                                itemMenuItemStyle,
                                index === 0 ? rowMoveButtonDisabled : rowMoveButtonEnabled,
                              ]}
                            >
                              Nach oben
                            </button>
                            <button
                              type="button"
                              data-row-action="menu-down"
                              mix={[
                                button({ tone: 'secondary' }),
                                itemMenuItemStyle,
                                index === vis.length - 1
                                  ? rowMoveButtonDisabled
                                  : rowMoveButtonEnabled,
                              ]}
                            >
                              Nach unten
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          data-row-action="menu-move"
                          mix={[button({ tone: 'secondary' }), itemMenuItemStyle]}
                        >
                          In Liste verschieben
                        </button>
                        <button
                          type="button"
                          data-row-action="delete"
                          mix={[button({ tone: 'dangerOutline' }), itemMenuItemStyle]}
                        >
                          Löschen
                        </button>
                      </div>
                    )}
                    {nestedPanel}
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
