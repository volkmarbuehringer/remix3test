import {
  and,
  isNull,
  notNull,
  rawSql,
  type Database,
  type SingleTableWhere,
} from 'remix/data-table'
import { z } from 'zod/v4'

import {
  listItemsArray,
  MAX_LIST_NESTING_DEPTH,
  toListItems,
  type ItemPriority,
  type ListItem,
} from './list-json.ts'
import { int8, likePattern, queryRows } from './rows.ts'
import { lists } from './schema.ts'

/**
 * Longest item label a list may store. Longer pasted text is rejected at the
 * route boundary so no request has to lay out an arbitrarily large label; the
 * PDF export clamps any older longer label before it reaches pdfmake.
 */
export const LIST_ITEM_LABEL_MAX_CHARS = 2_000

const listWireSchema = z.object({
  id: z.number(),
  user_id: z.number().nullable(),
  // Any JSON value: the column is user data, so shape drift is tolerated at
  // read time and narrowed by parseRow/toListItems instead of failing the whole
  // page through RawRowError.
  list: z.json(),
  title: z.string(),
  description: z.string(),
  created_at: int8,
  updated_at: int8,
})

export interface ListRow {
  id: number
  user_id: number | null
  list: ListItem[]
  title: string
  description: string
  created_at: number
  updated_at: number
}

interface ListResult<T> {
  data: T
  hasMore: boolean
  offset: number
}

type PatchResult =
  | { ok: true; row: ListRow }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'conflict'; current: ListRow }

// ── Lean sidebar summaries ────────────────────────────────────────────────
// The user-facing /lists sidebar only needs id/title/description/updated_at
// plus the item counts, so we compute the counts in SQL (jsonb_array_length +
// a filtered jsonb_array_elements subquery) instead of loading and parsing the
// whole `list` JSON array into JS for every list on the page. This keeps the
// count columns honest about their wire types: `jsonb_array_length` is int4
// (number), `count(*)` is int8 (string) — both coerced at the decode boundary.
const listSummaryWireSchema = z.object({
  id: z.number(),
  title: z.string(),
  description: z.string(),
  updated_at: int8,
  item_count: z.coerce.number(),
  done_count: z.coerce.number(),
})

export interface ListSummary {
  id: number
  title: string
  description: string
  updated_at: number
  count: number
  doneCount: number
}

export type SidebarSort = 'recent' | 'name' | 'count'

interface ListSummaryResult extends ListResult<ListSummary[]> {
  total: number
}

function toSummary(row: z.output<typeof listSummaryWireSchema>): ListSummary {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    updated_at: Number(row.updated_at),
    count: row.item_count,
    doneCount: row.done_count,
  }
}

function parseRow(row: Record<string, unknown>): ListRow {
  let list = row.list
  // Raw SQL bypasses the `lists` afterRead hook, so repeat its unwrap here. The
  // element projection is shared with afterRead via toListItems.
  while (typeof list === 'string') {
    try {
      list = JSON.parse(list)
    } catch {
      list = []
      break
    }
  }
  return {
    id: Number(row.id),
    user_id: row.user_id != null ? Number(row.user_id) : null,
    list: toListItems(list),
    title: String(row.title ?? ''),
    description: String(row.description ?? ''),
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
  }
}

export interface ListItemInput {
  id?: string | undefined
  label: string
  kind?: 'list' | undefined
  items?: ListItemInput[] | undefined
  done?: boolean | undefined
  priority?: ItemPriority | undefined
  due?: string | undefined
  tags?: string[] | undefined
  updatedAt?: number | undefined
}

function assignStableIds(items: ListItemInput[], depth = 0): ListItem[] {
  return items.map((item) => {
    let id =
      item.id && typeof item.id === 'string' && item.id.length > 0 ? item.id : crypto.randomUUID()
    if (item.kind === 'list') {
      return {
        id,
        label: item.label,
        kind: 'list',
        items:
          depth < MAX_LIST_NESTING_DEPTH
            ? assignStableIds(Array.isArray(item.items) ? item.items : [], depth + 1)
            : [],
        ...(typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
          ? { updatedAt: item.updatedAt }
          : {}),
      }
    }
    return {
      id,
      label: item.label,
      ...(typeof item.done === 'boolean' ? { done: item.done } : {}),
      // Preserve per-item metadata, dropping empty/unset values so the stored
      // JSONB stays clean and deterministic (no empty strings or arrays).
      ...(item.priority != null ? { priority: item.priority } : {}),
      ...(typeof item.due === 'string' && item.due.length > 0 ? { due: item.due } : {}),
      ...(Array.isArray(item.tags) && item.tags.length > 0 ? { tags: item.tags } : {}),
      ...(typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
        ? { updatedAt: item.updatedAt }
        : {}),
    }
  })
}

/**
 * Deep-copy a snapshot item with fresh ids at every nesting level. Used by
 * copy/merge/insert paths so a copied snapshot never shares ids with the
 * source list inside the destination row.
 */
function cloneItemWithFreshId(item: ListItem): ListItem {
  if (item.kind === 'list') {
    return {
      id: crypto.randomUUID(),
      label: item.label,
      kind: 'list',
      items: (item.items ?? []).map(cloneItemWithFreshId),
      ...(typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
        ? { updatedAt: item.updatedAt }
        : {}),
    }
  }
  return {
    id: crypto.randomUUID(),
    label: item.label,
    ...(typeof item.done === 'boolean' ? { done: item.done } : {}),
    ...(item.priority != null ? { priority: item.priority } : {}),
    ...(typeof item.due === 'string' && item.due.length > 0 ? { due: item.due } : {}),
    ...(Array.isArray(item.tags) && item.tags.length > 0 ? { tags: [...item.tags] } : {}),
    ...(typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
      ? { updatedAt: item.updatedAt }
      : {}),
  }
}

// Guarded reads: see `list-json.ts`. Element drift is narrowed by parseRow.
const LIST_ITEMS_ARRAY = listItemsArray('list')

/** Soft-deleted rows are hidden from every `/lists` read and write path. */
function activeListWhere(extra: SingleTableWhere<typeof lists>): SingleTableWhere<typeof lists> {
  return and(isNull('deleted_at'), extra)
}

export async function getAllLists(
  db: Database,
  options: { offset?: number; limit?: number; filter?: string | undefined },
  userId?: number,
): Promise<ListResult<ListRow[]>> {
  let offset = Math.max(0, options.offset ?? 0)
  let limit = Math.max(1, Math.min(options.limit ?? 20, 100))
  let rawFilter = options.filter
  let searchPattern = likePattern(rawFilter)

  let rows: ListRow[]
  let hasMore: boolean

  if (searchPattern) {
    let args: unknown[] = [searchPattern, limit + 1, offset]
    let ownerClause = ''
    if (userId != null) {
      args.push(userId)
      ownerClause = 'AND user_id = $4'
    }
    rows = (
      await queryRows(
        db,
        rawSql(
          `SELECT id, user_id, ${LIST_ITEMS_ARRAY} AS list, title, description, created_at, updated_at
       FROM lists
       WHERE deleted_at IS NULL AND (title ILIKE $1
          OR description ILIKE $1
          OR EXISTS (
            SELECT 1 FROM jsonb_array_elements(${LIST_ITEMS_ARRAY}) item
            WHERE item->>'label' ILIKE $1
          )) ${ownerClause}
       ORDER BY created_at DESC, id DESC
       LIMIT $2 OFFSET $3`,
          args,
        ),
        listWireSchema,
      )
    ).map((row) => parseRow(row as Record<string, unknown>))
    hasMore = rows.length > limit
    if (hasMore) rows.pop()
  } else {
    let raw = await db.findMany(lists, {
      limit: limit + 1,
      offset,
      orderBy: [
        ['created_at', 'desc'],
        ['id', 'desc'],
      ] as const,
      where: userId != null ? activeListWhere({ user_id: userId }) : isNull('deleted_at'),
    })
    rows = raw.map((r: Record<string, unknown>) => parseRow(r))
    hasMore = rows.length > limit
    if (hasMore) rows.pop()
  }

  return { data: rows, hasMore, offset }
}

// Shared SELECT prefix for the lean sidebar summaries. We intentionally select
// only the columns the sidebar displays plus the two computed counts — never
// the whole `list` JSON array — so a page of lists costs one row per list with
// scalar columns instead of deserializing every item into JS.
const summaryColumns = `SELECT id, title, description, updated_at,
       COALESCE(jsonb_array_length(${LIST_ITEMS_ARRAY}), 0) AS item_count,
       COALESCE((SELECT count(*) FROM jsonb_array_elements(${LIST_ITEMS_ARRAY}) e WHERE e->>'done' = 'true'), 0) AS done_count
    FROM lists`

export async function getListSummaries(
  db: Database,
  options: {
    offset?: number
    limit?: number
    filter?: string | undefined
    sort?: SidebarSort | undefined
  },
  userId?: number,
): Promise<ListSummaryResult> {
  let offset = Math.max(0, options.offset ?? 0)
  let limit = Math.max(1, Math.min(options.limit ?? 20, 100))
  let rawFilter = options.filter
  let searchPattern = likePattern(rawFilter)
  let orderBy =
    options.sort === 'name'
      ? "LOWER(COALESCE(NULLIF(title, ''), description, '')) ASC, id ASC"
      : options.sort === 'count'
        ? 'item_count DESC, updated_at DESC, id DESC'
        : 'updated_at DESC, id DESC'

  let rows: ListSummary[]
  let hasMore: boolean
  let total: number

  if (searchPattern) {
    let args: unknown[] = [searchPattern, limit + 1, offset]
    let ownerClause = ''
    let countArgs: unknown[] = [searchPattern]
    let countOwnerClause = ''
    if (userId != null) {
      args.push(userId)
      ownerClause = ' AND user_id = $4'
      countArgs.push(userId)
      countOwnerClause = ' AND user_id = $2'
    }
    rows = (
      await queryRows(
        db,
        rawSql(
          `${summaryColumns}
       WHERE deleted_at IS NULL AND (title ILIKE $1
          OR description ILIKE $1
          OR EXISTS (
            SELECT 1 FROM jsonb_array_elements(${LIST_ITEMS_ARRAY}) item
            WHERE item->>'label' ILIKE $1
          )) ${ownerClause}
       ORDER BY ${orderBy}
       LIMIT $2 OFFSET $3`,
          args,
        ),
        listSummaryWireSchema,
      )
    ).map(toSummary)
    hasMore = rows.length > limit
    if (hasMore) rows.pop()

    let countRows = await queryRows(
      db,
      rawSql(
        `SELECT COUNT(*) AS total FROM lists
       WHERE deleted_at IS NULL AND (title ILIKE $1
          OR description ILIKE $1
          OR EXISTS (
            SELECT 1 FROM jsonb_array_elements(${LIST_ITEMS_ARRAY}) item
            WHERE item->>'label' ILIKE $1
          )) ${countOwnerClause}`,
        countArgs,
      ),
      z.object({ total: z.coerce.number() }),
    )
    total = countRows[0]?.total ?? 0
  } else {
    let args: unknown[] = [limit + 1, offset]
    let ownerClause = 'WHERE deleted_at IS NULL'
    let countArgs: unknown[] = []
    let countOwnerClause = 'WHERE deleted_at IS NULL'
    if (userId != null) {
      args.push(userId)
      ownerClause = 'WHERE deleted_at IS NULL AND user_id = $3'
      countArgs = [userId]
      countOwnerClause = 'WHERE deleted_at IS NULL AND user_id = $1'
    }
    rows = (
      await queryRows(
        db,
        rawSql(
          `${summaryColumns} ${ownerClause}
       ORDER BY ${orderBy}
       LIMIT $1 OFFSET $2`,
          args,
        ),
        listSummaryWireSchema,
      )
    ).map(toSummary)
    hasMore = rows.length > limit
    if (hasMore) rows.pop()

    let countRows = await queryRows(
      db,
      rawSql(`SELECT COUNT(*) AS total FROM lists ${countOwnerClause}`, countArgs),
      z.object({ total: z.coerce.number() }),
    )
    total = countRows[0]?.total ?? 0
  }

  return { data: rows, hasMore, offset, total }
}

export async function getListSummariesByIds(
  db: Database,
  ids: number[],
  userId?: number,
): Promise<ListSummary[]> {
  if (ids.length === 0) return []
  let ownerClause = userId != null ? ' AND user_id = $2' : ''
  let params: unknown[] = userId != null ? [ids, userId] : [ids]
  let rows = await queryRows(
    db,
    rawSql(
      `SELECT id, title, description, updated_at,
         COALESCE(jsonb_array_length(${LIST_ITEMS_ARRAY}), 0) AS item_count,
         COALESCE((SELECT count(*) FROM jsonb_array_elements(${LIST_ITEMS_ARRAY}) e WHERE e->>'done' = 'true'), 0) AS done_count
       FROM lists WHERE id = ANY($1::integer[]) AND deleted_at IS NULL ${ownerClause}
       ORDER BY array_position($1::integer[], id)`,
      params,
    ),
    listSummaryWireSchema,
  )
  return rows.map(toSummary)
}

export async function getListById(
  db: Database,
  id: number,
  userId?: number,
): Promise<ListRow | null> {
  let row = await db.findOne(lists, {
    where: activeListWhere(userId != null ? { id, user_id: userId } : { id }),
  })
  if (!row) return null
  return parseRow(row)
}

export async function createList(
  db: Database,
  input: {
    title?: string | undefined
    description?: string | undefined
    items?: ListItemInput[]
  },
  userId?: number,
): Promise<ListRow> {
  let now = Date.now()
  let stableItems = assignStableIds(input.items ?? [])
  let row = await db.create(
    lists,
    {
      list: stableItems,
      title: input.title ?? '',
      description: input.description ?? '',
      created_at: now,
      updated_at: now,
      ...(userId != null ? { user_id: userId } : {}),
    },
    { returnRow: true },
  )
  return parseRow(row)
}

export async function patchList(
  db: Database,
  id: number,
  partial: {
    title?: string
    description?: string
    items?: ListItemInput[]
  },
  userId?: number,
  options?: { expectedUpdatedAt?: number | undefined },
): Promise<PatchResult> {
  return await db.transaction(async (tx) => {
    let where = activeListWhere(userId != null ? { id, user_id: userId } : { id })
    let args: unknown[] = userId != null ? [id, userId] : [id]
    let locked = await tx.exec(
      `SELECT id FROM lists WHERE id = $1${userId != null ? ' AND user_id = $2' : ''} AND deleted_at IS NULL FOR UPDATE`,
      args,
    )
    if ((locked.rows ?? []).length === 0) return { ok: false, reason: 'not_found' }

    let updateWhere = where
    if (options?.expectedUpdatedAt != null) {
      // The precondition needs the current row: it detects a stale If-Match
      // before writing and supplies the `current` payload for a 409.
      let existing = await tx.findOne(lists, { where })
      if (!existing) return { ok: false, reason: 'not_found' }

      let parsed = parseRow(existing)
      if (parsed.updated_at !== options.expectedUpdatedAt) {
        return { ok: false, reason: 'conflict', current: parsed }
      }
      updateWhere = and(updateWhere, { updated_at: options.expectedUpdatedAt })
    }

    let updateFields: Record<string, unknown> = { updated_at: Date.now() }
    if (partial.title !== undefined) {
      updateFields.title = partial.title
    }
    if (partial.description !== undefined) {
      updateFields.description = partial.description
    }
    if (partial.items !== undefined) {
      updateFields.list = assignStableIds(partial.items)
    }

    // RETURNING the updated row removes the follow-up SELECT; the table's
    // afterRead hook has already decoded int8 columns and parsed `list`.
    let result = (await tx.query(lists).where(updateWhere).update(updateFields, {
      returning: '*',
    })) as { rows: Array<Record<string, unknown>> }
    let updated = result.rows[0]
    if (updated === undefined) {
      if (options?.expectedUpdatedAt != null) {
        // The optimistic-concurrency predicate matched no row: another writer
        // bumped updated_at between our read and the write. Re-read so the
        // caller can retry against the current state.
        let current = await tx.findOne(lists, { where })
        if (!current) return { ok: false, reason: 'not_found' }
        return {
          ok: false,
          reason: 'conflict',
          current: parseRow(current as Record<string, unknown>),
        }
      }
      return { ok: false, reason: 'not_found' }
    }
    return { ok: true, row: parseRow(updated) }
  })
}

export interface SoftDeletedList {
  id: number
  title: string
  description: string
}

/**
 * Soft-delete a list and return the summary the `/lists` sidebar needs for its
 * inline undo notice. Tombstoned rows stay in the table for the undo window
 * and are hidden from every read and write path via `deleted_at IS NULL`.
 */
export async function softDeleteList(
  db: Database,
  id: number,
  userId?: number,
): Promise<SoftDeletedList | null> {
  return await db.transaction(async (tx) => {
    let where = activeListWhere(userId != null ? { id, user_id: userId } : { id })
    let existing = await tx.findOne(lists, { where })
    if (!existing) return null

    let removed = await tx.updateMany(lists, { deleted_at: Date.now() }, { where })
    if (removed.affectedRows === 0) return null
    return {
      id: Number(existing.id),
      title: String(existing.title ?? ''),
      description: String(existing.description ?? ''),
    }
  })
}

/**
 * Delete a list through the JSON API. Soft-deletes the row so the same tombstone
 * rules apply everywhere; every `/lists` and API read filters tombstones.
 */
export async function deleteList(db: Database, id: number, userId?: number): Promise<boolean> {
  return (await softDeleteList(db, id, userId)) !== null
}

export type RestoreListResult = 'restored' | 'already_active' | 'not_found'

/**
 * Restore a soft-deleted list (owner-scoped for non-admins). Restoring an
 * already-active list is an idempotent success so a retried restore after a
 * lost response does not fail.
 */
export async function restoreList(
  db: Database,
  id: number,
  userId?: number,
): Promise<RestoreListResult> {
  return await db.transaction(async (tx) => {
    let where = userId != null ? { id, user_id: userId } : { id }
    let existing = await tx.findOne(lists, { where })
    if (!existing) return 'not_found'
    if (existing.deleted_at == null) return 'already_active'

    let restored = await tx.updateMany(
      lists,
      { deleted_at: null },
      { where: and(where, notNull('deleted_at')) },
    )
    return restored.affectedRows > 0 ? 'restored' : 'already_active'
  })
}

/**
 * Duplicate a list: copy its title (with a " (Kopie)" suffix), description and
 * items into a freshly created list owned by the same user. Every copied item
 * gets a new id so the copy is an independent record. Returns null when the
 * source list does not exist (or is owned by another user).
 */
export async function copyList(db: Database, id: number, userId?: number): Promise<ListRow | null> {
  return await db.transaction(async (tx) => {
    let where = activeListWhere(userId != null ? { id, user_id: userId } : { id })
    let existing = await tx.findOne(lists, { where })
    if (!existing) return null
    let parsed = parseRow(existing)

    let baseTitle = parsed.title.trim() || parsed.description.trim() || 'Liste'
    let now = Date.now()
    let next = await tx.create(
      lists,
      {
        list: parsed.list.map(cloneItemWithFreshId),
        title: `${baseTitle} (Kopie)`,
        description: parsed.description,
        created_at: now,
        updated_at: now,
        ...(userId != null ? { user_id: userId } : {}),
      },
      { returnRow: true },
    )
    return parseRow(next)
  })
}

type MergeResult =
  | { ok: true; target: ListRow }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'conflict'; current: ListRow }
  | { ok: false; reason: 'same_list' }
  | { ok: false; reason: 'empty_source' }

type MergeFailure = 'not_found' | 'conflict' | 'same_list' | 'empty_source'

function throwMergeError(reason: MergeFailure, current?: ListRow): never {
  let error = new Error(reason) as Error & {
    mergeReason: MergeFailure
    mergeCurrent?: ListRow | undefined
  }
  error.mergeReason = reason
  error.mergeCurrent = current
  throw error
}

/**
 * Copy every item of the source list into the target list, appended after the
 * target's existing items. Unlike `moveItemBetweenLists`, the source is left
 * untouched and each copied item gets a fresh id (the source keeps its own
 * items, so reusing ids would create duplicates). `If-Match` semantics mirror
 * `move`: the source's last-known `updated_at` must still match.
 */
export async function mergeListIntoList(
  db: Database,
  sourceId: number,
  targetId: number,
  userId?: number,
  options?: { expectedUpdatedAt?: number },
): Promise<MergeResult> {
  if (sourceId === targetId) return { ok: false, reason: 'same_list' }

  try {
    return await db.transaction(async (tx) => {
      // Lock both rows up front (in id order to avoid deadlocks) so a concurrent
      // delete or merge cannot corrupt data. FOR UPDATE requires a transaction.
      for (let lockId of [sourceId, targetId].toSorted((a, b) => a - b)) {
        let args: unknown[] = [lockId]
        let ownerClause = ''
        if (userId != null) {
          args.push(userId)
          ownerClause = ' AND user_id = $2'
        }
        let locked = await tx.exec(
          `SELECT id FROM lists WHERE id = $1${ownerClause} AND deleted_at IS NULL FOR UPDATE`,
          args,
        )
        if ((locked.rows ?? []).length === 0) {
          throwMergeError('not_found')
        }
      }

      let sourceWhere = activeListWhere(
        userId != null ? { id: sourceId, user_id: userId } : { id: sourceId },
      )
      let targetWhere = activeListWhere(
        userId != null ? { id: targetId, user_id: userId } : { id: targetId },
      )

      let sourceRow = await tx.findOne(lists, { where: sourceWhere })
      let targetRow = await tx.findOne(lists, { where: targetWhere })
      if (!sourceRow || !targetRow) throwMergeError('not_found')

      let parsedSource = parseRow(sourceRow)
      let parsedTarget = parseRow(targetRow)

      let expectedUpdatedAt = options?.expectedUpdatedAt
      if (expectedUpdatedAt != null && parsedSource.updated_at !== expectedUpdatedAt) {
        throwMergeError('conflict', parsedSource)
      }

      if (parsedSource.list.length === 0) throwMergeError('empty_source')

      let now = Date.now()
      let copied = parsedSource.list.map(cloneItemWithFreshId)
      let nextTarget = [...parsedTarget.list, ...copied]

      let targetWrite = await tx.updateMany(
        lists,
        { list: nextTarget, updated_at: now },
        { where: targetWhere },
      )
      if ((targetWrite.affectedRows ?? 0) === 0) throwMergeError('not_found')

      let updatedTarget = (await tx.findOne(lists, {
        where: targetWhere,
      })) as Record<string, unknown> | null
      if (!updatedTarget) throwMergeError('not_found')
      return { ok: true, target: parseRow(updatedTarget) }
    })
  } catch (error) {
    if (error instanceof Error && 'mergeReason' in error) {
      let typed = error as Error & {
        mergeReason: MergeFailure
        mergeCurrent?: ListRow
      }
      switch (typed.mergeReason) {
        case 'not_found':
          return { ok: false, reason: 'not_found' }
        case 'conflict':
          return typed.mergeCurrent
            ? { ok: false, reason: 'conflict', current: typed.mergeCurrent }
            : { ok: false, reason: 'not_found' }
        case 'same_list':
          return { ok: false, reason: 'same_list' }
        case 'empty_source':
          return { ok: false, reason: 'empty_source' }
      }
    }
    throw error
  }
}

type CopyItemsResult =
  | { ok: true; target: ListRow; copied: number }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'conflict'; current: ListRow }
  | { ok: false; reason: 'same_list' }
  | { ok: false; reason: 'item_not_found' }

type CopyItemsFailure = 'not_found' | 'conflict' | 'same_list' | 'item_not_found'

function throwCopyItemsError(reason: CopyItemsFailure, current?: ListRow): never {
  let error = new Error(reason) as Error & {
    copyItemsReason: CopyItemsFailure
    copyItemsCurrent?: ListRow | undefined
  }
  error.copyItemsReason = reason
  error.copyItemsCurrent = current
  throw error
}

/**
 * Copy only the identified items from the source list into the target list,
 * appended after the target's existing items. The source is left untouched and
 * every copy receives a fresh id (the originals stay in the source, so reusing
 * ids would create duplicates across lists). `If-Match` semantics mirror
 * `merge`: the source's last-known `updated_at` must still match, so a
 * concurrent edit cannot silently copy a stale item set.
 */
export async function copyItemsToList(
  db: Database,
  sourceId: number,
  targetId: number,
  itemIds: string[],
  userId?: number,
  options?: { expectedUpdatedAt?: number },
): Promise<CopyItemsResult> {
  if (sourceId === targetId) return { ok: false, reason: 'same_list' }

  let wanted = new Set(itemIds)

  try {
    return await db.transaction(async (tx) => {
      // Lock both rows up front (in id order to avoid deadlocks) so a concurrent
      // delete or write cannot corrupt data. FOR UPDATE requires a transaction.
      for (let lockId of [sourceId, targetId].toSorted((a, b) => a - b)) {
        let args: unknown[] = [lockId]
        let ownerClause = ''
        if (userId != null) {
          args.push(userId)
          ownerClause = ' AND user_id = $2'
        }
        let locked = await tx.exec(
          `SELECT id FROM lists WHERE id = $1${ownerClause} AND deleted_at IS NULL FOR UPDATE`,
          args,
        )
        if ((locked.rows ?? []).length === 0) {
          throwCopyItemsError('not_found')
        }
      }

      let sourceWhere = activeListWhere(
        userId != null ? { id: sourceId, user_id: userId } : { id: sourceId },
      )
      let targetWhere = activeListWhere(
        userId != null ? { id: targetId, user_id: userId } : { id: targetId },
      )

      let sourceRow = await tx.findOne(lists, { where: sourceWhere })
      let targetRow = await tx.findOne(lists, { where: targetWhere })
      if (!sourceRow || !targetRow) throwCopyItemsError('not_found')

      let parsedSource = parseRow(sourceRow)
      let parsedTarget = parseRow(targetRow)

      let expectedUpdatedAt = options?.expectedUpdatedAt
      if (expectedUpdatedAt != null && parsedSource.updated_at !== expectedUpdatedAt) {
        throwCopyItemsError('conflict', parsedSource)
      }

      // Every requested id must exist: a partial match would silently copy a
      // subset, so treat any unknown id as a rejected selection.
      let selected = parsedSource.list.filter((item) => wanted.has(item.id))
      if (wanted.size === 0 || selected.length !== wanted.size) {
        throwCopyItemsError('item_not_found')
      }

      let now = Date.now()
      let copied = selected.map(cloneItemWithFreshId)
      let nextTarget = [...parsedTarget.list, ...copied]

      let targetWrite = await tx.updateMany(
        lists,
        { list: nextTarget, updated_at: now },
        { where: targetWhere },
      )
      if ((targetWrite.affectedRows ?? 0) === 0) throwCopyItemsError('not_found')

      let updatedTarget = (await tx.findOne(lists, {
        where: targetWhere,
      })) as Record<string, unknown> | null
      if (!updatedTarget) throwCopyItemsError('not_found')
      return { ok: true, target: parseRow(updatedTarget), copied: copied.length }
    })
  } catch (error) {
    if (error instanceof Error && 'copyItemsReason' in error) {
      let typed = error as Error & {
        copyItemsReason: CopyItemsFailure
        copyItemsCurrent?: ListRow
      }
      switch (typed.copyItemsReason) {
        case 'not_found':
          return { ok: false, reason: 'not_found' }
        case 'conflict':
          return typed.copyItemsCurrent
            ? { ok: false, reason: 'conflict', current: typed.copyItemsCurrent }
            : { ok: false, reason: 'not_found' }
        case 'same_list':
          return { ok: false, reason: 'same_list' }
        case 'item_not_found':
          return { ok: false, reason: 'item_not_found' }
      }
    }
    throw error
  }
}

type InsertListResult =
  | { ok: true; target: ListRow }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'conflict'; current: ListRow }
  | { ok: false; reason: 'same_list' }
  | { ok: false; reason: 'empty_source' }

type InsertListFailure = 'not_found' | 'conflict' | 'same_list' | 'empty_source'

function throwInsertListError(reason: InsertListFailure, current?: ListRow): never {
  let error = new Error(reason) as Error & {
    insertListReason: InsertListFailure
    insertListCurrent?: ListRow | undefined
  }
  error.insertListReason = reason
  error.insertListCurrent = current
  throw error
}

/**
 * Copy a source list's JSONB item array into the target list as one nested
 * list item snapshot (appended at the end). The source row is left untouched;
 * every copied item, including nested items, gets a fresh id. `If-Match`
 * mirrors `copyItemsToList`: the target's last-known `updated_at` must still
 * match so a concurrent edit cannot be overwritten.
 */
export async function insertListIntoList(
  db: Database,
  targetId: number,
  sourceId: number,
  userId?: number,
  options?: { expectedUpdatedAt?: number },
): Promise<InsertListResult> {
  if (targetId === sourceId) return { ok: false, reason: 'same_list' }

  try {
    return await db.transaction(async (tx) => {
      // Lock both rows up front (in id order to avoid deadlocks) so a concurrent
      // delete or write cannot corrupt either side. FOR UPDATE requires a transaction.
      for (let lockId of [targetId, sourceId].toSorted((a, b) => a - b)) {
        let args: unknown[] = [lockId]
        let ownerClause = ''
        if (userId != null) {
          args.push(userId)
          ownerClause = ' AND user_id = $2'
        }
        let locked = await tx.exec(
          `SELECT id FROM lists WHERE id = $1${ownerClause} AND deleted_at IS NULL FOR UPDATE`,
          args,
        )
        if ((locked.rows ?? []).length === 0) {
          throwInsertListError('not_found')
        }
      }

      let targetWhere = activeListWhere(
        userId != null ? { id: targetId, user_id: userId } : { id: targetId },
      )
      let sourceWhere = activeListWhere(
        userId != null ? { id: sourceId, user_id: userId } : { id: sourceId },
      )

      let targetRow = await tx.findOne(lists, { where: targetWhere })
      let sourceRow = await tx.findOne(lists, { where: sourceWhere })
      if (!targetRow || !sourceRow) throwInsertListError('not_found')

      let parsedTarget = parseRow(targetRow)
      let parsedSource = parseRow(sourceRow)

      let expectedUpdatedAt = options?.expectedUpdatedAt
      if (expectedUpdatedAt != null && parsedTarget.updated_at !== expectedUpdatedAt) {
        throwInsertListError('conflict', parsedTarget)
      }

      if (parsedSource.list.length === 0) throwInsertListError('empty_source')

      let now = Date.now()
      let label = (
        parsedSource.title.trim() ||
        parsedSource.description.trim() ||
        `Unbenannte Liste (#${sourceId})`
      ).slice(0, LIST_ITEM_LABEL_MAX_CHARS)
      let snapshot: ListItem = {
        id: crypto.randomUUID(),
        label,
        kind: 'list',
        items: parsedSource.list.map(cloneItemWithFreshId),
        updatedAt: now,
      }
      let nextTarget = [...parsedTarget.list, snapshot]

      let targetWrite = await tx.updateMany(
        lists,
        { list: nextTarget, updated_at: now },
        { where: targetWhere },
      )
      if ((targetWrite.affectedRows ?? 0) === 0) throwInsertListError('not_found')

      let updatedTarget = (await tx.findOne(lists, {
        where: targetWhere,
      })) as Record<string, unknown> | null
      if (!updatedTarget) throwInsertListError('not_found')
      return { ok: true, target: parseRow(updatedTarget) }
    })
  } catch (error) {
    if (error instanceof Error && 'insertListReason' in error) {
      let typed = error as Error & {
        insertListReason: InsertListFailure
        insertListCurrent?: ListRow
      }
      switch (typed.insertListReason) {
        case 'not_found':
          return { ok: false, reason: 'not_found' }
        case 'conflict':
          return typed.insertListCurrent
            ? { ok: false, reason: 'conflict', current: typed.insertListCurrent }
            : { ok: false, reason: 'not_found' }
        case 'same_list':
          return { ok: false, reason: 'same_list' }
        case 'empty_source':
          return { ok: false, reason: 'empty_source' }
      }
    }
    throw error
  }
}

type MoveResult =
  | { ok: true; source: ListRow; target: ListRow }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'conflict'; current: ListRow }
  | { ok: false; reason: 'same_list' }
  | { ok: false; reason: 'item_not_found' }

type MoveFailure = 'not_found' | 'conflict' | 'item_not_found' | 'same_list'

function throwMoveError(reason: MoveFailure, current?: ListRow): never {
  let error = new Error(reason) as Error & {
    moveReason: MoveFailure
    moveCurrent?: ListRow | undefined
  }
  error.moveReason = reason
  error.moveCurrent = current
  throw error
}

type MoveItemsResult =
  | { ok: true; source: ListRow; target: ListRow; moved: number }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'conflict'; current: ListRow }
  | { ok: false; reason: 'same_list' }
  | { ok: false; reason: 'item_not_found' }

/**
 * Move several identified items from the source list into the target list in
 * one transaction. Bulk moves must be atomic: the per-item move endpoint bumps
 * the source's `updated_at` on every call, so a sequential client loop either
 * needs a fresh If-Match after each response (slow, and leaves a partial move
 * behind on failure) or races its own precondition. Every requested id must
 * exist, mirroring `copyItemsToList`; a partial match is rejected instead of
 * silently moving a subset. Source order is preserved and the source is left
 * empty when every item moves, which is a valid state.
 */
export async function moveItemsBetweenLists(
  db: Database,
  sourceId: number,
  targetId: number,
  itemIds: string[],
  userId?: number,
  options?: { expectedUpdatedAt?: number },
): Promise<MoveItemsResult> {
  if (sourceId === targetId) return { ok: false, reason: 'same_list' }

  let wanted = new Set(itemIds)
  if (wanted.size === 0) return { ok: false, reason: 'item_not_found' }

  try {
    return await db.transaction(async (tx) => {
      for (let lockId of [sourceId, targetId].toSorted((a, b) => a - b)) {
        let args: unknown[] = [lockId]
        let ownerClause = ''
        if (userId != null) {
          args.push(userId)
          ownerClause = ' AND user_id = $2'
        }
        let locked = await tx.exec(
          `SELECT id FROM lists WHERE id = $1${ownerClause} AND deleted_at IS NULL FOR UPDATE`,
          args,
        )
        if ((locked.rows ?? []).length === 0) {
          throwMoveError('not_found')
        }
      }

      let sourceWhere = activeListWhere(
        userId != null ? { id: sourceId, user_id: userId } : { id: sourceId },
      )
      let targetWhere = activeListWhere(
        userId != null ? { id: targetId, user_id: userId } : { id: targetId },
      )

      let sourceRow = await tx.findOne(lists, { where: sourceWhere })
      let targetRow = await tx.findOne(lists, { where: targetWhere })
      if (!sourceRow || !targetRow) throwMoveError('not_found')

      let parsedSource = parseRow(sourceRow)
      let parsedTarget = parseRow(targetRow)

      let expectedUpdatedAt = options?.expectedUpdatedAt
      let updateSourceWhere = sourceWhere
      if (expectedUpdatedAt != null) {
        if (parsedSource.updated_at !== expectedUpdatedAt) {
          throwMoveError('conflict', parsedSource)
        }
        updateSourceWhere = and(updateSourceWhere, { updated_at: expectedUpdatedAt })
      }

      let selected = parsedSource.list.filter((entry) => wanted.has(entry.id))
      if (selected.length !== wanted.size) throwMoveError('item_not_found')

      let now = Date.now()
      let nextSource = parsedSource.list.filter((entry) => !wanted.has(entry.id))
      let nextTarget = [...parsedTarget.list, ...selected]

      let sourceWrite = await tx.updateMany(
        lists,
        { list: nextSource, updated_at: now },
        { where: updateSourceWhere },
      )
      if (expectedUpdatedAt != null && (sourceWrite.affectedRows ?? 0) === 0) {
        let current = (await tx.findOne(lists, {
          where: sourceWhere,
        })) as Record<string, unknown> | null
        if (!current) throwMoveError('not_found')
        throwMoveError('conflict', parseRow(current))
      }

      let targetWrite = await tx.updateMany(
        lists,
        { list: nextTarget, updated_at: now },
        { where: targetWhere },
      )
      if ((targetWrite.affectedRows ?? 0) === 0) throwMoveError('not_found')

      let updatedSource = (await tx.findOne(lists, {
        where: sourceWhere,
      })) as Record<string, unknown> | null
      let updatedTarget = (await tx.findOne(lists, {
        where: targetWhere,
      })) as Record<string, unknown> | null
      if (!updatedSource || !updatedTarget) throwMoveError('not_found')
      return {
        ok: true,
        source: parseRow(updatedSource),
        target: parseRow(updatedTarget),
        moved: selected.length,
      }
    })
  } catch (error) {
    if (error instanceof Error && 'moveReason' in error) {
      let typed = error as Error & {
        moveReason: MoveFailure
        moveCurrent?: ListRow
      }
      switch (typed.moveReason) {
        case 'not_found':
          return { ok: false, reason: 'not_found' }
        case 'conflict':
          return typed.moveCurrent
            ? { ok: false, reason: 'conflict', current: typed.moveCurrent }
            : { ok: false, reason: 'not_found' }
        case 'item_not_found':
          return { ok: false, reason: 'item_not_found' }
        case 'same_list':
          return { ok: false, reason: 'same_list' }
      }
    }
    throw error
  }
}

export async function moveItemBetweenLists(
  db: Database,
  sourceId: number,
  targetId: number,
  itemId: string,
  userId?: number,
  options?: { expectedUpdatedAt?: number },
): Promise<MoveResult> {
  if (sourceId === targetId) return { ok: false, reason: 'same_list' }

  try {
    return await db.transaction(async (tx) => {
      // Lock both rows up front (in id order to avoid deadlocks) so a concurrent
      // delete of the target between the existence check and the write, or a
      // concurrent move into the same target, cannot corrupt data. FOR UPDATE
      // requires being inside a transaction, which db.transaction provides.
      for (let lockId of [sourceId, targetId].toSorted((a, b) => a - b)) {
        let args: unknown[] = [lockId]
        let ownerClause = ''
        if (userId != null) {
          args.push(userId)
          ownerClause = ' AND user_id = $2'
        }
        let locked = await tx.exec(
          `SELECT id FROM lists WHERE id = $1${ownerClause} AND deleted_at IS NULL FOR UPDATE`,
          args,
        )
        if ((locked.rows ?? []).length === 0) {
          throwMoveError('not_found')
        }
      }

      let sourceWhere = activeListWhere(
        userId != null ? { id: sourceId, user_id: userId } : { id: sourceId },
      )
      let targetWhere = activeListWhere(
        userId != null ? { id: targetId, user_id: userId } : { id: targetId },
      )

      let sourceRow = await tx.findOne(lists, { where: sourceWhere })
      let targetRow = await tx.findOne(lists, { where: targetWhere })
      if (!sourceRow || !targetRow) throwMoveError('not_found')

      let parsedSource = parseRow(sourceRow)
      let parsedTarget = parseRow(targetRow)

      let expectedUpdatedAt = options?.expectedUpdatedAt
      let updateSourceWhere = sourceWhere
      if (expectedUpdatedAt != null) {
        if (parsedSource.updated_at !== expectedUpdatedAt) {
          throwMoveError('conflict', parsedSource)
        }
        updateSourceWhere = and(updateSourceWhere, { updated_at: expectedUpdatedAt })
      }

      let matchIndex = parsedSource.list.findIndex((entry) => entry.id === itemId)
      if (matchIndex === -1) throwMoveError('item_not_found')
      let item = parsedSource.list[matchIndex]

      // Moving the last item is allowed: the source list is left empty, which is
      // a valid state (the editor and PATCH /lists/:id both allow clearing every
      // item). It used to be rejected when empty lists were forbidden.
      let now = Date.now()
      let nextSource = [...parsedSource.list]
      nextSource.splice(matchIndex, 1)
      let nextTarget = [...parsedTarget.list, item]

      let sourceWrite = await tx.updateMany(
        lists,
        { list: nextSource, updated_at: now },
        { where: updateSourceWhere },
      )
      if (expectedUpdatedAt != null && (sourceWrite.affectedRows ?? 0) === 0) {
        let current = (await tx.findOne(lists, {
          where: sourceWhere,
        })) as Record<string, unknown> | null
        if (!current) throwMoveError('not_found')
        throwMoveError('conflict', parseRow(current))
      }

      let targetWrite = await tx.updateMany(
        lists,
        { list: nextTarget, updated_at: now },
        { where: targetWhere },
      )
      if ((targetWrite.affectedRows ?? 0) === 0) throwMoveError('not_found')

      let updatedSource = (await tx.findOne(lists, {
        where: sourceWhere,
      })) as Record<string, unknown> | null
      let updatedTarget = (await tx.findOne(lists, {
        where: targetWhere,
      })) as Record<string, unknown> | null
      if (!updatedSource || !updatedTarget) throwMoveError('not_found')
      return {
        ok: true,
        source: parseRow(updatedSource),
        target: parseRow(updatedTarget),
      }
    })
  } catch (error) {
    if (error instanceof Error && 'moveReason' in error) {
      let typed = error as Error & {
        moveReason: MoveFailure
        moveCurrent?: ListRow
      }
      switch (typed.moveReason) {
        case 'not_found':
          return { ok: false, reason: 'not_found' }
        case 'conflict':
          return typed.moveCurrent
            ? { ok: false, reason: 'conflict', current: typed.moveCurrent }
            : { ok: false, reason: 'not_found' }
        case 'item_not_found':
          return { ok: false, reason: 'item_not_found' }
        case 'same_list':
          return { ok: false, reason: 'same_list' }
      }
    }
    throw error
  }
}
