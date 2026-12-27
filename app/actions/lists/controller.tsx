import { createController } from 'remix/router'
import { redirect } from 'remix/response/redirect'
import * as s from 'remix/data-schema'
import { maxLength, minLength } from 'remix/data-schema/checks'

import { requireAuth } from '../../middleware/auth.ts'

import { routes } from '../../routes.ts'
import { getCurrentUser } from '../../utils/context.ts'
import { trimmedText } from '../../utils/schema-utils.ts'
import { parseLimitParam, parseOffsetParam } from '../../utils/query-params.ts'
import { listItemSchema } from './list-input.ts'
import {
  getListById,
  getListSummaries,
  getListSummariesByIds,
  createList,
  patchList,
  restoreList,
  softDeleteList,
  moveItemBetweenLists,
  moveItemsBetweenLists,
  copyList,
  mergeListIntoList,
  copyItemsToList,
  insertListIntoList,
  type ListRow,
  type ListSummary,
  type ListItemInput,
  type SidebarSort,
} from '../../data/lists.ts'
import {
  renderListsPage,
  type ListsNavItem,
  type ListSidebarEntry,
  type ListInitialState,
  type PaginationState,
} from '../../ui/lists-layout.tsx'
import { ListsIndexPage } from '../../ui/lists-index-page.tsx'
import { getPageSize } from '../../utils/get-page-size.ts'
import { parseId } from '../../utils/ids.ts'
import { buildListPdf } from '../../utils/list-pdf.ts'
import { pdfAttachmentResponse } from '../../utils/pdf-utils.ts'
import { logEvent } from '../../utils/log-event.ts'
import { flashError, flashSuccess } from '../../utils/flash.ts'
import {
  LISTS_SIDEBAR_UNDO_KEY,
  parsePendingSidebarListUndo,
  type PendingSidebarListUndo,
} from '../../utils/lists-undo.ts'
import { listPdfViewLabel, parseListPdfView, selectListPdfItems } from './list-pdf-view.ts'

const FRAME_DOWNLOAD_PARAM = 'frameDownload'

/**
 * Read the optimistic-concurrency precondition from the header or the legacy
 * `_if_match` body field. Values are untrusted strings; parse strictly as a
 * non-negative safe integer so fractional/out-of-range values fail as 400
 * instead of becoming a js `NaN`-style conflict predicate.
 */
function readIfMatch(headers: Headers, body: unknown): string | null {
  let ifMatch = headers.get('If-Match')
  if (ifMatch == null && typeof body === 'object' && body !== null && '_if_match' in body) {
    let bf = (body as Record<string, unknown>)._if_match
    ifMatch = bf != null ? String(bf) : null
  }
  return ifMatch
}

function parseIfMatchValue(raw: string | null): number | undefined {
  if (raw == null) return undefined
  let trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return undefined
  let parsed = Number(trimmed)
  return Number.isSafeInteger(parsed) ? parsed : undefined
}

function toSidebarEntry(row: ListSummary): ListSidebarEntry {
  return {
    id: `list:${row.id}` as ListsNavItem,
    label: row.title || row.description,
    count: row.count,
    doneCount: row.doneCount,
    updatedAt: row.updated_at,
  }
}

function toInitialState(row: ListRow): ListInitialState {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    items: row.list,
    updated_at: row.updated_at,
  }
}

/**
 * Sidebar return target for write actions. Carries the current page offset
 * and the active filter so a write does not silently reset the user's view
 * (the admin grid already preserves its filter across pagination).
 */
function listsIndexReturnHref(url: URL): string {
  let params = new URLSearchParams()
  let offset = url.searchParams.get('offset')
  if (offset) params.set('offset', offset)
  let filter = url.searchParams.get('filter')
  if (filter) params.set('filter', filter)
  let sort = url.searchParams.get('sort')
  if (sort) params.set('sort', sort)
  let size = url.searchParams.get('size')
  if (size) params.set('size', size)
  let query = params.toString()
  return routes.lists.index.href() + (query ? '?' + query : '')
}

const listsCreateSchema = s.object({
  title: s.optional(trimmedText().pipe(maxLength(200))),
  description: s.optional(trimmedText().pipe(maxLength(500))),
  items: s.optional(s.array(listItemSchema)),
})

const listsPatchSchema = s.object({
  title: s.optional(trimmedText().pipe(maxLength(200))),
  description: s.optional(trimmedText().pipe(minLength(1), maxLength(500))),
  items: s.optional(s.array(listItemSchema)),
})

const listsMoveSchema = s.object({
  targetId: s.number(),
  itemId: s.string(),
})

const listsMergeSchema = s.object({
  targetId: s.number(),
})

const listsCopyItemsSchema = s.object({
  targetId: s.number(),
  itemIds: s.array(s.string()),
})

const listsInsertListSchema = s.object({
  sourceId: s.number(),
})

export default createController(routes.lists, {
  middleware: [requireAuth()],

  actions: {
    /**
     * Lean, session-authenticated list search for the editor's target picker.
     * The picker cannot use `/api/lists`: that route is bearer-token-only and
     * deliberately skips CSRF, so allowing the session cookie there would turn
     * every write action into a cookie-authenticated CSRF surface. This action
     * lives on the authenticated page route instead and reuses the same
     * paginated query (title/description/item-label filter) as the sidebar.
     */
    async targets(context) {
      let user = getCurrentUser()
      let listUserId = user.role === 'admin' ? undefined : user.id
      let offset = parseOffsetParam(context.url.searchParams.get('offset'))
      let limit = parseLimitParam(context.url.searchParams.get('limit'), 100, 100)
      let filter = context.url.searchParams.get('filter')?.trim() || undefined

      let result = await getListSummaries(context.db, { offset, limit, filter }, listUserId)

      return context.json({
        data: result.data.map((row) => ({
          id: row.id,
          title: row.title,
          description: row.description,
          count: row.count,
          doneCount: row.doneCount,
          updated_at: row.updated_at,
        })),
        hasMore: result.hasMore,
        offset: result.offset,
      })
    },

    async index(context) {
      let user = getCurrentUser()
      let listUserId = user.role === 'admin' ? undefined : user.id

      let offset = parseOffsetParam(context.url.searchParams.get('offset'))
      let filter = context.url.searchParams.get('filter') || undefined
      let sortRaw = context.url.searchParams.get('sort')
      let sort: SidebarSort = sortRaw === 'name' || sortRaw === 'count' ? sortRaw : 'recent'
      let sizeRaw = context.url.searchParams.get('size')
      // Accept the preset sizes and any whole 5–100 (the Settings page-size
      // control can store a custom global size). "all" is capped at the query limit.
      let requestedSize: number | 'all' | null = null
      if (sizeRaw === 'all') requestedSize = 'all'
      else if (sizeRaw && /^[0-9]+$/.test(sizeRaw)) {
        let parsed = Number(sizeRaw)
        if (Number.isInteger(parsed) && parsed >= 5 && parsed <= 100) requestedSize = parsed
      }
      let idsRaw = context.url.searchParams.get('ids')
      let sidebarEntries: ListSidebarEntry[]
      let listResult: PaginationState | undefined

      if (idsRaw?.trim()) {
        // Cap the selection: `ids` is a comma-separated query param, so an
        // oversized value would otherwise build an unbounded `= ANY($1)` probe.
        let ids = [
          ...new Set(
            idsRaw
              .split(',')
              .map((part) => parseId(part))
              .filter((id): id is number => id !== undefined && id >= 1),
          ),
        ].slice(0, 100)
        let entries = await getListSummariesByIds(context.db, ids, listUserId)
        sidebarEntries = entries.map(toSidebarEntry)
      } else {
        let pageSize =
          requestedSize === 'all'
            ? 100
            : typeof requestedSize === 'number'
              ? requestedSize
              : getPageSize(context.session, 15)

        let result = await getListSummaries(
          context.db,
          { limit: pageSize, offset, filter, sort },
          listUserId,
        )

        sidebarEntries = result.data.map(toSidebarEntry)
        listResult = {
          offset: result.offset,
          hasMore: result.hasMore,
          limit: pageSize,
          total: result.total,
        }
      }

      let loadParam = context.url.searchParams.get('load')
      // The "Neue Liste" sidebar link passes ?new=1 to opt out of the
      // default-open rule below.
      let forceNew = context.url.searchParams.has('new')
      let activeItem: ListsNavItem = 'new'
      let initialState: ListInitialState = null

      // Returning users expect /lists to resume their most recently touched
      // list rather than an empty create form. Only default-open on a bare
      // first page (no explicit selection, filter or pagination) so search and
      // paging keep the current view.
      if (
        loadParam == null &&
        !forceNew &&
        !idsRaw?.trim() &&
        !filter &&
        offset === 0 &&
        sidebarEntries.length > 0
      ) {
        let first = sidebarEntries[0]!
        if (typeof first.id === 'string' && first.id.startsWith('list:')) {
          loadParam = first.id.slice(5)
        }
      }

      if (loadParam) {
        let listId = parseId(loadParam)
        if (listId !== undefined && listId > 0) {
          let row = await getListById(context.db, listId, listUserId)
          if (row) {
            activeItem = `list:${listId}` as ListsNavItem
            initialState = toInitialState(row)
          }
        }
      }

      let pendingUndo = parsePendingSidebarListUndo(
        context.flashUntilRead.get(LISTS_SIDEBAR_UNDO_KEY),
      )

      return renderListsPage(
        context.render,
        activeItem,
        sidebarEntries,
        <ListsIndexPage initialState={initialState} />,
        listResult,
        pendingUndo,
      )
    },

    async pdf(context) {
      let listId = parseId(context.params.id)
      if (listId === undefined || listId < 1) {
        return new Response('Ungültige Listen-ID.', { status: 400 })
      }

      let user = getCurrentUser()
      let listUserId = user.role === 'admin' ? undefined : user.id

      try {
        let row = await getListById(context.db, listId, listUserId)
        if (!row) {
          return new Response('Liste nicht gefunden.', { status: 404 })
        }

        // Native downloads use data-rmx-document. If a framed direct hit still
        // arrives, redirect only once; the marked request renders the list as
        // HTML so the frame never tries to mount a binary PDF response.
        if (context.request.headers.get('X-Remix-Frame') === 'true') {
          let url = new URL(context.url)
          if (url.searchParams.get(FRAME_DOWNLOAD_PARAM) === '1') {
            // frameRedirects() follows this marker URL in-frame, so this
            // fragment is mounted (and briefly visible) before the client
            // reconciles frame.src. Render the normal page, with the real
            // sidebar, instead of a one-row placeholder.
            let pageSize = getPageSize(context.session, 15)
            let summaries = await getListSummaries(
              context.db,
              { limit: pageSize, offset: 0, sort: 'recent' },
              listUserId,
            )
            return renderListsPage(
              context.render,
              `list:${row.id}`,
              summaries.data.map(toSidebarEntry),
              <ListsIndexPage initialState={toInitialState(row)} />,
              {
                offset: summaries.offset,
                hasMore: summaries.hasMore,
                limit: pageSize,
                total: summaries.total,
              },
            )
          }
          url.searchParams.set(FRAME_DOWNLOAD_PARAM, '1')
          return redirect(url.href)
        }

        // The editor links here with its current view; without params this is
        // the whole saved list (manual order), so the sidebar export is unchanged.
        let view = parseListPdfView(context.url.searchParams)
        let items = selectListPdfItems(row.list, view)
        let buffer = await buildListPdf(
          { ...row, list: items },
          { viewLabel: listPdfViewLabel(view), totalCount: row.list.length },
        )
        let filename = `liste-${row.id}-${new Date().toISOString().slice(0, 10)}.pdf`
        let response = pdfAttachmentResponse(buffer, filename)
        response.headers.set('Cache-Control', 'private, no-store, no-transform')
        return response
      } catch (error) {
        if (context.request.signal.aborted) throw error
        logEvent(context.logger, 'error', 'pdf.list_generation_failed', {
          error: String(error),
          list_id: context.params.id,
        })
        return new Response('Fehler beim Erstellen des PDFs.', { status: 500 })
      }
    },

    async create(context) {
      let user = getCurrentUser()

      let body = context.jsonBody
      if (!body) {
        return context.json({ error: 'Invalid JSON body' }, { status: 400 })
      }

      let parseResult = s.parseSafe(listsCreateSchema, body)
      if (!parseResult.success) {
        let message =
          parseResult.issues.length > 0
            ? parseResult.issues[0]!.message
            : 'A title or description is required'
        return context.json({ error: message }, { status: 400 })
      }

      let { title, description, items } = parseResult.value
      let descriptionValue = description ?? ''

      // A list needs a name to be worth saving: either a title or a description.
      // Items are optional — a list may be created empty and filled in later.
      if (!title?.trim() && !descriptionValue.trim()) {
        return context.json({ error: 'A title or description is required' }, { status: 400 })
      }

      let row = await createList(
        context.db,
        { title, description: descriptionValue, items: items ?? [] },
        user.id,
      )
      return context.json({
        id: row.id,
        title: row.title,
        description: row.description,
        items: row.list,
        updated_at: row.updated_at,
      })
    },

    async update(context) {
      let user = getCurrentUser()
      let listUserId = user.role === 'admin' ? undefined : user.id

      let listId = parseId(context.params.id)
      if (listId === undefined || listId < 1) {
        return context.json({ error: 'Invalid list ID' }, { status: 400 })
      }

      let body = context.jsonBody
      if (!body) {
        return context.json({ error: 'Invalid JSON body' }, { status: 400 })
      }

      let parseResult = s.parseSafe(listsPatchSchema, body)
      if (!parseResult.success) {
        let message =
          parseResult.issues.length > 0 ? parseResult.issues[0]!.message : 'Invalid fields'
        return context.json({ error: message }, { status: 400 })
      }

      let { title, description, items } = parseResult.value

      if (title === undefined && description === undefined && items === undefined) {
        return context.json(
          { error: 'At least title, description or items is required' },
          { status: 400 },
        )
      }

      let partial: {
        title?: string
        description?: string
        items?: ListItemInput[]
      } = {}
      if (title !== undefined) partial.title = title
      if (description !== undefined) partial.description = description
      if (items !== undefined) partial.items = items

      let ifMatch = readIfMatch(context.request.headers, body)
      let expectedUpdatedAt = parseIfMatchValue(ifMatch)
      if (ifMatch && expectedUpdatedAt === undefined) {
        return context.json({ error: 'Invalid If-Match precondition' }, { status: 400 })
      }

      let result = await patchList(context.db, listId, partial, listUserId, { expectedUpdatedAt })
      if (!result.ok && result.reason === 'not_found') {
        return context.json({ error: 'List not found' }, { status: 404 })
      }
      if (!result.ok && result.reason === 'conflict') {
        return context.json(
          {
            id: result.current.id,
            title: result.current.title,
            description: result.current.description,
            items: result.current.list,
            updated_at: result.current.updated_at,
          },
          { status: 409, headers: { ETag: String(result.current.updated_at) } },
        )
      }

      return context.json({
        id: result.row.id,
        title: result.row.title,
        description: result.row.description,
        items: result.row.list,
        updated_at: result.row.updated_at,
      })
    },

    async move(context) {
      let user = getCurrentUser()
      let listUserId = user.role === 'admin' ? undefined : user.id

      let sourceId = parseId(context.params.id)
      if (sourceId === undefined || sourceId < 1) {
        return context.json({ error: 'Invalid list ID' }, { status: 400 })
      }

      let body = context.jsonBody
      if (!body) {
        return context.json({ error: 'Invalid JSON body' }, { status: 400 })
      }

      let parseResult = s.parseSafe(listsMoveSchema, body)
      if (!parseResult.success) {
        let message =
          parseResult.issues.length > 0 ? parseResult.issues[0]!.message : 'Invalid fields'
        return context.json({ error: message }, { status: 400 })
      }

      let { targetId, itemId } = parseResult.value

      if (!Number.isSafeInteger(targetId) || targetId < 1) {
        return context.json({ error: 'Invalid target ID' }, { status: 400 })
      }

      let ifMatch = readIfMatch(context.request.headers, body)
      if (!ifMatch) {
        return context.json({ error: 'If-Match precondition is required' }, { status: 400 })
      }
      let expectedUpdatedAt = parseIfMatchValue(ifMatch)
      if (expectedUpdatedAt === undefined) {
        return context.json({ error: 'Invalid If-Match precondition' }, { status: 400 })
      }

      let result = await moveItemBetweenLists(context.db, sourceId, targetId, itemId, listUserId, {
        expectedUpdatedAt,
      })

      if (!result.ok && result.reason === 'not_found') {
        return context.json({ error: 'List not found' }, { status: 404 })
      }
      if (!result.ok && result.reason === 'conflict') {
        return context.json(
          {
            id: result.current.id,
            title: result.current.title,
            description: result.current.description,
            items: result.current.list,
            updated_at: result.current.updated_at,
          },
          { status: 409, headers: { ETag: String(result.current.updated_at) } },
        )
      }
      if (!result.ok && result.reason === 'same_list') {
        return context.json({ error: 'Cannot move an item into its own list' }, { status: 400 })
      }
      if (!result.ok && result.reason === 'item_not_found') {
        return context.json({ error: 'Item not found in source list' }, { status: 400 })
      }

      return context.json({
        source: {
          id: result.source.id,
          title: result.source.title,
          description: result.source.description,
          items: result.source.list,
          updated_at: result.source.updated_at,
        },
        target: {
          id: result.target.id,
          title: result.target.title,
          description: result.target.description,
          items: result.target.list,
          updated_at: result.target.updated_at,
        },
      })
    },

    async moveItems(context) {
      let user = getCurrentUser()
      let listUserId = user.role === 'admin' ? undefined : user.id

      let sourceId = parseId(context.params.id)
      if (sourceId === undefined || sourceId < 1) {
        return context.json({ error: 'Invalid list ID' }, { status: 400 })
      }

      let body = context.jsonBody
      if (!body) {
        return context.json({ error: 'Invalid JSON body' }, { status: 400 })
      }

      let parseResult = s.parseSafe(listsCopyItemsSchema, body)
      if (!parseResult.success) {
        let message =
          parseResult.issues.length > 0 ? parseResult.issues[0]!.message : 'Invalid fields'
        return context.json({ error: message }, { status: 400 })
      }

      let { targetId, itemIds } = parseResult.value

      if (!Number.isSafeInteger(targetId) || targetId < 1) {
        return context.json({ error: 'Invalid target ID' }, { status: 400 })
      }
      if (itemIds.length === 0) {
        return context.json({ error: 'At least one item is required' }, { status: 400 })
      }

      let ifMatch = readIfMatch(context.request.headers, body)
      if (!ifMatch) {
        return context.json({ error: 'If-Match precondition is required' }, { status: 400 })
      }
      let expectedUpdatedAt = parseIfMatchValue(ifMatch)
      if (expectedUpdatedAt === undefined) {
        return context.json({ error: 'Invalid If-Match precondition' }, { status: 400 })
      }

      let result = await moveItemsBetweenLists(
        context.db,
        sourceId,
        targetId,
        itemIds,
        listUserId,
        { expectedUpdatedAt },
      )

      if (!result.ok && result.reason === 'not_found') {
        return context.json({ error: 'List not found' }, { status: 404 })
      }
      if (!result.ok && result.reason === 'conflict') {
        return context.json(
          {
            id: result.current.id,
            title: result.current.title,
            description: result.current.description,
            items: result.current.list,
            updated_at: result.current.updated_at,
          },
          { status: 409, headers: { ETag: String(result.current.updated_at) } },
        )
      }
      if (!result.ok && result.reason === 'same_list') {
        return context.json({ error: 'Cannot move items into their own list' }, { status: 400 })
      }
      if (!result.ok && result.reason === 'item_not_found') {
        return context.json({ error: 'Selected items not found in source list' }, { status: 400 })
      }

      return context.json({
        source: {
          id: result.source.id,
          title: result.source.title,
          description: result.source.description,
          items: result.source.list,
          updated_at: result.source.updated_at,
        },
        target: {
          id: result.target.id,
          title: result.target.title,
          description: result.target.description,
          items: result.target.list,
          updated_at: result.target.updated_at,
        },
        moved: result.moved,
      })
    },

    async merge(context) {
      let user = getCurrentUser()
      let listUserId = user.role === 'admin' ? undefined : user.id

      let sourceId = parseId(context.params.id)
      if (sourceId === undefined || sourceId < 1) {
        return context.json({ error: 'Invalid list ID' }, { status: 400 })
      }

      let body = context.jsonBody
      if (!body) {
        return context.json({ error: 'Invalid JSON body' }, { status: 400 })
      }

      let parseResult = s.parseSafe(listsMergeSchema, body)
      if (!parseResult.success) {
        let message =
          parseResult.issues.length > 0 ? parseResult.issues[0]!.message : 'Invalid fields'
        return context.json({ error: message }, { status: 400 })
      }

      let { targetId } = parseResult.value

      if (!Number.isSafeInteger(targetId) || targetId < 1) {
        return context.json({ error: 'Invalid target ID' }, { status: 400 })
      }

      let ifMatch = readIfMatch(context.request.headers, body)
      if (!ifMatch) {
        return context.json({ error: 'If-Match precondition is required' }, { status: 400 })
      }
      let expectedUpdatedAt = parseIfMatchValue(ifMatch)
      if (expectedUpdatedAt === undefined) {
        return context.json({ error: 'Invalid If-Match precondition' }, { status: 400 })
      }

      let result = await mergeListIntoList(context.db, sourceId, targetId, listUserId, {
        expectedUpdatedAt,
      })

      if (!result.ok && result.reason === 'not_found') {
        return context.json({ error: 'List not found' }, { status: 404 })
      }
      if (!result.ok && result.reason === 'conflict') {
        return context.json(
          {
            id: result.current.id,
            title: result.current.title,
            description: result.current.description,
            items: result.current.list,
            updated_at: result.current.updated_at,
          },
          { status: 409, headers: { ETag: String(result.current.updated_at) } },
        )
      }
      if (!result.ok && result.reason === 'same_list') {
        return context.json({ error: 'Cannot merge a list into itself' }, { status: 400 })
      }
      if (!result.ok && result.reason === 'empty_source') {
        return context.json({ error: 'Source list is empty' }, { status: 400 })
      }

      return context.json({
        id: result.target.id,
        title: result.target.title,
        description: result.target.description,
        items: result.target.list,
        updated_at: result.target.updated_at,
      })
    },

    async copyItems(context) {
      let user = getCurrentUser()
      let listUserId = user.role === 'admin' ? undefined : user.id

      let sourceId = parseId(context.params.id)
      if (sourceId === undefined || sourceId < 1) {
        return context.json({ error: 'Invalid list ID' }, { status: 400 })
      }

      let body = context.jsonBody
      if (!body) {
        return context.json({ error: 'Invalid JSON body' }, { status: 400 })
      }

      let parseResult = s.parseSafe(listsCopyItemsSchema, body)
      if (!parseResult.success) {
        let message =
          parseResult.issues.length > 0 ? parseResult.issues[0]!.message : 'Invalid fields'
        return context.json({ error: message }, { status: 400 })
      }

      let { targetId, itemIds } = parseResult.value

      if (!Number.isSafeInteger(targetId) || targetId < 1) {
        return context.json({ error: 'Invalid target ID' }, { status: 400 })
      }
      if (itemIds.length === 0) {
        return context.json({ error: 'At least one item is required' }, { status: 400 })
      }

      let ifMatch = readIfMatch(context.request.headers, body)
      if (!ifMatch) {
        return context.json({ error: 'If-Match precondition is required' }, { status: 400 })
      }
      let expectedUpdatedAt = parseIfMatchValue(ifMatch)
      if (expectedUpdatedAt === undefined) {
        return context.json({ error: 'Invalid If-Match precondition' }, { status: 400 })
      }

      let result = await copyItemsToList(context.db, sourceId, targetId, itemIds, listUserId, {
        expectedUpdatedAt,
      })

      if (!result.ok && result.reason === 'not_found') {
        return context.json({ error: 'List not found' }, { status: 404 })
      }
      if (!result.ok && result.reason === 'conflict') {
        return context.json(
          {
            id: result.current.id,
            title: result.current.title,
            description: result.current.description,
            items: result.current.list,
            updated_at: result.current.updated_at,
          },
          { status: 409, headers: { ETag: String(result.current.updated_at) } },
        )
      }
      if (!result.ok && result.reason === 'same_list') {
        return context.json({ error: 'Cannot copy items into the same list' }, { status: 400 })
      }
      if (!result.ok && result.reason === 'item_not_found') {
        return context.json({ error: 'Selected items not found in source list' }, { status: 400 })
      }

      return context.json({
        id: result.target.id,
        title: result.target.title,
        description: result.target.description,
        items: result.target.list,
        updated_at: result.target.updated_at,
        copied: result.copied,
      })
    },

    async insertList(context) {
      let user = getCurrentUser()
      let listUserId = user.role === 'admin' ? undefined : user.id

      let targetId = parseId(context.params.id)
      if (targetId === undefined || targetId < 1) {
        return context.json({ error: 'Invalid list ID' }, { status: 400 })
      }

      let body = context.jsonBody
      if (!body) {
        return context.json({ error: 'Invalid JSON body' }, { status: 400 })
      }

      let parseResult = s.parseSafe(listsInsertListSchema, body)
      if (!parseResult.success) {
        let message =
          parseResult.issues.length > 0 ? parseResult.issues[0]!.message : 'Invalid fields'
        return context.json({ error: message }, { status: 400 })
      }

      let { sourceId } = parseResult.value
      if (!Number.isSafeInteger(sourceId) || sourceId < 1) {
        return context.json({ error: 'Invalid source list ID' }, { status: 400 })
      }

      let ifMatch = readIfMatch(context.request.headers, body)
      if (!ifMatch) {
        return context.json({ error: 'If-Match precondition is required' }, { status: 400 })
      }
      let expectedUpdatedAt = parseIfMatchValue(ifMatch)
      if (expectedUpdatedAt === undefined) {
        return context.json({ error: 'Invalid If-Match precondition' }, { status: 400 })
      }

      let result = await insertListIntoList(context.db, targetId, sourceId, listUserId, {
        expectedUpdatedAt,
      })

      if (!result.ok && result.reason === 'not_found') {
        return context.json({ error: 'List not found' }, { status: 404 })
      }
      if (!result.ok && result.reason === 'conflict') {
        return context.json(
          {
            id: result.current.id,
            title: result.current.title,
            description: result.current.description,
            items: result.current.list,
            updated_at: result.current.updated_at,
          },
          { status: 409, headers: { ETag: String(result.current.updated_at) } },
        )
      }
      if (!result.ok && result.reason === 'same_list') {
        return context.json({ error: 'Cannot insert a list into itself' }, { status: 400 })
      }
      if (!result.ok && result.reason === 'empty_source') {
        return context.json({ error: 'Source list is empty' }, { status: 400 })
      }

      return context.json({
        id: result.target.id,
        title: result.target.title,
        description: result.target.description,
        items: result.target.list,
        updated_at: result.target.updated_at,
      })
    },

    // The frame commits a POST form action (`/lists/:id/copy|delete`) as its
    // address, so a reload GETs the write endpoint. Redirect it to the grid the
    // POST itself redirects to; the query state rides on the form action.
    async copyResolve(context) {
      return redirect(listsIndexReturnHref(context.url), 303)
    },

    async destroyResolve(context) {
      return redirect(listsIndexReturnHref(context.url), 303)
    },

    async restoreResolve(context) {
      return redirect(listsIndexReturnHref(context.url), 303)
    },

    async destroy(context) {
      let user = getCurrentUser()
      let listUserId = user.role === 'admin' ? undefined : user.id

      let listId = parseId(context.params.id)
      if (listId === undefined || listId < 1) {
        return context.json({ error: 'Invalid list ID' }, { status: 400 })
      }

      let deleted = await softDeleteList(context.db, listId, listUserId)
      if (!deleted) {
        return context.json({ error: 'List not found' }, { status: 404 })
      }

      // One-shot addressed state for the sidebar render the redirect lands on.
      context.flashUntilRead.set(LISTS_SIDEBAR_UNDO_KEY, {
        id: deleted.id,
        title: deleted.title,
        description: deleted.description,
      } satisfies PendingSidebarListUndo)
      flashSuccess(context.session, 'Liste gelöscht.')
      return redirect(listsIndexReturnHref(context.url), 303)
    },

    async restore(context) {
      let user = getCurrentUser()
      let listUserId = user.role === 'admin' ? undefined : user.id

      let listId = parseId(context.params.id)
      if (listId === undefined || listId < 1) {
        flashError(context.session, 'Ungültige Listen-ID.')
        return redirect(listsIndexReturnHref(context.url), 303)
      }

      let result = await restoreList(context.db, listId, listUserId)
      if (result === 'not_found') {
        flashError(context.session, 'Liste nicht gefunden.')
        return redirect(listsIndexReturnHref(context.url), 303)
      }

      flashSuccess(context.session, 'Liste wiederhergestellt.')
      return redirect(listsIndexReturnHref(context.url), 303)
    },

    async copy(context) {
      let user = getCurrentUser()
      let listUserId = user.role === 'admin' ? undefined : user.id

      let listId = parseId(context.params.id)
      if (listId === undefined || listId < 1) {
        return context.json({ error: 'Invalid list ID' }, { status: 400 })
      }

      let row = await copyList(context.db, listId, listUserId)
      if (!row) {
        return context.json({ error: 'List not found' }, { status: 404 })
      }

      // Redirect straight to the duplicated list so both the sidebar (which
      // reloads on this frame navigation) and the editor pick up the new copy.
      // Preserve the current sidebar page and filter like the destroy route does.
      let params = new URLSearchParams()
      params.set('load', String(row.id))
      let offset = context.url.searchParams.get('offset')
      if (offset) params.set('offset', offset)
      let filter = context.url.searchParams.get('filter')
      if (filter) params.set('filter', filter)
      let sort = context.url.searchParams.get('sort')
      if (sort) params.set('sort', sort)
      let size = context.url.searchParams.get('size')
      if (size) params.set('size', size)
      return redirect(routes.lists.index.href() + '?' + params.toString(), 303)
    },
  },
})
