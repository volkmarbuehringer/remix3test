import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { toMixin, type Mixable } from 'remix/component'

import { renderListsEditor, type ListsEditorView } from './lists-view.tsx'
import { listItemRowToneStyle } from './lists-styles.ts'
import type { ListItem } from './lists-state.ts'

// ---------------------------------------------------------------------------
// /lists editor render-complexity guard (browser suite).
//
// `renderListsEditor` runs the row loop inside a single `vis.map`, and each row
// used to recompute values that are constant for the whole render but linear in
// the item count — `activeItemId()` (`items.some(...)` plus a `filterItems`
// allocation in its fallback) and a per-row `items.findIndex`. With a few
// hundred members that turned every `handle.update()` (fired on each member
// commit: the only way to persist a due date or tag) into an O(n²) scan, so a
// priority/tag edit took many seconds to paint.
//
// This pins the invariant: those helpers are evaluated a constant number of
// times per render, not once per row. No DOM or server needed — the JSX is only
// built, not mounted, so the spies observe exactly the render path.
// ---------------------------------------------------------------------------

function makeItems(count: number): ListItem[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `it-${i}`,
    label: `Member ${i}`,
    ...(i % 3 === 0 ? { done: true } : {}),
    ...(i % 5 === 0 ? { priority: 'high' as const } : {}),
    ...(i % 7 === 0 ? { due: '2026-01-01' } : {}),
    ...(i % 4 === 0 ? { tags: ['work', `t${i}`] } : {}),
  }))
}

type Counts = {
  visibleItems: number
  activeItemId: number
  reorderLocked: number
  eventDescriptors: number
}

// Walk the JSX tree built by `renderListsEditor` and collect unique direct
// `on()` descriptor objects. Reusing one descriptor across rows/buttons keeps
// the row loop from allocating O(rows) listeners on every handle.update().
function collectUniqueEventDescriptors(node: unknown, found: Set<object>): void {
  if (Array.isArray(node)) {
    for (let child of node) collectUniqueEventDescriptors(child, found)
    return
  }
  if (!node || typeof node !== 'object') return
  let vnode = node as { $rmx?: boolean; props?: Record<string, unknown> }
  if (vnode.$rmx !== true) return

  let mix = vnode.props?.mix
  let collectMix = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (let item of value) collectMix(item)
      return
    }
    if (!value || typeof value !== 'object') return
    let args = (value as { args?: unknown }).args
    if (Array.isArray(args) && typeof args[0] === 'string') found.add(value)
  }
  collectMix(mix)
  if (vnode.props && 'children' in vnode.props) {
    collectUniqueEventDescriptors(vnode.props.children, found)
  }
}

const inertDrag: Mixable<HTMLElement> = {
  [toMixin]() {
    return null
  },
}

const inertInput: Mixable<HTMLInputElement> = {
  [toMixin]() {
    return null
  },
}

function renderWithSpy(items: ListItem[]): Counts {
  let counts: Counts = { visibleItems: 0, activeItemId: 0, reorderLocked: 0, eventDescriptors: 0 }
  let noop = () => {}
  let noopAsync = async () => {}

  let view: ListsEditorView = {
    items,
    loadedListId: 7,
    title: 'Complexity guard',
    description: 'seeded',
    saving: false,
    loadingList: false,
    saveError: '',
    offline: false,
    conflictState: { show: false, serverState: null },
    draftRestored: false,
    undoSnapshot: null,
    undoKind: null,
    newItemLabel: '',
    listFilter: '',
    statusFilter: 'all',
    hideDone: false,
    sortMode: 'manual',
    reverseView: false,
    editingIndex: null,
    editText: '',
    editPriority: '',
    editDue: '',
    editTags: '',
    editingNestedId: null,
    nestedEditText: '',
    focusedNestedComposerRowId: null,
    tagQuery: '',
    selectedItemIds: new Set<string>(),
    enteringItemIds: new Set<string>(),
    copyBusy: false,
    copyError: '',
    copyNotice: '',
    picker: null,
    pickerQuery: '',
    pickerResults: [],
    pickerHasMore: false,
    pickerLoading: false,
    pickerError: '',
    pickerInput: inertInput,
    helpOpen: false,
    grabbedId: null,
    openItemMenuId: null,
    // The drag and item-menu controllers are Mixables that the JSX only builds
    // (never mounts), so inert objects satisfy the prop types.
    drag: inertDrag,
    itemMenu: inertDrag,
    visibleItems: () => {
      counts.visibleItems++
      return items
    },
    showDescription: () => true,
    statusColor: () => '#888',
    statusLabel: () => 'Gespeichert',
    isDirty: () => false,
    activeItemId: () => {
      counts.activeItemId++
      return items[0]?.id ?? null
    },
    reorderLocked: () => {
      counts.reorderLocked++
      return false
    },
    visibleReorderLocked: () => false,
    viewOrderActive: () => false,
    statusCounts: () => ({ all: items.length, open: items.length, done: 0, overdue: 0 }),
    scheduleAutosave: noop,
    saveNow: () => Promise.resolve(false),
    retrySave: noop,
    dismissSaveError: noop,
    flushNow: () => Promise.resolve(false),
    discardChanges: noop,
    copyCurrentList: noopAsync,
    reloadFromServer: noop,
    forceOverwrite: noop,
    discardDraft: noop,
    undo: noop,
    addItem: noop,
    setStatusFilter: noop,
    setHideDone: noop,
    setSortMode: noop,
    toggleReverse: noop,
    reshuffle: noop,
    resetFilters: noop,
    announce: noop,
    clearDone: noop,
    deleteSelected: noop,
    clearAll: noop,
    toggleSelectAllVisible: noop,
    setDoneSelected: noop,
    openBulkPicker: noop,
    openInsertPicker: noop,
    openItemMovePicker: noop,
    selectPickerTarget: noop,
    closeTargetPicker: noop,
    setPickerQuery: noop,
    handlePickerKeyDown: noop,
    toggleHelp: noop,
    closeHelp: noop,
    clearSelectionAndError: noop,
    toggleSelected: noop,
    toggleDone: noop,
    toggleNestedDone: noop,
    deleteNestedItem: noop,
    moveNestedItem: noop,
    startNestedEdit: noop,
    saveNestedEdit: noop,
    cancelNestedEdit: noop,
    setNestedEditText: noop,
    setNestedComposerRowFocus: noop,
    addNestedItem: () => false,
    startEditing: noop,
    saveEdit: noop,
    cancelEdit: noop,
    deleteItem: noop,
    moveUp: noop,
    moveDown: noop,
    handleRowKeyDown: noop,
    toggleItemMenu: noop,
    closeItemMenu: noop,
    focusItemTrigger: noop,
    focusItemAction: noop,
    setTitle: noop,
    setDescription: noop,
    setDescriptionMode: noop,
    setNewItemLabel: noop,
    setListFilter: noop,
    clearListFilter: noop,
    applyTagFilter: noop,
    setFocusedId: noop,
    setEditText: noop,
    setEditPriority: noop,
    setEditDue: noop,
    setEditTags: noop,
    setTagQuery: noop,
    onTitleInputRef: noop,
    onDescriptionInputRef: noop,
    onNewItemRef: noop,
    onFilterInputRef: noop,
    onSortSelectRef: noop,
    onListRef: noop,
    onCopyFormRef: noop,
    onCopyCsrfRef: noop,
    onLiveRegion: noop,
  }

  let tree = renderListsEditor(view)
  let eventDescriptors = new Set<object>()
  collectUniqueEventDescriptors(tree, eventDescriptors)
  counts.eventDescriptors = eventDescriptors.size
  return counts
}

describe('lists editor render complexity', () => {
  it('evaluates per-render constants once, not once per row', () => {
    let small = renderWithSpy(makeItems(20))
    let large = renderWithSpy(makeItems(400))

    // `visibleItems` is read once to build `vis`. `activeItemId` and
    // `reorderLocked` are hoisted above the row loop (previously O(n) each,
    // called per row). A linear-time render keeps these at a small constant
    // count whether there are 20 or 400 members.
    assert.ok(
      large.visibleItems <= 2,
      `visibleItems must not scale with rows (got ${large.visibleItems})`,
    )
    assert.ok(
      large.activeItemId <= 2,
      `activeItemId must not scale with rows (got ${large.activeItemId})`,
    )
    assert.ok(
      large.reorderLocked <= 2,
      `reorderLocked must not scale with rows (got ${large.reorderLocked})`,
    )

    // And it must not grow at all between 20 and 400 members.
    assert.equal(
      large.activeItemId,
      small.activeItemId,
      'activeItemId call count is independent of item count',
    )
    assert.equal(
      large.visibleItems,
      small.visibleItems,
      'visibleItems call count is independent of item count',
    )
    assert.ok(large.eventDescriptors > 0, 'delegated list listeners must still exist')
    assert.equal(
      large.eventDescriptors,
      small.eventDescriptors,
      `direct event descriptors must be shared across rows (${small.eventDescriptors} vs ${large.eventDescriptors})`,
    )
  })

  it('keeps per-row tone descriptors flat and module-scoped', () => {
    let even = listItemRowToneStyle(0, 4)
    let evenAgain = listItemRowToneStyle(2, 4)
    let odd = listItemRowToneStyle(1, 4)
    let evenLast = listItemRowToneStyle(2, 3)
    let oddLast = listItemRowToneStyle(3, 4)

    assert.equal(even, evenAgain, 'same parity/last state reuses the same descriptor')
    assert.notEqual(even, odd, 'alternating rows use distinct tone descriptors')
    assert.notEqual(even, evenLast, 'the last row uses a no-divider descriptor')
    assert.notEqual(odd, oddLast, 'the last odd row uses a no-divider descriptor')

    // #12595's fast key path only handles flat plain objects. Each per-row
    // tone descriptor must stay a two-property primitive object so a row never
    // JSON.stringify's the nested selector/media tree.
    for (let descriptor of [even, odd, evenLast, oddLast]) {
      let styles = descriptor.args[0]
      assert.deepEqual(
        Object.keys(styles).toSorted(),
        ['backgroundColor', 'borderBottom'],
        'per-row tone descriptor is flat',
      )
      assert.ok(
        Object.values(styles).every((value) => typeof value === 'string'),
        'per-row tone values are primitives',
      )
    }
  })
})
