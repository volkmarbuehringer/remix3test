import { createController, type Middleware } from 'remix/router'
import * as s from 'remix/data-schema'
import { maxLength, minLength } from 'remix/data-schema/checks'

import { apiTokenAuth, ApiUser } from '../../../middleware/api-token-auth.ts'
import { requireApiAuth, requireApiUser } from '../../../middleware/api-require-auth.ts'
import { createRateLimiter } from '../../../utils/rate-limiter.ts'
import { parseId } from '../../../utils/ids.ts'
import { parseLimitParam, parseOffsetParam } from '../../../utils/query-params.ts'
import { trimmedText } from '../../../utils/schema-utils.ts'
import { routes } from '../../../routes.ts'
import { listItemSchema } from '../../lists/list-input.ts'
import {
  getAllLists,
  getListById,
  createList,
  patchList,
  deleteList,
  type ListItemInput,
} from '../../../data/lists.ts'

const apiListsLimiter = createRateLimiter({ windowMs: 60_000, perUser: true, maxAttempts: 60 })

function apiListsRateLimit(): Middleware {
  return async (context, next) => {
    let userId = context.get(ApiUser)?.id
    if (userId != null && !apiListsLimiter.attempt(userId)) {
      return Response.json({ error: 'Too many requests' }, { status: 429 })
    }
    return next()
  }
}

const listsSaveSchema = s.object({
  title: s.optional(trimmedText().pipe(maxLength(200))),
  description: trimmedText().pipe(minLength(1), maxLength(500)),
  items: s.array(listItemSchema),
})

/**
 * Parse an `If-Match` value into the `updated_at` precondition used by
 * `patchList`. The browser sends the bare integer; tolerate a quoted or weak
 * ETag form too, but reject anything that is not a positive safe integer.
 */
function parseIfMatch(value: string): number | undefined {
  let normalized = value.trim()
  if (normalized.startsWith('W/')) normalized = normalized.slice(2)
  if (normalized.startsWith('"') && normalized.endsWith('"')) {
    normalized = normalized.slice(1, -1)
  }
  if (!/^[1-9]\d*$/.test(normalized)) return undefined
  let parsed = Number(normalized)
  return Number.isSafeInteger(parsed) ? parsed : undefined
}

export default createController(routes.apiLists, {
  middleware: [apiTokenAuth(), requireApiAuth(), apiListsRateLimit()],

  actions: {
    async index(context) {
      let offset = parseOffsetParam(context.url.searchParams.get('offset'))
      let limit = parseLimitParam(context.url.searchParams.get('limit'), 20, 100)
      let filter = context.url.searchParams.get('filter') || undefined

      let apiUser = requireApiUser(context)
      let listUserId = apiUser.role === 'admin' ? undefined : apiUser.id
      let result = await getAllLists(context.db, { offset, limit, filter }, listUserId)
      return context.json(result)
    },
    async show(context) {
      let apiUser = requireApiUser(context)
      let listUserId = apiUser.role === 'admin' ? undefined : apiUser.id
      let listId = parseId(context.params.id)
      if (listId === undefined || listId < 1) {
        return context.json({ error: 'Invalid list ID' }, { status: 400 })
      }

      let row = await getListById(context.db, listId, listUserId)
      if (!row) {
        return context.json({ error: 'List not found' }, { status: 404 })
      }

      return context.json(
        {
          id: row.id,
          items: row.list,
          title: row.title,
          description: row.description,
          created_at: row.created_at,
          updated_at: row.updated_at,
        },
        { headers: { ETag: String(row.updated_at) } },
      )
    },
    async create(context) {
      let userId = requireApiUser(context).id
      let body = context.jsonBody
      if (!body) {
        return context.json({ error: 'Invalid JSON body' }, { status: 400 })
      }

      let parseResult = s.parseSafe(listsSaveSchema, body)
      if (!parseResult.success) {
        let message =
          parseResult.issues.length > 0
            ? parseResult.issues[0]!.message
            : 'Description and items are required'
        return context.json({ error: message }, { status: 400 })
      }

      let { title, description, items } = parseResult.value

      if (!description.trim()) {
        return context.json({ error: 'Description is required' }, { status: 400 })
      }

      if (items.length === 0) {
        return context.json(
          { error: 'Items array is required and must not be empty' },
          { status: 400 },
        )
      }

      let row = await createList(context.db, { title, description, items }, userId)
      return context.json(
        { id: row.id, title: row.title, description: row.description },
        {
          status: 201,
          headers: {
            Location: routes.apiLists.show.href({ id: row.id }),
            ETag: String(row.updated_at),
          },
        },
      )
    },
    async update(context) {
      let apiUser = requireApiUser(context)
      let listUserId = apiUser.role === 'admin' ? undefined : apiUser.id
      let listId = parseId(context.params.id)
      if (listId === undefined || listId < 1) {
        return context.json({ error: 'Invalid list ID' }, { status: 400 })
      }

      let body = context.jsonBody
      if (!body) {
        return context.json({ error: 'Invalid JSON body' }, { status: 400 })
      }

      let updateResult = s.parseSafe(listsSaveSchema, body)
      if (!updateResult.success) {
        let message =
          updateResult.issues.length > 0
            ? updateResult.issues[0]!.message
            : 'Description and items are required'
        return context.json({ error: message }, { status: 400 })
      }

      let { title, description, items } = updateResult.value

      if (!description.trim()) {
        return context.json({ error: 'Description is required' }, { status: 400 })
      }

      if (items.length === 0) {
        return context.json(
          { error: 'Items array is required and must not be empty' },
          { status: 400 },
        )
      }

      let partial: {
        title?: string
        description: string
        items: ListItemInput[]
      } = {
        description,
        items,
      }
      if (title !== undefined) partial.title = title

      let ifMatch = context.request.headers.get('If-Match')
      let expectedUpdatedAt: number | undefined
      if (ifMatch !== null) {
        expectedUpdatedAt = parseIfMatch(ifMatch)
        if (expectedUpdatedAt === undefined) {
          return context.json({ error: 'Invalid If-Match precondition' }, { status: 400 })
        }
      }

      let result = await patchList(context.db, listId, partial, listUserId, { expectedUpdatedAt })
      if (!result.ok && result.reason === 'not_found') {
        return context.json({ error: 'List not found' }, { status: 404 })
      }
      if (!result.ok && result.reason === 'conflict') {
        return context.json(
          { error: 'List changed, retry' },
          { status: 409, headers: { ETag: String(result.current.updated_at) } },
        )
      }

      return context.json(
        {
          id: listId,
          title: result.row.title,
          description: result.row.description,
        },
        { headers: { ETag: String(result.row.updated_at) } },
      )
    },
    async destroy(context) {
      let apiUser = requireApiUser(context)
      let listUserId = apiUser.role === 'admin' ? undefined : apiUser.id
      let listId = parseId(context.params.id)
      if (listId === undefined || listId < 1) {
        return context.json({ error: 'Invalid list ID' }, { status: 400 })
      }

      let deleted = await deleteList(context.db, listId, listUserId)
      if (!deleted) {
        return context.json({ error: 'List not found' }, { status: 404 })
      }

      return context.json({ deleted: true })
    },
  },
})
