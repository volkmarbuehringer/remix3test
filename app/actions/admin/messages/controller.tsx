import * as s from 'remix/data-schema'
import * as f from 'remix/data-schema/form-data'
import { createController } from 'remix/router'
import { redirect } from 'remix/response/redirect'
import { and, isNull, notNull, type Database } from 'remix/data-table'

import { logAdminActionStrict } from '../../../data/audit-log.ts'
import { messages, users } from '../../../data/schema.ts'
import { listMessages, countMessages, type AdminMessageRow } from '../../../data/admin-messages.ts'
import {
  adminChannel,
  messageRateLimiter,
  broadcastInvalidate,
} from '../../../utils/messages-sse.ts'
import { requireAuth } from '../../../middleware/auth.ts'
import { requireAdmin } from '../../../middleware/admin.ts'
import { routes } from '../../../routes.ts'
import type { AppContext } from '../../../types/context.ts'
import { getAdminIdentity, getCurrentUser } from '../../../utils/context.ts'

import { renderAdminPage } from '../../../ui/admin-layout.tsx'
import { AdminMessagesPage } from '../../../ui/admin-messages-page.tsx'
import { renderGridFormError, type AdminGridErrorState } from '../../../ui/admin-grid-error.tsx'
import { parseId } from '../../../utils/ids.ts'
import { parseOffsetParam } from '../../../utils/query-params.ts'
import { getPageSize, getPageSizeOverride, PAGE_SIZE_KEYS } from '../../../utils/get-page-size.ts'
import {
  gridFilter,
  gridOffset,
  gridSortColumn,
  gridSortDirection,
} from '../../../utils/grid-params.ts'
import { gridStateFromFormData } from '../../../utils/grid-state.ts'
import { messagesGridHref } from '../../../utils/messages-grid-url.ts'
import { parseSort } from '../../../utils/sort-params.ts'
import { issuesToFieldErrors, readFormFieldValues } from '../../../utils/schema-utils.ts'
import { flashError, flashSuccess } from '../../../utils/flash.ts'
import {
  MESSAGES_UNDO_KEY,
  messagePreview,
  messageSenderLabel,
  parsePendingMessageUndo,
  type PendingMessageUndo,
} from '../../../utils/admin-messages-undo.ts'

// The compose form carries the grid state as hidden inputs so a rejected
// submission can re-render the exact view the admin was looking at.
const MESSAGES_FORM_KEYS = ['content', '_offset', '_sort', '_order', '_filter'] as const

const messageSchema = f.object({
  content: f.field(s.defaulted(s.string(), '')),
  _offset: f.field(s.defaulted(s.string(), '')),
  _sort: f.field(s.defaulted(s.string(), '')),
  _order: f.field(s.defaulted(s.string(), '')),
  _filter: f.field(s.defaulted(s.string(), '')),
})

const EMPTY_CONTENT_ERROR = 'Nachricht darf nicht leer sein.'
const RATE_LIMIT_ERROR = 'Bitte kurz warten, bevor du eine weitere Nachricht sendest.'

function sanitizeContent(content: string): string {
  return content
    .slice(0, 1000)
    .replace(/[<>'"&]/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
}

const MESSAGES_PAGE_LIMIT = 10

/** Sortable columns (whitelisted; the SQL expressions are the keys of
 *  SORT_EXPRS in ../data/admin-messages.ts). */
const SORTABLE_FIELDS = ['id', 'sender_name', 'content', 'created_at'] as const

/** Clamps a query/form filter to a bounded string (optional). */
function parseFilter(raw: string | null | undefined): string | undefined {
  let value = raw?.trim() ?? ''
  return value ? value.slice(0, 200) : undefined
}

/**
 * Post/redirect/GET target that preserves a non-default grid state.
 *
 * Defaults are omitted by {@link messagesGridHref}, so a plain success redirect
 * stays a bare /admin/messages while a filtered, sorted, or paged view survives
 * sending/deleting.
 */
function messagesGridUrl(formData: FormData, offsetOverride?: number): string {
  let raw = readFormFieldValues(MESSAGES_FORM_KEYS, formData)
  let offset = offsetOverride ?? gridOffset(raw)
  let column = gridSortColumn(raw, SORTABLE_FIELDS, 'created_at')
  let direction = gridSortDirection(raw, 'desc')
  return messagesGridHref(offset, column, direction, parseFilter(raw._filter))
}

async function loadMessagesGrid(
  db: Database,
  opts: {
    offset: number
    column: string
    direction: 'asc' | 'desc'
    filter?: string | undefined
    pageSize: number
  },
): Promise<{ rows: AdminMessageRow[]; hasMore: boolean; total: number }> {
  let [rows, total] = await Promise.all([
    listMessages(db, opts.pageSize + 1, opts.offset, opts.filter, opts.column, opts.direction),
    countMessages(db, opts.filter),
  ])
  let hasMore = rows.length > opts.pageSize
  if (hasMore) rows.pop()
  return { rows, hasMore, total }
}

async function renderMessagesPage(
  context: Pick<AppContext, 'db' | 'render' | 'session' | 'url'>,
  opts: {
    offset: number
    filter?: string | undefined
    column: string
    direction: 'asc' | 'desc'
    pendingUndo?: PendingMessageUndo | undefined
  },
): Promise<Response> {
  let pageKey = PAGE_SIZE_KEYS.adminMessages
  let effectivePageSize = getPageSize(context.session, MESSAGES_PAGE_LIMIT, pageKey)
  let pageSizeOverride = getPageSizeOverride(context.session, pageKey)

  let { rows, hasMore, total } = await loadMessagesGrid(context.db, {
    offset: opts.offset,
    column: opts.column,
    direction: opts.direction,
    filter: opts.filter,
    pageSize: effectivePageSize,
  })

  return renderAdminPage(
    context.render,
    'messages',
    <AdminMessagesPage
      messages={rows}
      offset={opts.offset}
      hasMore={hasMore}
      total={total}
      pageSize={effectivePageSize}
      pageKey={pageKey}
      pageSizeOverride={pageSizeOverride}
      filter={opts.filter}
      sortColumn={opts.column}
      sortDirection={opts.direction}
      pendingUndo={opts.pendingUndo}
    />,
    { fullHeight: true },
  )
}

type MessagesRenderContext = {
  db: Database
  render: Parameters<typeof renderAdminPage>[0]
  session: AppContext['session']
}

/**
 * Re-render the messages page with a validation/rate-limit error (Pattern 1
 * direct re-render).
 *
 * A compose failure re-renders the grid at status 400 (429 for the rate limit)
 * with the submitted text and per-field/per-form errors preserved, so the
 * compose box stays usable (the frame transport renders HTML 4xx fragments).
 */
async function renderMessagesError(
  context: MessagesRenderContext,
  opts: {
    formValues?: Record<string, string>
    fieldErrors?: Record<string, string>
    formError?: string
    offset: number
    column: string
    direction: 'asc' | 'desc'
    filter?: string | undefined
    pageSize: number
    /** 429 for the rate-limit re-render; defaults to 400 in `renderGridFormError`. */
    status?: number | undefined
  },
): Promise<Response> {
  let pageKey = PAGE_SIZE_KEYS.adminMessages
  let pageSizeOverride = getPageSizeOverride(context.session, pageKey)
  let grid: AdminGridErrorState = {
    offset: opts.offset,
    sortColumn: opts.column,
    sortDirection: opts.direction,
    filter: opts.filter,
    pageSize: opts.pageSize,
    pageKey,
    pageSizeOverride,
  }
  return renderGridFormError<AdminMessageRow>({
    render: context.render,
    activeItem: 'messages',
    loadRows: () =>
      loadMessagesGrid(context.db, {
        offset: opts.offset,
        column: opts.column,
        direction: opts.direction,
        filter: opts.filter,
        pageSize: opts.pageSize,
      }),
    buildPage: (page) => (
      <AdminMessagesPage
        messages={page.rows}
        offset={page.offset}
        hasMore={page.hasMore}
        total={page.total ?? 0}
        pageSize={page.pageSize}
        pageKey={page.pageKey}
        pageSizeOverride={page.pageSizeOverride}
        filter={page.filter}
        sortColumn={page.sortColumn}
        sortDirection={page.sortDirection}
        formValues={page.formValues}
        fieldErrors={page.fieldErrors}
        formError={page.formError}
      />
    ),
    formValues: opts.formValues,
    fieldErrors: opts.fieldErrors,
    formError: opts.formError,
    status: opts.status,
    fullHeight: true,
    grid,
  })
}

/**
 * The messages grid as the index route renders it. `index` and
 * `destroyResolve` share this entry point so the resolve twin cannot drift from
 * the page it stands in for (the query parsing lives here once).
 */
async function renderMessagesIndex(
  context: Pick<AppContext, 'db' | 'render' | 'session' | 'url'>,
  overrides: { pendingUndo?: PendingMessageUndo | undefined } = {},
): Promise<Response> {
  let offset = parseOffsetParam(context.url.searchParams.get('offset'))
  let filter = parseFilter(context.url.searchParams.get('filter'))
  let { column, direction } = parseSort(context.url, {
    allowedColumns: SORTABLE_FIELDS,
    defaultColumn: 'created_at',
    defaultDirection: 'desc',
  })
  return renderMessagesPage(context, {
    offset,
    filter,
    column,
    direction,
    pendingUndo: overrides.pendingUndo,
  })
}

export default createController(routes.admin.messages, {
  middleware: [requireAuth(), requireAdmin()],

  actions: {
    async index(context) {
      let pendingUndo = parsePendingMessageUndo(context.flashUntilRead.get(MESSAGES_UNDO_KEY))
      return renderMessagesIndex(context, { pendingUndo })
    },

    // The frame commits the POST delete form action path (form action == frame
    // src) as its address after submission, and the live ConnectionIndicator
    // reloads it on invalidate. Render the list so that GET of the action path
    // resolves instead of falling to a 404 (POST-only route).
    async destroyResolve(context) {
      return renderMessagesIndex(context)
    },

    // GET twin for the restore frame action path (`/admin/messages/:id/restore`).
    async restoreResolve(context) {
      return renderMessagesIndex(context)
    },

    async action(context) {
      let db = context.db
      let formData = context.formData
      let effectivePageSize = getPageSize(
        context.session,
        MESSAGES_PAGE_LIMIT,
        PAGE_SIZE_KEYS.adminMessages,
      )

      let rawValues = readFormFieldValues(MESSAGES_FORM_KEYS, formData)
      let parseResult = s.parseSafe(messageSchema, formData)

      // Grid state for the re-render, shared by every failure path.
      let gridOpts = {
        formValues: { content: rawValues.content ?? '' },
        offset: gridOffset(rawValues),
        column: gridSortColumn(rawValues, SORTABLE_FIELDS, 'created_at'),
        direction: gridSortDirection(rawValues, 'desc'),
        filter: gridFilter(rawValues),
        pageSize: effectivePageSize,
      }

      if (!parseResult.success) {
        return renderMessagesError(context, {
          ...gridOpts,
          fieldErrors: issuesToFieldErrors(parseResult.issues),
        })
      }

      // Characters such as < > & ' " are stripped as defense in depth; when
      // that leaves nothing, reject with an inline error instead of a bare 400
      // that would lose the input and break the frame render.
      let content = sanitizeContent(parseResult.value.content)
      if (!content) {
        return renderMessagesError(context, {
          ...gridOpts,
          fieldErrors: { content: EMPTY_CONTENT_ERROR },
        })
      }

      let user = getCurrentUser()

      if (!messageRateLimiter.attempt(user.id)) {
        return renderMessagesError(context, {
          ...gridOpts,
          formError: RATE_LIMIT_ERROR,
          status: 429,
        })
      }

      let now = Date.now()
      await db.transaction(async (tx) => {
        let created = await tx.create(
          messages,
          {
            sender_id: user.id,
            content,
            created_at: now,
          },
          { returnRow: true },
        )

        await logAdminActionStrict(tx, {
          admin_user_id: user.id,
          admin_email: user.email,
          action_type: 'create',
          target_type: 'messages',
          target_id: created.id as number,
          details: { content_preview: content.slice(0, 100) },
        })
      })

      flashSuccess(context.session, 'Nachricht gesendet.')
      broadcastInvalidate()

      return redirect(messagesGridUrl(formData), 303)
    },

    async destroy(context) {
      let db = context.db
      let { params } = context
      let formData = context.formData
      let messageId = parseId(params.id)

      if (messageId === undefined || messageId < 1) {
        return new Response('Invalid message ID', { status: 400 })
      }

      let existing = await db.findOne(messages, {
        where: and({ id: messageId }, isNull('deleted_at')),
      })
      if (!existing) {
        flashError(context.session, 'Nachricht nicht gefunden.')
        return redirect(messagesGridUrl(formData), 303)
      }

      let senderName: string | null = null
      if (existing.sender_id != null) {
        let sender = await db.findOne(users, { where: { id: existing.sender_id } })
        senderName = sender?.name ?? null
      }

      let authIdentity = getAdminIdentity(context.auth)
      try {
        let deleted = await db.transaction(async (tx) => {
          // The row stays in the table until the undo window expires, so a
          // retried delete or a later restore can use the same row identity.
          let removed = await tx.updateMany(
            messages,
            { deleted_at: Date.now() },
            { where: and({ id: messageId }, isNull('deleted_at')) },
          )
          if (removed.affectedRows === 0) return false
          if (authIdentity) {
            await logAdminActionStrict(tx, {
              admin_user_id: authIdentity.id,
              admin_email: authIdentity.email,
              action_type: 'destroy',
              target_type: 'messages',
              target_id: messageId,
            })
          }
          return true
        })
        if (!deleted) {
          flashError(context.session, 'Nachricht nicht gefunden.')
          return redirect(messagesGridUrl(formData), 303)
        }
      } catch (error) {
        if (process.env.NODE_ENV !== 'test') {
          console.error('[Admin Messages] destroy failed for ' + messageId + ': ' + String(error))
        }
        flashError(context.session, 'Löschen fehlgeschlagen. Bitte erneut versuchen.')
        return redirect(messagesGridUrl(formData), 303)
      }

      // One-shot addressed state for the grid render the redirect lands on.
      context.flashUntilRead.set(MESSAGES_UNDO_KEY, {
        id: messageId,
        preview: messagePreview(existing.content),
        senderLabel: messageSenderLabel(senderName),
      } satisfies PendingMessageUndo)
      flashSuccess(context.session, 'Nachricht gelöscht.')
      broadcastInvalidate()

      // Preserve the current grid state (offset, sort, order, filter) so the
      // post-delete redirect lands back on the same view. If the delete emptied
      // the last page, step back to the new last page instead of landing on an
      // empty stale offset.
      let state = gridStateFromFormData(formData)
      let filter = parseFilter(state.filter)
      let pageSize = getPageSize(context.session, MESSAGES_PAGE_LIMIT, PAGE_SIZE_KEYS.adminMessages)
      let offset = parseOffsetParam(state.offset)
      if (offset > 0) {
        let remaining = await countMessages(db, filter)
        if (offset >= remaining) {
          offset = Math.max(0, Math.floor(Math.max(0, remaining - 1) / pageSize) * pageSize)
        }
      }
      return redirect(messagesGridUrl(formData, offset), 303)
    },

    // -- POST /admin/messages/:id/restore -- Undo a soft-delete within the window --
    async restore(context) {
      let db = context.db
      let formData = context.formData
      let redirectToGrid = (): Response => redirect(messagesGridUrl(formData), 303)

      let id = parseId(context.params.id)
      if (id === undefined || id < 1) {
        flashError(context.session, 'Ungültige Nachrichten-ID.')
        return redirectToGrid()
      }

      let existing = await db.findOne(messages, { where: { id } })
      if (!existing) {
        flashError(context.session, 'Nachricht nicht gefunden.')
        return redirectToGrid()
      }

      // Retrying a restore whose response was lost is a no-op success rather
      // than an error or a second audit entry.
      if (existing.deleted_at == null) {
        flashSuccess(context.session, 'Nachricht wiederhergestellt.')
        return redirectToGrid()
      }

      let authIdentity = getAdminIdentity(context.auth)
      await db.transaction(async (tx) => {
        let restored = await tx.updateMany(
          messages,
          { deleted_at: null },
          { where: and({ id }, notNull('deleted_at')) },
        )
        if (restored.affectedRows === 0) return
        if (authIdentity) {
          await logAdminActionStrict(tx, {
            admin_user_id: authIdentity.id,
            admin_email: authIdentity.email,
            action_type: 'restore',
            target_type: 'messages',
            target_id: id,
          })
        }
      })

      flashSuccess(context.session, 'Nachricht wiederhergestellt.')
      return redirectToGrid()
    },

    subscribe(context) {
      return adminChannel.subscribe(context.request)
    },
  },
})
