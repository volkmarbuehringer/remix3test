import { createController } from 'remix/router'
import { redirect } from 'remix/response/redirect'
import * as s from 'remix/data-schema'
import * as f from 'remix/data-schema/form-data'
import { minLength } from 'remix/data-schema/checks'
import { and, isNull, notNull, type Database, type TableRow } from 'remix/data-table'

import { parseId } from '../../../utils/ids.ts'
import { parseOffsetParam } from '../../../utils/query-params.ts'
import { logAdminActionStrict } from '../../../data/audit-log.ts'
import { lists } from '../../../data/schema.ts'
import {
  countLists,
  findListRow,
  isListItemFilter,
  LIST_SORTABLE_FIELDS,
  listsSearchPattern,
  searchLists,
  type ListRow,
} from '../../../data/admin-lists.ts'
import { requireAuth } from '../../../middleware/auth.ts'
import { requireAdmin } from '../../../middleware/admin.ts'
import { routes } from '../../../routes.ts'
import { getAdminIdentity } from '../../../utils/context.ts'
import type { AppContext } from '../../../types/context.ts'
import {
  editPanelRedirect,
  gridStateFromForm,
  gridStateFromFormData,
  gridStateToParams,
} from '../../../utils/grid-state.ts'
import { parseSort } from '../../../utils/sort-params.ts'
import {
  gridFilter,
  gridOffset,
  gridSortColumn,
  gridSortDirection,
} from '../../../utils/grid-params.ts'
import { getPageSize, getPageSizeOverride, PAGE_SIZE_KEYS } from '../../../utils/get-page-size.ts'
import {
  issuesToFieldErrors,
  readFormFieldValues,
  trimmedText,
} from '../../../utils/schema-utils.ts'
import { renderAdminPage } from '../../../ui/admin-layout.tsx'
import { renderGridFormError, type AdminGridErrorState } from '../../../ui/admin-grid-error.tsx'
import { AdminListsPage } from '../../../ui/admin-lists-page.tsx'
import { flashError, flashSuccess } from '../../../utils/flash.ts'
import { logEvent } from '../../../utils/log-event.ts'
import {
  LISTS_UNDO_KEY,
  parsePendingListUndo,
  type PendingListUndo,
} from '../../../utils/admin-lists-undo.ts'

const LISTS_PAGE_LIMIT = 10

// Derived from the data layer's whitelist so the grid headers and the SQL
// ORDER BY cannot drift apart.
const SORTABLE_FIELDS = LIST_SORTABLE_FIELDS

const LISTS_FORM_KEYS = [
  'title',
  'description',
  '_offset',
  '_sort',
  '_order',
  '_filter',
  '_status',
] as const

const listsCreateSchema = f.object({
  title: f.field(s.defaulted(trimmedText(), '').pipe(minLength(1))),
  description: f.field(s.defaulted(s.string(), '')),
  _offset: f.field(s.defaulted(s.string(), '')),
  _sort: f.field(s.defaulted(s.string(), '')),
  _order: f.field(s.defaulted(s.string(), '')),
  _filter: f.field(s.defaulted(s.string(), '')),
})

const listsUpdateSchema = f.object({
  title: f.field(s.defaulted(trimmedText(), '').pipe(minLength(1))),
  description: f.field(s.defaulted(s.string(), '')),
  _offset: f.field(s.defaulted(s.string(), '')),
  _sort: f.field(s.defaulted(s.string(), '')),
  _order: f.field(s.defaulted(s.string(), '')),
  _filter: f.field(s.defaulted(s.string(), '')),
})

// ── Helpers ──

function listFormValues(raw: Record<string, string>): Record<string, string> {
  return { title: raw.title ?? '', description: raw.description ?? '' }
}

/** Whitelist the hidden `_status` grid field (item-count filter) so an
 *  arbitrary submitted value can never reach the SQL builder. */
function gridStatus(raw: Record<string, string>): string | undefined {
  let value = raw._status
  return isListItemFilter(value) ? value : undefined
}

function listsGridUrl(formData: FormData, offsetOverride?: number): string {
  let state = gridStateFromFormData(formData)
  if (offsetOverride !== undefined) state.offset = String(Math.max(0, offsetOverride))
  let params = gridStateToParams(state)
  let qs = params.toString()
  let base = routes.admin.lists.index.href()
  return base + (qs ? '?' + qs : '')
}

async function loadGridData(
  db: Database,
  opts: {
    offset: number
    column: string
    direction: 'asc' | 'desc'
    filter?: string | undefined
    status?: string | undefined
    pageSize: number
  },
): Promise<{ rows: ListRow[]; hasMore: boolean; total: number }> {
  let limit = opts.pageSize + 1
  let searchPattern = listsSearchPattern(opts.filter)
  // One query path for every view: searchLists always joins the owner, so the
  // Besitzer column is populated whether or not a text/status filter is active.
  // The total feeds the footer ("1–10 von 42" and numbered pages) and is
  // counted with the same WHERE builder as the rows, so the two cannot drift.
  let [rows, total] = await Promise.all([
    searchLists(db, searchPattern, limit, opts.offset, opts.column, opts.direction, opts.status),
    countLists(db, searchPattern, opts.status),
  ])
  let hasMore = rows.length > opts.pageSize
  if (hasMore) rows.pop()
  return { rows, hasMore, total }
}

type ListsIndexContext = Pick<AppContext, 'db' | 'render' | 'session' | 'url'>

async function renderListsIndex(
  context: ListsIndexContext,
  overrides: { pendingUndo?: PendingListUndo | undefined } = {},
): Promise<Response> {
  let pageKey = PAGE_SIZE_KEYS.adminLists
  let effectivePageSize = getPageSize(context.session, LISTS_PAGE_LIMIT, pageKey)
  let pageSizeOverride = getPageSizeOverride(context.session, pageKey)
  let offset = parseOffsetParam(context.url.searchParams.get('offset'))
  let filter = context.url.searchParams.get('filter') || undefined
  let statusParam = context.url.searchParams.get('status')
  let status = isListItemFilter(statusParam) ? statusParam : undefined

  // Default to `updated_at DESC`: unlike `created_at` it is a visible
  // column, so the active-sort arrow on first load matches the row order.
  let { column, direction } = parseSort(context.url, {
    allowedColumns: SORTABLE_FIELDS,
    defaultColumn: 'updated_at',
    defaultDirection: 'desc',
  })

  let { rows, hasMore, total } = await loadGridData(context.db, {
    offset,
    column,
    direction,
    filter,
    status,
    pageSize: effectivePageSize,
  })

  // parseId, not Number: a fractional id like `?editing=1.5` used to pass
  // Number.isFinite and reach the int4 comparison, 500ing the page.
  let editingRowId = parseId(context.url.searchParams.get('editing'))
  let editRow: ListRow | null = null
  if (editingRowId !== undefined && editingRowId > 0) {
    editRow = await findListRow(context.db, editingRowId)
  }

  let creating = context.url.searchParams.get('creating') === 'true'

  return renderAdminPage(
    context.render,
    'lists',
    <AdminListsPage
      lists={rows}
      offset={offset}
      hasMore={hasMore}
      prevOffset={Math.max(0, offset - effectivePageSize)}
      nextOffset={offset + effectivePageSize}
      sortColumn={column}
      sortDirection={direction}
      filter={filter}
      status={status}
      editRow={editRow}
      creating={creating}
      pageSize={effectivePageSize}
      pageKey={pageKey}
      pageSizeOverride={pageSizeOverride}
      total={total}
      pendingUndo={overrides.pendingUndo}
    />,
    { fullHeight: !(editRow || creating) },
  )
}

type ListsRenderContext = {
  db: Database
  render: Parameters<typeof renderAdminPage>[0]
  session: AppContext['session']
}

async function renderListsError(
  context: ListsRenderContext,
  opts: {
    creating?: boolean
    editRow?: ListRow | null
    formValues?: Record<string, string>
    fieldErrors?: Record<string, string>
    formError?: string
    offset: number
    column: string
    direction: 'asc' | 'desc'
    filter?: string | undefined
    status?: string | undefined
    pageSize: number
  },
): Promise<Response> {
  let pageKey = PAGE_SIZE_KEYS.adminLists
  let pageSizeOverride = getPageSizeOverride(context.session, pageKey)
  let grid: AdminGridErrorState = {
    offset: opts.offset,
    sortColumn: opts.column,
    sortDirection: opts.direction,
    filter: opts.filter,
    status: opts.status,
    pageSize: opts.pageSize,
    pageKey,
    pageSizeOverride,
  }
  return renderGridFormError<ListRow>({
    render: context.render,
    activeItem: 'lists',
    loadRows: () =>
      loadGridData(context.db, {
        offset: opts.offset,
        column: opts.column,
        direction: opts.direction,
        filter: opts.filter,
        status: opts.status,
        pageSize: opts.pageSize,
      }),
    buildPage: (page) => (
      <AdminListsPage
        lists={page.rows}
        offset={page.offset}
        hasMore={page.hasMore}
        prevOffset={Math.max(0, page.offset - page.pageSize)}
        nextOffset={page.offset + page.pageSize}
        sortColumn={page.sortColumn}
        sortDirection={page.sortDirection}
        filter={page.filter}
        status={page.status}
        editRow={opts.editRow ?? null}
        creating={opts.creating ?? false}
        pageSize={page.pageSize}
        pageKey={page.pageKey}
        pageSizeOverride={page.pageSizeOverride}
        total={page.total ?? 0}
        formValues={page.formValues}
        fieldErrors={page.fieldErrors}
        formError={page.formError}
      />
    ),
    formValues: opts.formValues,
    fieldErrors: opts.fieldErrors,
    formError: opts.formError,
    fullHeight: !(opts.editRow || opts.creating),
    grid,
  })
}

export default createController(routes.admin.lists, {
  middleware: [requireAuth(), requireAdmin()],

  actions: {
    async index(context) {
      let pendingUndo = parsePendingListUndo(context.flashUntilRead.get(LISTS_UNDO_KEY))
      return renderListsIndex(context, { pendingUndo })
    },

    // The frame commits the PUT/DELETE action path (`/admin/lists/:id`) as its
    // address, so a reload GETs it. Open the grid's edit panel for a surviving
    // row; a deleted row falls back to the plain grid.
    async show(context) {
      return editPanelRedirect(routes.admin.lists.index.href(), context.params.id)
    },

    // GET twin for the restore frame action path (`/admin/lists/:id/restore`).
    async restoreResolve(context) {
      return renderListsIndex(context)
    },

    async create(context) {
      let db = context.db
      let formData = context.formData
      let effectivePageSize = getPageSize(
        context.session,
        LISTS_PAGE_LIMIT,
        PAGE_SIZE_KEYS.adminLists,
      )

      let rawValues = readFormFieldValues(LISTS_FORM_KEYS, formData)
      let parseResult = s.parseSafe(listsCreateSchema, formData)

      if (!parseResult.success) {
        return renderListsError(context, {
          creating: true,
          formValues: listFormValues(rawValues),
          fieldErrors: issuesToFieldErrors(parseResult.issues),
          offset: gridOffset(rawValues),
          column: gridSortColumn(rawValues, SORTABLE_FIELDS, 'updated_at'),
          direction: gridSortDirection(rawValues),
          filter: gridFilter(rawValues),
          status: gridStatus(rawValues),
          pageSize: effectivePageSize,
        })
      }
      let fields = parseResult.value

      let authIdentity = getAdminIdentity(context.auth)
      let row = await db.transaction(async (tx) => {
        let created = await tx.create(
          lists,
          {
            title: fields.title.trim(),
            description: fields.description.trim(),
            list: [],
          },
          { returnRow: true },
        )

        if (authIdentity) {
          await logAdminActionStrict(tx, {
            admin_user_id: authIdentity.id,
            admin_email: authIdentity.email,
            action_type: 'create',
            target_type: 'lists',
            target_id: created.id as number,
            details: { title: fields.title.trim() },
          })
        }

        return created
      })

      flashSuccess(context.session, 'Liste erstellt.')

      let redirectState = gridStateFromForm(rawValues)
      let params = gridStateToParams(redirectState)
      params.set('editing', String(row.id))
      return redirect(routes.admin.lists.index.href() + '?' + params.toString(), 303)
    },

    async update(context) {
      let db = context.db
      let formData = context.formData
      let effectivePageSize = getPageSize(
        context.session,
        LISTS_PAGE_LIMIT,
        PAGE_SIZE_KEYS.adminLists,
      )

      let id = parseId(context.params.id)
      if (id === undefined || id < 1) {
        flashError(context.session, 'Ungültige Listen-ID.')
        return redirect(listsGridUrl(formData), 303)
      }

      let existing = await findListRow(db, id)
      if (!existing) {
        flashError(context.session, 'Liste nicht gefunden.')
        return redirect(listsGridUrl(formData), 303)
      }

      let rawValues = readFormFieldValues(LISTS_FORM_KEYS, formData)
      let parseResult = s.parseSafe(listsUpdateSchema, formData)

      if (!parseResult.success) {
        return renderListsError(context, {
          editRow: existing,
          formValues: listFormValues(rawValues),
          fieldErrors: issuesToFieldErrors(parseResult.issues),
          offset: gridOffset(rawValues),
          column: gridSortColumn(rawValues, SORTABLE_FIELDS, 'updated_at'),
          direction: gridSortDirection(rawValues),
          filter: gridFilter(rawValues),
          status: gridStatus(rawValues),
          pageSize: effectivePageSize,
        })
      }
      let fields = parseResult.value

      let changes: Partial<TableRow<typeof lists>> = { title: fields.title.trim() }
      if (fields.description !== undefined) {
        changes.description = fields.description.trim()
      }

      let authIdentity = getAdminIdentity(context.auth)
      await db.transaction(async (tx) => {
        await tx.updateMany(lists, changes, { where: and({ id }, isNull('deleted_at')) })
        if (authIdentity) {
          await logAdminActionStrict(tx, {
            admin_user_id: authIdentity.id,
            admin_email: authIdentity.email,
            action_type: 'update',
            target_type: 'lists',
            target_id: id,
            details: { changes },
          })
        }
      })

      flashSuccess(context.session, 'Liste gespeichert.')

      let redirectState = gridStateFromForm(rawValues)
      let params = gridStateToParams(redirectState)
      let qs = params.toString()
      return redirect(routes.admin.lists.index.href() + (qs ? '?' + qs : ''), 303)
    },

    async destroy(context) {
      let db = context.db
      let formData = context.formData

      let id = parseId(context.params.id)
      if (id === undefined || id < 1) {
        flashError(context.session, 'Ungültige Listen-ID.')
        return redirect(listsGridUrl(formData), 303)
      }

      let existing = await db.findOne(lists, { where: and({ id }, isNull('deleted_at')) })
      if (!existing) {
        flashError(context.session, 'Liste nicht gefunden.')
        return redirect(listsGridUrl(formData), 303)
      }

      let authIdentity = getAdminIdentity(context.auth)
      try {
        let deleted = await db.transaction(async (tx) => {
          // The row stays in the table until the undo window expires, so a
          // retried delete or a later restore can use the same row identity.
          let removed = await tx.updateMany(
            lists,
            { deleted_at: Date.now() },
            { where: and({ id }, isNull('deleted_at')) },
          )
          if (removed.affectedRows === 0) return false
          if (authIdentity) {
            await logAdminActionStrict(tx, {
              admin_user_id: authIdentity.id,
              admin_email: authIdentity.email,
              action_type: 'destroy',
              target_type: 'lists',
              target_id: id,
            })
          }
          return true
        })
        if (!deleted) {
          flashError(context.session, 'Liste nicht gefunden.')
          return redirect(listsGridUrl(formData), 303)
        }
      } catch (err) {
        if (process.env.NODE_ENV !== 'test') {
          logEvent(context.logger, 'error', 'admin.list_delete_failed', {
            error: String(err),
            list_id: id,
          })
        }
        flashError(context.session, 'Löschen fehlgeschlagen. Bitte erneut versuchen.')
        return redirect(listsGridUrl(formData), 303)
      }

      // One-shot addressed state for the grid render the redirect lands on.
      context.flashUntilRead.set(LISTS_UNDO_KEY, {
        id,
        title: existing.title,
      } satisfies PendingListUndo)
      flashSuccess(context.session, 'Liste gelöscht.')

      // If the delete emptied the last page, step back to the new last page so
      // the follow-up GET does not land on an empty grid (same contract as the
      // messages grid).
      let rawValues = readFormFieldValues(LISTS_FORM_KEYS, formData)
      let pageSize = getPageSize(context.session, LISTS_PAGE_LIMIT, PAGE_SIZE_KEYS.adminLists)
      let total = await countLists(
        db,
        listsSearchPattern(gridFilter(rawValues)),
        gridStatus(rawValues),
      )
      let offset = gridOffset(rawValues)
      if (offset >= total) {
        offset = total > 0 ? Math.floor((total - 1) / pageSize) * pageSize : 0
      }
      return redirect(listsGridUrl(formData, offset), 303)
    },

    // -- POST /admin/lists/:id/restore -- Undo a soft-delete within the window --
    async restore(context) {
      let db = context.db
      let redirectState = gridStateFromFormData(context.formData)
      let redirectToGrid = (): Response => {
        let params = gridStateToParams(redirectState)
        let qs = params.toString()
        return redirect(routes.admin.lists.index.href() + (qs ? '?' + qs : ''), 303)
      }

      let id = parseId(context.params.id)
      if (id === undefined || id < 1) {
        flashError(context.session, 'Ungültige Listen-ID.')
        return redirectToGrid()
      }

      let existing = await db.findOne(lists, { where: { id } })
      if (!existing) {
        flashError(context.session, 'Liste nicht gefunden.')
        return redirectToGrid()
      }

      // Retrying a restore whose response was lost is a no-op success rather
      // than an error or a second audit entry.
      if (existing.deleted_at == null) {
        flashSuccess(context.session, 'Liste wiederhergestellt.')
        return redirectToGrid()
      }

      let authIdentity = getAdminIdentity(context.auth)
      await db.transaction(async (tx) => {
        let restored = await tx.updateMany(
          lists,
          { deleted_at: null },
          { where: and({ id }, notNull('deleted_at')) },
        )
        if (restored.affectedRows === 0) return
        if (authIdentity) {
          await logAdminActionStrict(tx, {
            admin_user_id: authIdentity.id,
            admin_email: authIdentity.email,
            action_type: 'restore',
            target_type: 'lists',
            target_id: id,
          })
        }
      })

      flashSuccess(context.session, 'Liste wiederhergestellt.')
      return redirectToGrid()
    },
  },
})
