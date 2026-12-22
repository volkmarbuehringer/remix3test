import { parseIsoDateUtc } from '../../../utils/date-utils.ts'

export type ItemPriority = 'low' | 'medium' | 'high'
export type SortMode = 'manual' | 'az' | 'done' | 'due' | 'updated'

export type ListItem = {
  id: string
  label: string
  /** Present only for a copied list snapshot; absent means a normal text item. */
  kind?: 'list'
  /** Copied source-list item snapshot (present when `kind === 'list'`). */
  items?: ListItem[]
  done?: boolean
  priority?: ItemPriority
  due?: string
  tags?: string[]
  updatedAt?: number
}

/** Nested list snapshots are containers: the container itself is not a task,
 *  but the text items inside it can be marked done or open. */
export function isNestedListItem(
  item: Pick<ListItem, 'kind'> | undefined | null,
): item is Pick<ListItem, 'kind' | 'items'> & { kind: 'list' } {
  return item?.kind === 'list'
}

export type ListInitialState = {
  id: number
  title: string
  description: string
  items: ListItem[]
  updated_at: number
}

export type UndoKind = 'delete' | 'clear' | 'clearDone' | 'deleteSelected' | 'bulkDone' | 'bulkOpen'

export type ListConflictState = {
  show: boolean
  serverState: ListInitialState | null
}

export function priorityLabel(p: ItemPriority): string {
  return p === 'high' ? 'Hoch' : p === 'medium' ? 'Mittel' : 'Niedrig'
}

/** German label for a status tab, shared by the editor and the PDF export. */
export function statusFilterLabel(status: StatusFilter): string {
  return status === 'open'
    ? 'Offen'
    : status === 'done'
      ? 'Erledigt'
      : status === 'overdue'
        ? 'Überfällig'
        : 'Alle'
}

/** German label for a view-only sort mode. */
export function sortModeLabel(mode: SortMode): string {
  return mode === 'az'
    ? 'A–Z'
    : mode === 'done'
      ? 'Nach Erledigt'
      : mode === 'due'
        ? 'Nach Fälligkeit'
        : mode === 'updated'
          ? 'Nach Änderung'
          : 'Manuell'
}

/**
 * Local calendar date key ("YYYY-MM-DD") for an epoch — compared against item
 * `due` strings, which are plain calendar days (no time, no timezone). ISO
 * keys sort lexicographically in chronological order.
 */
function localDateKey(date: Date): string {
  let m = String(date.getMonth() + 1).padStart(2, '0')
  let d = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${m}-${d}`
}

/**
 * Humanize a `due` date ("YYYY-MM-DD") for the badge: "heute" / "morgen" /
 * "überfällig", else a short "18.10." (with year when it differs from the
 * current one). Done items never read "überfällig" — a finished task should
 * not keep alarming. `overdue` marks the state for styling. Malformed values
 * fall through untouched (the date input is the validation boundary).
 */
export function dueBadge(
  due: string,
  done = false,
  nowMs: number = Date.now(),
): { text: string; overdue: boolean } {
  if (parseIsoDateUtc(due) === null) return { text: due, overdue: false }
  let now = new Date(nowMs)
  let today = localDateKey(now)
  if (due < today && !done) return { text: 'überfällig', overdue: true }
  if (due === today) return { text: 'heute', overdue: false }
  // Day rollover via the Date constructor so DST/month ends stay correct.
  let tomorrow = localDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
  if (due === tomorrow) return { text: 'morgen', overdue: false }
  let short = `${due.slice(8, 10)}.${due.slice(5, 7)}.`
  return due.slice(0, 4) === today.slice(0, 4)
    ? { text: short, overdue: false }
    : { text: `${short}${due.slice(0, 4)}`, overdue: false }
}

/** Shallow copy used for undo snapshots and hydration; nested list snapshots
 *  are copied recursively so no two editor states share their child array. */
export function cloneItems(items: ListItem[]): ListItem[] {
  return items.map((item) => ({
    ...item,
    ...(Array.isArray(item.tags) ? { tags: [...item.tags] } : {}),
    ...(isNestedListItem(item) ? { items: cloneItems(item.items ?? []) } : {}),
  }))
}

export function createItem(label: string, id: string, now: number): ListItem {
  return { id, label: label.trim(), updatedAt: now }
}

export function addItem(items: ListItem[], item: ListItem): ListItem[] {
  return [...items, item]
}

export function deleteItemAt(items: ListItem[], index: number): ListItem[] {
  if (!items[index]) return items
  return items.filter((_, i) => i !== index)
}

export function toggleDoneAt(items: ListItem[], index: number, now: number): ListItem[] {
  return items.map((item, i) =>
    i === index && !isNestedListItem(item)
      ? { ...item, done: !(item.done === true), updatedAt: now }
      : item,
  )
}

/** Set the completion state for every selected id in one pass. Ids that no
 *  longer exist are ignored, so a stale hidden selection can never resurrect a
 *  deleted row. Nested list snapshots are containers, not task rows, and stay
 *  untouched. */
export function setDoneByIds(
  items: ListItem[],
  ids: ReadonlySet<string>,
  done: boolean,
  now: number,
): ListItem[] {
  return items.map((item) =>
    ids.has(item.id) && !isNestedListItem(item) ? { ...item, done, updatedAt: now } : item,
  )
}

/**
 * Toggle the done state of one text item inside a nested list snapshot. The
 * owning nested-list containers on the path also get a fresh `updatedAt` so
 * "Nach Änderung" ordering reflects the edit. Returns the original array when
 * the id is unknown or belongs to a nested-list container itself.
 */
export function toggleNestedItemDone(items: ListItem[], id: string, now: number): ListItem[] {
  let changed = false
  function walk(list: ListItem[], depth: number): ListItem[] {
    let next: ListItem[] | null = null
    for (let i = 0; i < list.length; i++) {
      let item = list[i]!
      if (isNestedListItem(item)) {
        let children = item.items ?? []
        let nextChildren = walk(children, depth + 1)
        if (nextChildren !== children) {
          next ??= list.slice()
          next[i] = { ...item, items: nextChildren, updatedAt: now }
        }
      } else if (depth > 0 && !changed && item.id === id) {
        changed = true
        next ??= list.slice()
        next[i] = { ...item, done: !(item.done === true), updatedAt: now }
      }
    }
    return next ?? list
  }
  let next = walk(items, 0)
  return changed ? next : items
}

/** Delete one element (text row or nested container) inside a nested list
 *  snapshot. The owning nested containers on the path get a fresh `updatedAt`
 *  so "Nach Änderung" ordering reflects the change. Top-level ids are ignored;
 *  unknown ids return the original array. */
export function deleteNestedItem(items: ListItem[], id: string, now: number): ListItem[] {
  function walk(list: ListItem[], depth: number): ListItem[] {
    let next: ListItem[] | null = null
    for (let i = 0; i < list.length; i++) {
      let item = list[i]!
      if (depth > 0 && item.id === id) {
        next ??= list.slice(0, i)
        continue
      }
      if (isNestedListItem(item)) {
        let children = item.items ?? []
        let nextChildren = walk(children, depth + 1)
        if (nextChildren !== children) {
          next ??= list.slice(0, i)
          next.push({ ...item, items: nextChildren, updatedAt: now })
          continue
        }
      }
      if (next) next.push(item)
    }
    return next ?? list
  }
  return walk(items, 0)
}

/** Swap one nested element with its direct sibling inside the same nested
 *  list. Moving past the first/last sibling is a no-op, and owning nested
 *  containers are stamped like other nested edits. */
export function moveNestedItem(
  items: ListItem[],
  id: string,
  direction: -1 | 1,
  now: number,
): ListItem[] {
  function walk(list: ListItem[], depth: number): ListItem[] {
    if (depth > 0) {
      let index = list.findIndex((item) => item.id === id)
      if (index !== -1) {
        let target = index + direction
        if (target < 0 || target >= list.length) return list
        let next = list.slice()
        ;[next[index], next[target]] = [next[target]!, next[index]!]
        return next
      }
    }
    let next: ListItem[] | null = null
    for (let i = 0; i < list.length; i++) {
      let item = list[i]!
      if (!isNestedListItem(item)) continue
      let children = item.items ?? []
      let nextChildren = walk(children, depth + 1)
      if (nextChildren !== children) {
        next ??= list.slice()
        next[i] = { ...item, items: nextChildren, updatedAt: now }
      }
    }
    return next ?? list
  }
  return walk(items, 0)
}

/** Append a new element to the child array of one nested list container.
 *  The parent container and every ancestor container on the path get a fresh
 *  `updatedAt`; unknown, leaf, or top-level ids return the original array. */
export function appendNestedItem(
  items: ListItem[],
  parentId: string,
  item: ListItem,
  now: number,
): ListItem[] {
  function walk(list: ListItem[]): ListItem[] {
    let next: ListItem[] | null = null
    for (let i = 0; i < list.length; i++) {
      let entry = list[i]!
      if (!isNestedListItem(entry)) continue
      if (entry.id === parentId) {
        next ??= list.slice()
        next[i] = { ...entry, items: [...(entry.items ?? []), item], updatedAt: now }
        continue
      }
      let children = entry.items ?? []
      let nextChildren = walk(children)
      if (nextChildren !== children) {
        next ??= list.slice()
        next[i] = { ...entry, items: nextChildren, updatedAt: now }
      }
    }
    return next ?? list
  }
  return walk(items)
}

/** Update the name of one text item inside a nested list snapshot. Nested
 *  containers themselves stay title-read-only, and owning containers on the
 *  path get a fresh `updatedAt`. Empty labels and unknown/top-level ids are
 *  no-ops that return the original array. */
export function editNestedItemLabel(
  items: ListItem[],
  id: string,
  label: string,
  now: number,
): ListItem[] {
  let trimmed = label.trim()
  if (!trimmed) return items
  function walk(list: ListItem[], depth: number): ListItem[] {
    let next: ListItem[] | null = null
    for (let i = 0; i < list.length; i++) {
      let item = list[i]!
      if (depth > 0 && !isNestedListItem(item) && item.id === id) {
        next ??= list.slice()
        next[i] = { ...item, label: trimmed, updatedAt: now }
        continue
      }
      if (isNestedListItem(item)) {
        let children = item.items ?? []
        let nextChildren = walk(children, depth + 1)
        if (nextChildren !== children) {
          next ??= list.slice()
          next[i] = { ...item, items: nextChildren, updatedAt: now }
        }
      }
    }
    return next ?? list
  }
  return walk(items, 0)
}

/** Current label of one nested text item, or `null` when the id belongs to a
 *  nested container, a top-level row, or nothing at all. */
export function findNestedItemLabel(items: ListItem[], id: string): string | null {
  function walk(list: ListItem[], depth: number): string | null {
    for (let item of list) {
      if (depth > 0 && !isNestedListItem(item) && item.id === id) return item.label
      if (isNestedListItem(item)) {
        let found = walk(item.items ?? [], depth + 1)
        if (found !== null) return found
      }
    }
    return null
  }
  return walk(items, 0)
}

/** Sibling and parent ids around one nested element, used to restore focus to
 *  a sensible neighbour after a nested delete. `null` when the id is unknown or
 *  belongs to a top-level row. */
export function findNestedItemNeighbors(
  items: ListItem[],
  id: string,
): { parentId: string | null; prevId: string | null; nextId: string | null } | null {
  let found: { parentId: string | null; prevId: string | null; nextId: string | null } | null = null
  function walk(list: ListItem[], depth: number, parentId: string | null): void {
    if (found) return
    if (depth > 0) {
      let index = list.findIndex((item) => item.id === id)
      if (index !== -1) {
        found = {
          parentId,
          prevId: list[index - 1]?.id ?? null,
          nextId: list[index + 1]?.id ?? null,
        }
        return
      }
    }
    for (let item of list) {
      if (!isNestedListItem(item)) continue
      walk(item.items ?? [], depth + 1, item.id)
      if (found) return
    }
  }
  walk(items, 0, null)
  return found
}

export function reverseItems(items: ListItem[]): ListItem[] {
  return items.toReversed()
}

export function shuffleItems(items: ListItem[], rand: () => number = Math.random): ListItem[] {
  let next = [...items]
  for (let i = next.length - 1; i > 0; i--) {
    let j = Math.floor(rand() * (i + 1))
    ;[next[i], next[j]] = [next[j]!, next[i]!]
  }
  return next
}

export function sortItems(items: ListItem[], mode: SortMode): ListItem[] {
  let next = [...items]
  switch (mode) {
    case 'az':
      next.sort((a, b) => a.label.localeCompare(b.label, 'de'))
      break
    case 'done':
      next.sort((a, b) => (a.done === true ? 1 : 0) - (b.done === true ? 1 : 0))
      break
    case 'updated':
      next.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
      break
    case 'due':
      // Dated items first, earliest due date on top (ISO calendar days compare
      // lexicographically in chronological order); undated items keep their
      // relative order at the end (Array#sort is stable).
      next.sort((a, b) => {
        if (!a.due && !b.due) return 0
        if (!a.due) return 1
        if (!b.due) return -1
        return a.due < b.due ? -1 : a.due > b.due ? 1 : 0
      })
      break
    case 'manual':
      break
  }
  return next
}

export type StatusFilter = 'all' | 'open' | 'done' | 'overdue'

export type StatusCounts = {
  all: number
  open: number
  done: number
  overdue: number
}

/**
 * An open item whose due date is strictly before today. Mirrors the badge:
 * completed items never read as overdue, and malformed dates are ignored (the
 * date input is the validation boundary).
 */
export function isOverdueItem(
  item: ListItem,
  todayKey: string = localDateKey(new Date()),
): boolean {
  return (
    item.done !== true &&
    typeof item.due === 'string' &&
    parseIsoDateUtc(item.due) !== null &&
    item.due < todayKey
  )
}

/**
 * Status tab predicate. `done` intentionally ignores `hideDone` — the user
 * explicitly asked to see completed rows. `open` and `overdue` already exclude
 * done items, so `hideDone` only narrows the `all` tab.
 */
export function filterItemsByStatus(
  items: ListItem[],
  status: StatusFilter,
  hideDone = false,
  nowMs: number = Date.now(),
): ListItem[] {
  let today = localDateKey(new Date(nowMs))
  switch (status) {
    case 'done':
      return items.filter((item) => item.done === true)
    case 'overdue':
      return items.filter((item) => isOverdueItem(item, today))
    case 'open':
      return items.filter((item) => item.done !== true)
    case 'all':
      return hideDone ? items.filter((item) => item.done !== true) : items
    default:
      return items
  }
}

/** Counts for the status tabs. Overdue only counts open items. */
export function countItemsByStatus(items: ListItem[], nowMs: number = Date.now()): StatusCounts {
  let today = localDateKey(new Date(nowMs))
  let counts: StatusCounts = { all: items.length, open: 0, done: 0, overdue: 0 }
  for (let item of items) {
    if (item.done === true) {
      counts.done++
    } else {
      counts.open++
      if (isOverdueItem(item, today)) counts.overdue++
    }
  }
  return counts
}

type ViewOrderOptions = {
  reverse?: boolean
  /** Stable random ranking (item ids in display order). Overrides `mode`. */
  shuffleOrder?: readonly string[] | null
}

/**
 * View-only ordering. It never touches the persisted array: sort/reverse/
 * shuffle are applied to a copy for display, so the manual order survives until
 * the user explicitly reorders with drag/keyboard.
 */
export function orderViewItems(
  items: ListItem[],
  mode: SortMode,
  options: ViewOrderOptions = {},
): ListItem[] {
  let next: ListItem[]
  let shuffleOrder = options.shuffleOrder
  if (shuffleOrder && shuffleOrder.length > 0) {
    let rank = new Map(shuffleOrder.map((id, index) => [id, index]))
    next = items.toSorted(
      (a, b) =>
        (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER),
    )
  } else {
    next = sortItems(items, mode)
  }
  return options.reverse ? reverseItems(next) : next
}

type ItemViewOptions = {
  query?: string
  status?: StatusFilter
  hideDone?: boolean
  sort?: SortMode
} & ViewOrderOptions

/**
 * The single composition used by the editor: text/tag filter → status filter →
 * view-only ordering. Each stage is pure, so callers can reuse the pieces.
 */
export function buildVisibleItems(
  items: ListItem[],
  options: ItemViewOptions = {},
  nowMs: number = Date.now(),
): ListItem[] {
  let filtered = filterItems(items, options.query ?? '')
  filtered = filterItemsByStatus(
    filtered,
    options.status ?? 'all',
    options.hideDone ?? false,
    nowMs,
  )
  return orderViewItems(filtered, options.sort ?? 'manual', {
    reverse: options.reverse ?? false,
    shuffleOrder: options.shuffleOrder ?? null,
  })
}

export function clearDoneItems(items: ListItem[]): { items: ListItem[]; removedIds: string[] } {
  // Nested containers are never removed by done-state operations; inner done
  // states are toggled in place via toggleNestedItemDone.
  let removedIds = items
    .filter((item) => !isNestedListItem(item) && item.done === true)
    .map((item) => item.id)
  return {
    items: items.filter((item) => isNestedListItem(item) || item.done !== true),
    removedIds,
  }
}

export function removeItemsByIds(
  items: ListItem[],
  ids: ReadonlySet<string>,
): { items: ListItem[]; removed: ListItem[] } {
  let removed = items.filter((item) => ids.has(item.id))
  return { items: items.filter((item) => !ids.has(item.id)), removed }
}

export function toggleSelected(selected: ReadonlySet<string>, id: string): Set<string> {
  let next = new Set(selected)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

export function toggleAllVisible(selected: ReadonlySet<string>, visibleIds: string[]): Set<string> {
  let all = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id))
  let next = new Set(selected)
  if (all) {
    for (let id of visibleIds) next.delete(id)
  } else {
    for (let id of visibleIds) next.add(id)
  }
  return next
}

type ItemEdit = {
  label: string
  priority: '' | ItemPriority
  due: string
  tags: string
}

export function editItemFields(item: ListItem, edit: ItemEdit, now: number): ListItem {
  if (isNestedListItem(item)) return item
  let next: ListItem = { ...item, label: edit.label.trim(), updatedAt: now }
  if (edit.priority) next.priority = edit.priority
  else delete next.priority
  if (edit.due.trim()) next.due = edit.due.trim()
  else delete next.due
  // Dedupe tags so a repeated value can't produce duplicate keys later.
  let tags = [
    ...new Set(
      edit.tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ]
  if (tags.length > 0) next.tags = tags
  else delete next.tags
  return next
}

export function itemsFingerprint(items: ListItem[]): string {
  return JSON.stringify(items)
}

export function parseItemsFingerprint(fingerprint: string): ListItem[] {
  return JSON.parse(fingerprint) as ListItem[]
}

/** In-list search: a falsy query returns the original reference (no copy).
 *  Matches the label or any tag, case-insensitive substring. */
export function filterItems(items: ListItem[], query: string): ListItem[] {
  let q = query.trim().toLowerCase()
  if (!q) return items
  return items.filter(
    (item) =>
      item.label.toLowerCase().includes(q) ||
      (item.tags ?? []).some((t) => t.toLowerCase().includes(q)),
  )
}

/** Distinct tags already used in the list, in first-seen order. */
export function distinctTags(items: ListItem[]): string[] {
  return [...new Set(items.flatMap((item) => item.tags ?? []))]
}

/** The tag currently being typed: text after the last comma, trimmed. */
export function currentTagToken(value: string): string {
  return value.slice(value.lastIndexOf(',') + 1).trim()
}

/**
 * Replace the token after the last comma with `tag` and append `, ` for the
 * next tag. Earlier tags keep their exact text/formatting.
 */
export function replaceCurrentTag(value: string, tag: string): string {
  let comma = value.lastIndexOf(',')
  let head = comma === -1 ? '' : value.slice(0, comma + 1)
  let token = comma === -1 ? value : value.slice(comma + 1)
  let leading = token.slice(0, token.length - token.trimStart().length)
  let prefix = head ? head + (head.endsWith(' ') ? '' : ' ') : leading
  return `${prefix}${tag}, `
}
