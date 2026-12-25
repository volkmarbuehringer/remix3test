import { createController } from 'remix/router'
import type { FormSubmission } from 'remix/data-schema/experimental/form'
import {
  and,
  ilike,
  isNull,
  notNull,
  or,
  type Database,
  type SingleTableWhere,
} from 'remix/data-table'
import { redirect } from 'remix/response/redirect'

import { parseId } from '../../utils/ids.ts'
import { parseOffsetParam } from '../../utils/query-params.ts'
import { requireAuth } from '../../middleware/auth.ts'
import { requireAdmin } from '../../middleware/admin.ts'
import { routes } from '../../routes.ts'
import { clients } from '../../data/schema.ts'
import type { Client } from '../../data/schema.ts'
import { logAdminActionStrict } from '../../data/audit-log.ts'
import { getAdminIdentity } from '../../utils/context.ts'
import type { AppContext } from '../../types/context.ts'
import { renderAdminPage } from '../../ui/admin-layout.tsx'
import { ClientPage } from './page.tsx'
import { paginate } from '../../utils/pagination.ts'
import { parseSort } from '../../utils/sort-params.ts'
import { isConstraintViolation } from '../../utils/db-errors.ts'
import { getPageSize, getPageSizeOverride, PAGE_SIZE_KEYS } from '../../utils/get-page-size.ts'
import {
  gridFilter,
  gridOffset,
  gridSortColumn,
  gridSortDirection,
  gridStatus,
} from '../../utils/grid-params.ts'
import {
  gridStateFromURL,
  gridStateFromForm,
  gridStateFromFormData,
  gridStateToParams,
  editingRedirect,
} from '../../utils/grid-state.ts'
import { issuesToFieldErrors, readFormFieldValues } from '../../utils/schema-utils.ts'
import {
  CLIENT_FORM_KEYS,
  parseClientForm,
  parseClientFormSubmission,
  parseDate,
  parseDesiredClientStatus,
} from './form.ts'
import { clientStatusIsActive } from './client-status.ts'
import { renderGridFormError, type AdminGridErrorState } from '../../ui/admin-grid-error.tsx'
import { flashError, flashSuccess } from '../../utils/flash.ts'
import { CLIENT_UNDO_KEY, parsePendingClientUndo, type PendingClientUndo } from './undo-state.ts'

export { clientErrorMap } from './form.ts'

type Row = Client

const PAGE_SIZE = 15
const SORTABLE_FIELDS = ['id', 'name', 'email', 'role', 'status', 'registered'] as const

/** Whitelist the status tab value; anything else means "no status filter". */
function normalizeStatusFilter(
  status: string | null | undefined,
): 'active' | 'inactive' | undefined {
  return status === 'active' || status === 'inactive' ? status : undefined
}

/** Trim and escape LIKE wildcards so user text is matched literally. */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&')
}

/**
 * Builds the WHERE predicate from the separate status-tab (`status`) and
 * search-box (`filter`) params. `filter` is matched literally against name,
 * email, and (for numeric input) id, so a client named "Active" or "User 123"
 * is searchable instead of being interpreted as a status or id.
 */
function buildClientsFilterPredicate(
  filter?: string,
  status?: string,
): SingleTableWhere<typeof clients> | undefined {
  let conditions: SingleTableWhere<typeof clients>[] = []
  let statusFilter = normalizeStatusFilter(status)

  if (statusFilter === 'active') conditions.push({ status: 'Active' })
  if (statusFilter === 'inactive') conditions.push({ status: 'Inactive' })

  let query = filter?.trim()
  if (query) {
    let pattern = `%${escapeLikePattern(query)}%`
    let textMatch = or(ilike('name', pattern), ilike('email', pattern))
    let id = /^\d+$/.test(query) ? Number(query) : NaN
    conditions.push(Number.isSafeInteger(id) && id > 0 ? or(textMatch, { id }) : textMatch)
  }

  if (conditions.length === 0) return undefined
  if (conditions.length === 1) return conditions[0]!
  return and(...conditions)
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
): Promise<{ rows: Row[]; hasMore: boolean; total: number }> {
  let pageNum = Math.floor(opts.offset / opts.pageSize) + 1
  let filterPredicate = buildClientsFilterPredicate(opts.filter, opts.status)
  let where = filterPredicate ? and(isNull('deleted_at'), filterPredicate) : isNull('deleted_at')
  let { items: page, hasMore } = await paginate<Row>(db, clients, {
    pageSize: opts.pageSize,
    page: pageNum,
    orderBy: [[opts.column, opts.direction]],
    where,
  })
  let total = await db.count(clients, { where })

  return { rows: page, hasMore, total }
}

type ClientsRenderContext = {
  db: Database
  render: Parameters<typeof renderAdminPage>[0]
  session: AppContext['session']
}

async function renderClientsError(
  context: ClientsRenderContext,
  opts: {
    creating?: boolean
    editRow?: Row | null
    formValues?: Record<string, string>
    fieldErrors?: Record<string, string>
    formError?: string
    submission?: FormSubmission
    offset: number
    column: string
    direction: 'asc' | 'desc'
    filter?: string | undefined
    status?: string | undefined
    pageSize: number
  },
): Promise<Response> {
  let pageKey = PAGE_SIZE_KEYS.adminClients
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
  return renderGridFormError<Row>({
    render: context.render,
    activeItem: 'clients',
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
      <ClientPage
        rows={page.rows}
        offset={page.offset}
        hasMore={page.hasMore}
        total={page.total}
        sortColumn={page.sortColumn}
        sortDirection={page.sortDirection}
        filter={page.filter}
        status={page.status}
        editRow={opts.editRow ?? null}
        creating={opts.creating ?? false}
        pageSize={page.pageSize}
        pageKey={page.pageKey}
        pageSizeOverride={page.pageSizeOverride}
        formValues={page.formValues}
        fieldErrors={page.fieldErrors}
        formError={page.formError}
        submission={page.submission}
      />
    ),
    formValues: opts.formValues,
    fieldErrors: opts.fieldErrors,
    formError: opts.formError,
    submission: opts.submission,
    fullHeight: !(opts.editRow || opts.creating),
    grid,
  })
}

type ClientsIndexContext = Pick<AppContext, 'db' | 'render' | 'session' | 'url'>

/**
 * Shared renderer for the clients grid. Reads the grid state (offset, sort,
 * order, filter) from the request URL. Used by the index action and by the
 * frame action-path resolvers, which re-render the grid when a stale frame
 * reload GETs a POST/PUT/DELETE-only path.
 */
async function renderClientsIndex(
  context: ClientsIndexContext,
  overrides: {
    editingId?: number | null
    creating?: boolean
    pendingUndo?: PendingClientUndo | undefined
  } = {},
): Promise<Response> {
  let pageKey = PAGE_SIZE_KEYS.adminClients
  let effectivePageSize = getPageSize(context.session, PAGE_SIZE, pageKey)
  let pageSizeOverride = getPageSizeOverride(context.session, pageKey)
  let offset = parseOffsetParam(context.url.searchParams.get('offset'))
  let filter = context.url.searchParams.get('filter') || undefined
  let status = normalizeStatusFilter(context.url.searchParams.get('status'))

  let { column, direction } = parseSort(context.url, {
    allowedColumns: SORTABLE_FIELDS,
    defaultColumn: 'registered',
    defaultDirection: 'desc',
  })

  let { rows, hasMore, total } = await loadGridData(context.db, {
    offset,
    column,
    direction: direction as 'asc' | 'desc',
    filter,
    status,
    pageSize: effectivePageSize,
  })

  let editingRowId =
    overrides.editingId !== undefined
      ? overrides.editingId
      : parseId(context.url.searchParams.get('editing'))
  let editRow: Row | null = null
  if (editingRowId && editingRowId > 0) {
    editRow = (await context.db.findOne(clients, {
      where: and({ id: editingRowId }, isNull('deleted_at')),
    })) as Row | null
  }

  let creating =
    overrides.creating !== undefined
      ? overrides.creating
      : context.url.searchParams.get('creating') === 'true'

  return renderAdminPage(
    context.render,
    'clients',
    <ClientPage
      rows={rows}
      offset={offset}
      hasMore={hasMore}
      total={total}
      sortColumn={column}
      sortDirection={direction as 'asc' | 'desc'}
      filter={filter}
      status={status}
      editRow={editRow}
      creating={creating}
      pageSize={effectivePageSize}
      pageKey={pageKey}
      pageSizeOverride={pageSizeOverride}
      pendingUndo={overrides.pendingUndo}
    />,
    { fullHeight: !(editRow || creating) },
  )
}

export default createController(routes.admin.clients, {
  middleware: [requireAuth(), requireAdmin()],

  actions: {
    // -- GET /admin/clients -- Render main page --
    async index(context) {
      let pendingUndo = parsePendingClientUndo(context.flashUntilRead.get(CLIENT_UNDO_KEY))
      return renderClientsIndex(context, { pendingUndo })
    },

    // -- GET /admin/clients/:id -- Resolve the PUT/DELETE form action path --
    // The frame commits the form action path as its src; a later reload GETs
    // it. Render the edit panel while the row exists, and the grid after a
    // delete or for a stale id, instead of returning 404.
    async show(context) {
      let rowId = parseId(context.params.id)
      return renderClientsIndex(context, {
        editingId: rowId ?? null,
        creating: false,
      })
    },

    // -- GET /admin/clients/edit/:rowId -- Redirect to inline edit via ?editing= --
    async edit(context) {
      let rowId = parseId(context.params.rowId)
      if (rowId === undefined || rowId < 1) {
        return new Response('Invalid row ID', { status: 400 })
      }

      return editingRedirect(
        routes.admin.clients.index.href(),
        rowId,
        gridStateFromURL(context.url),
        302,
      )
    },

    // -- PUT /admin/clients/:id -- Update a client row --
    async update(context) {
      let db = context.db
      let formData = context.formData
      let effectivePageSize = getPageSize(context.session, PAGE_SIZE, PAGE_SIZE_KEYS.adminClients)

      let rawValues = readFormFieldValues(CLIENT_FORM_KEYS, formData)

      let id = parseId(context.params.id)
      if (id === undefined || id < 1) {
        flashError(context.session, 'Ungültige Kunden-ID.')
        return editingRedirect(
          routes.admin.clients.index.href(),
          null,
          gridStateFromForm(rawValues),
          303,
        )
      }

      let parsed = parseClientFormSubmission(formData)

      if (!parsed.success) {
        let existing = (await db.findOne(clients, {
          where: and({ id }, isNull('deleted_at')),
        })) as Row | null
        if (!existing) {
          flashError(context.session, 'Kunde nicht gefunden.')
          return editingRedirect(
            routes.admin.clients.index.href(),
            null,
            gridStateFromForm(rawValues),
            303,
          )
        }

        return renderClientsError(context, {
          editRow: existing,
          submission: parsed,
          offset: gridOffset(rawValues),
          column: gridSortColumn(rawValues, SORTABLE_FIELDS, 'registered'),
          direction: gridSortDirection(rawValues, 'desc'),
          filter: gridFilter(rawValues),
          status: normalizeStatusFilter(gridStatus(rawValues)),
          pageSize: effectivePageSize,
        })
      }

      let fields = parsed.value
      let changes: Record<string, string | number> = {
        name: fields.name,
        email: fields.email,
      }
      if (fields.role !== undefined) changes.role = fields.role
      if (fields.status !== undefined) changes.status = fields.status
      let registered = parseDate(fields.registered)
      if (registered !== undefined) changes.registered = registered

      let authIdentity = getAdminIdentity(context.auth)
      let updated = await db.transaction(async (tx) => {
        let result = await tx.updateMany(clients, changes, {
          where: and({ id }, isNull('deleted_at')),
        })
        if (result.affectedRows === 0) return false
        if (authIdentity) {
          await logAdminActionStrict(tx, {
            admin_user_id: authIdentity.id,
            admin_email: authIdentity.email,
            action_type: 'update',
            target_type: 'clients',
            target_id: id,
            details: { changes },
          })
        }
        return true
      })
      if (!updated) {
        flashError(context.session, 'Kunde nicht gefunden.')
        return editingRedirect(
          routes.admin.clients.index.href(),
          null,
          gridStateFromForm(rawValues),
          303,
        )
      }

      flashSuccess(context.session, 'Kunde gespeichert.')
      return editingRedirect(
        routes.admin.clients.index.href(),
        id,
        gridStateFromForm(rawValues),
        303,
      )
    },

    // -- DELETE /admin/clients/:id -- Soft-delete a row (server-confirmed undo) --
    async destroy(context) {
      let db = context.db
      let formData = context.formData
      let redirectState = gridStateFromForm(readFormFieldValues(CLIENT_FORM_KEYS, formData))

      let id = parseId(context.params.id)
      if (id === undefined || id < 1) {
        flashError(context.session, 'Ungültige Kunden-ID.')
        return editingRedirect(routes.admin.clients.index.href(), null, redirectState, 303)
      }

      let existing = (await db.findOne(clients, {
        where: and({ id }, isNull('deleted_at')),
      })) as Row | null
      if (!existing) {
        flashError(context.session, 'Kunde nicht gefunden.')
        return editingRedirect(routes.admin.clients.index.href(), null, redirectState, 303)
      }

      let authIdentity = getAdminIdentity(context.auth)
      try {
        let deleted = await db.transaction(async (tx) => {
          // The row stays in the table until the undo window expires, so a
          // retried delete or a later restore can use the same row identity.
          let removed = await tx.updateMany(
            clients,
            { deleted_at: Date.now() },
            { where: and({ id }, isNull('deleted_at')) },
          )
          if (removed.affectedRows === 0) return false
          if (authIdentity) {
            await logAdminActionStrict(tx, {
              admin_user_id: authIdentity.id,
              admin_email: authIdentity.email,
              action_type: 'destroy',
              target_type: 'clients',
              target_id: id,
            })
          }
          return true
        })
        if (!deleted) {
          flashError(context.session, 'Kunde nicht gefunden.')
          return editingRedirect(routes.admin.clients.index.href(), null, redirectState, 303)
        }
      } catch (error) {
        let message = isConstraintViolation(error)
          ? 'Kunde kann nicht gelöscht werden: abhängige Datensätze vorhanden.'
          : 'Löschen fehlgeschlagen. Bitte erneut versuchen.'
        flashError(context.session, message)
        return editingRedirect(routes.admin.clients.index.href(), null, redirectState, 303)
      }

      // One-shot addressed state for the grid render the redirect lands on.
      context.flashUntilRead.set(CLIENT_UNDO_KEY, {
        id,
        name: existing.name,
      } satisfies PendingClientUndo)
      flashSuccess(context.session, 'Kunde gelöscht.')
      return editingRedirect(routes.admin.clients.index.href(), null, redirectState, 303)
    },

    // -- POST /admin/clients/:id/restore -- Undo a soft-delete within the window --
    async restore(context) {
      let db = context.db
      let redirectState = gridStateFromFormData(context.formData)
      let redirectToGrid = (): Response => {
        let params = gridStateToParams(redirectState)
        let qs = params.toString()
        return redirect(routes.admin.clients.index.href() + (qs ? '?' + qs : ''), 303)
      }

      let id = parseId(context.params.id)
      if (id === undefined || id < 1) {
        flashError(context.session, 'Ungültige Kunden-ID.')
        return redirectToGrid()
      }

      let existing = (await db.findOne(clients, { where: { id } })) as Row | null
      if (!existing) {
        flashError(context.session, 'Kunde nicht gefunden.')
        return redirectToGrid()
      }

      // Retrying a restore whose response was lost is a no-op success rather
      // than an error or a second audit entry.
      if (existing.deleted_at == null) {
        flashSuccess(context.session, 'Kunde wiederhergestellt.')
        return redirectToGrid()
      }

      let authIdentity = getAdminIdentity(context.auth)
      await db.transaction(async (tx) => {
        let restored = await tx.updateMany(
          clients,
          { deleted_at: null },
          { where: and({ id }, notNull('deleted_at')) },
        )
        if (restored.affectedRows === 0) return
        if (authIdentity) {
          await logAdminActionStrict(tx, {
            admin_user_id: authIdentity.id,
            admin_email: authIdentity.email,
            action_type: 'restore',
            target_type: 'clients',
            target_id: id,
          })
        }
      })

      flashSuccess(context.session, 'Kunde wiederhergestellt.')
      return redirectToGrid()
    },

    // -- GET /admin/clients/:id/restore -- Resolve the restore action path --
    async restoreResolve(context) {
      return renderClientsIndex(context)
    },

    // -- POST /admin/clients/:id/toggle-status -- Toggle a client's status --
    async toggleStatus(context) {
      let db = context.db
      let id = parseId(context.params.id)

      let params = gridStateToParams(gridStateFromFormData(context.formData))
      let baseUrl = routes.admin.clients.index.href()

      let fail = (message: string): Response => {
        flashError(context.session, message)
        let qs = params.toString()
        return redirect(baseUrl + (qs ? '?' + qs : ''), 303)
      }

      let hasDesiredStatus = context.formData.has('desired_status')
      let desiredStatus = parseDesiredClientStatus(context.formData.get('desired_status'))
      if (hasDesiredStatus && desiredStatus === undefined) {
        return fail('Ungültiger Status.')
      }

      if (id === undefined || id < 1) {
        return fail('Ungültige Kunden-ID.')
      }

      let existing = await db.findOne(clients, {
        where: and({ id }, isNull('deleted_at')),
      })
      if (!existing) {
        return fail('Kunde nicht gefunden.')
      }

      let client = existing as Client
      // The row form submits the state its button promises, so a retried POST
      // after a lost response is a no-op instead of flipping the row back.
      let newStatus = desiredStatus ?? (clientStatusIsActive(client.status) ? 'Inactive' : 'Active')
      if (client.status !== newStatus) {
        let authIdentity = getAdminIdentity(context.auth)
        await db.transaction(async (tx) => {
          await tx.updateMany(
            clients,
            { status: newStatus },
            { where: and({ id }, isNull('deleted_at')) },
          )
          if (authIdentity) {
            await logAdminActionStrict(tx, {
              admin_user_id: authIdentity.id,
              admin_email: authIdentity.email,
              action_type: 'update',
              target_type: 'clients',
              target_id: id,
              details: { status: newStatus },
            })
          }
        })
      }

      flashSuccess(
        context.session,
        newStatus === 'Active' ? 'Kunde aktiviert.' : 'Kunde deaktiviert.',
      )
      let qs = params.toString()
      return redirect(baseUrl + (qs ? '?' + qs : ''), 303)
    },

    // -- GET /admin/clients/:id/toggle-status -- Resolve the toggle action path --
    // The frame commits the POST toggle action path as its src; a stale reload
    // GETs it. Render the grid instead of returning 405.
    async toggleStatusResolve(context) {
      return renderClientsIndex(context)
    },

    // -- POST /admin/clients -- Create a new client row --
    async create(context) {
      let db = context.db
      let formData = context.formData
      let effectivePageSize = getPageSize(context.session, PAGE_SIZE, PAGE_SIZE_KEYS.adminClients)

      let rawValues = readFormFieldValues(CLIENT_FORM_KEYS, formData)
      let parsed = parseClientForm(formData)

      if (!parsed.success) {
        return renderClientsError(context, {
          creating: true,
          formValues: rawValues,
          fieldErrors: issuesToFieldErrors(parsed.issues),
          offset: gridOffset(rawValues),
          column: gridSortColumn(rawValues, SORTABLE_FIELDS, 'registered'),
          direction: gridSortDirection(rawValues, 'desc'),
          filter: gridFilter(rawValues),
          status: normalizeStatusFilter(gridStatus(rawValues)),
          pageSize: effectivePageSize,
        })
      }

      let fields = parsed.value
      let authIdentity = getAdminIdentity(context.auth)
      let row = await db.transaction(async (tx) => {
        let created = await tx.create(
          clients,
          {
            name: fields.name,
            email: fields.email,
            role: fields.role ?? 'Viewer',
            status: fields.status ?? 'Active',
            registered: parseDate(fields.registered) ?? Date.now(),
          },
          { returnRow: true },
        )

        if (authIdentity) {
          await logAdminActionStrict(tx, {
            admin_user_id: authIdentity.id,
            admin_email: authIdentity.email,
            action_type: 'create',
            target_type: 'clients',
            target_id: created.id as number,
            details: {
              name: (created as Row).name,
              email: (created as Row).email,
              role: (created as Row).role,
              status: (created as Row).status,
            },
          })
        }

        return created
      })

      flashSuccess(context.session, 'Kunde angelegt.')
      let redirectState = gridStateFromForm(rawValues)
      let params = gridStateToParams(redirectState)
      params.set('editing', String(row.id))
      let qs = params.toString()
      return redirect(routes.admin.clients.index.href() + (qs ? '?' + qs : ''), 303)
    },
  },
})
