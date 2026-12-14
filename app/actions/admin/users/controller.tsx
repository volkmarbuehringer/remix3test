import { type Database, type TableRow } from 'remix/data-table'
import * as s from 'remix/data-schema'
import * as f from 'remix/data-schema/form-data'
import { email, minLength } from 'remix/data-schema/checks'
import { createController } from 'remix/router'
import { redirect } from 'remix/response/redirect'

import { parseId } from '../../../utils/ids.ts'
import { parseOffsetParam } from '../../../utils/query-params.ts'
import { logAdminActionStrict } from '../../../data/audit-log.ts'
import { setUserPassword } from '../../../data/user-credentials.ts'
import {
  USERS_SORTABLE_FIELDS,
  loadUsersPage,
  parseUsersQuery,
  setUserDisabled,
  toSafeUser,
  type SafeUser,
} from '../../../data/admin-users.ts'
import { apiTokens, users } from '../../../data/schema.ts'
import type { User } from '../../../data/schema.ts'
import { requireAuth } from '../../../middleware/auth.ts'
import { requireAdmin } from '../../../middleware/admin.ts'
import { routes } from '../../../routes.ts'
import type { AppContext } from '../../../types/context.ts'
import { getAdminIdentity } from '../../../utils/context.ts'
import {
  gridFilter,
  gridOffset,
  gridSortColumn,
  gridSortDirection,
} from '../../../utils/grid-params.ts'
import {
  editPanelRedirect,
  gridStateFromForm,
  gridStateFromFormData,
  gridStateToParams,
} from '../../../utils/grid-state.ts'
import {
  issuesToFieldErrors,
  readFormFieldValues,
  trimmedText,
} from '../../../utils/schema-utils.ts'
import { validatePasswordComplexity } from '../../../utils/password-complexity.ts'
import { parseUserStatus, type UserStatus } from '../../../utils/user-status.ts'
import { renderAdminPage } from '../../../ui/admin-layout.tsx'
import { renderGridFormError, type AdminGridErrorState } from '../../../ui/admin-grid-error.tsx'
import { AdminUsersPage } from '../../../ui/admin-users-page.tsx'
import { hashPassword } from '../../../utils/password-hash.ts'
import { sendAccountDeletionEmail } from '../../../utils/send-email.ts'

import { getPageSize, getPageSizeOverride, PAGE_SIZE_KEYS } from '../../../utils/get-page-size.ts'
import { flashError } from '../../../utils/flash.ts'
import { logEvent } from '../../../utils/log-event.ts'

const USERS_PAGE_SIZE = 15

const USERS_FORM_KEYS = [
  'name',
  'email',
  'role',
  'password',
  'disabled',
  '_offset',
  '_sort',
  '_order',
  '_filter',
  '_status',
] as const

const userCreateSchema = f.object({
  name: f.field(s.defaulted(trimmedText(), '').pipe(minLength(1))),
  email: f.field(s.defaulted(trimmedText(), '').pipe(email())),
  role: f.field(s.defaulted(s.string(), '')),
  password: f.field(s.defaulted(s.string(), '')),
  _offset: f.field(s.defaulted(s.string(), '')),
  _sort: f.field(s.defaulted(s.string(), '')),
  _order: f.field(s.defaulted(s.string(), '')),
  _filter: f.field(s.defaulted(s.string(), '')),
})

const userUpdateSchema = f.object({
  name: f.field(s.defaulted(trimmedText(), '').pipe(minLength(1))),
  email: f.field(s.defaulted(trimmedText(), '').pipe(email())),
  role: f.field(s.defaulted(s.string(), '')),
  password: f.field(s.defaulted(s.string(), '')),
  disabled: f.field(s.defaulted(s.string(), '')),
  _offset: f.field(s.defaulted(s.string(), '')),
  _sort: f.field(s.defaulted(s.string(), '')),
  _order: f.field(s.defaulted(s.string(), '')),
  _filter: f.field(s.defaulted(s.string(), '')),
})

// ── Helpers ──

/** Strips sensitive/private fields before passing form values to the UI. Password
 *  is never echoed back into the DOM; grid-state keys are passed as separate props. */
function userFormValues(raw: Record<string, string>): Record<string, string> {
  return {
    name: raw.name ?? '',
    email: raw.email ?? '',
    role: raw.role ?? '',
    disabled: raw.disabled ?? '',
  }
}

function buildEditRowFromRaw(id: number, raw: Record<string, string>): SafeUser {
  return {
    id,
    email: raw.email ?? '',
    name: raw.name ?? '',
    role: raw.role === 'admin' ? 'admin' : 'customer',
    email_verified: 0,
    disabled_at: raw.disabled === 'true' ? Date.now() : null,
    created_at: 0,
    updated_at: 0,
  }
}

/**
 * Returns a reason the given user cannot be disabled, or null if allowed.
 * An admin may not disable their own account (no way to undo the lockout)
 * nor the last remaining admin account — mirroring the destroy guards.
 */
async function disableGuardReason(
  db: Database,
  user: User,
  authIdentity: { id: number; email: string } | undefined,
): Promise<string | null> {
  if (authIdentity && user.id === authIdentity.id) {
    return 'Das eigene Konto kann nicht deaktiviert werden.'
  }
  if (user.role === 'admin') {
    let adminCount = await db.count(users, { where: { role: 'admin' } })
    if (adminCount <= 1) {
      return 'Das letzte Admin-Konto kann nicht deaktiviert werden.'
    }
  }
  return null
}

/** The desired state submitted by the row toggle; absent on stale pre-deploy forms. */
function parseDesiredDisabled(value: unknown): boolean | undefined {
  return value === 'true' ? true : value === 'false' ? false : undefined
}

/** Minimal structural view of the action context that this render adapter needs. */
type UsersRenderContext = {
  db: Database
  render: Parameters<typeof renderAdminPage>[0]
  session: AppContext['session']
  auth: AppContext['auth']
}

/**
 * True for a rendered page interaction: a browser document/native-form
 * navigation or a frame subrequest. Both must receive the HTML page/fragment —
 * a JSON guard failure in a frame is a non-HTML 4xx, which the frame resolver
 * cannot mount and replaces with the generic recovery card. API and bare
 * `fetch()` callers usually send a wildcard or `application/json` Accept and
 * keep receiving JSON failures.
 */
function isPageRequest(request: Request): boolean {
  if (request.headers.get('X-Remix-Frame') === 'true') return true
  if (request.headers.get('Sec-Fetch-Mode') === 'navigate') return true
  let accept = request.headers.get('Accept')?.toLowerCase() ?? ''
  return accept.includes('text/html') || accept.includes('application/xhtml+xml')
}

/** PRG back to the grid, preserving its sort/filter/status state. */
function redirectToUsersGrid(formData: FormData): Response {
  let params = gridStateToParams(gridStateFromFormData(formData))
  let qs = params.toString()
  return redirect(routes.admin.users.index.href() + (qs ? '?' + qs : ''), 303)
}

/**
 * Re-render the full admin page with a validation error (Pattern 1 direct re-render).
 *
 * A thin per-page adapter: the shared `renderGridFormError` loads the grid rows and
 * returns the fragment at status 400 (with the inline errors and preserved values)
 * rather than an error card. This adapter only binds the users-specific page
 * component and the create/edit distinction.
 */
async function renderUsersError(
  context: UsersRenderContext,
  opts: {
    creating?: boolean
    editRow?: SafeUser | null
    formValues?: Record<string, string>
    fieldErrors?: Record<string, string>
    formError?: string
    offset: number
    column: string
    direction: 'asc' | 'desc'
    filter?: string | undefined
    status?: UserStatus | undefined
    pageSize: number
    responseStatus?: number | undefined
  },
): Promise<Response> {
  let pageKey = PAGE_SIZE_KEYS.adminUsers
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
  // The raw edit row is built from the submitted fields (so the form keeps the
  // user's input), but the metadata line must show persisted values — building
  // it from the raw row would render 1970 dates and a bogus "unverified" badge.
  let editRow = opts.editRow ?? null
  let currentUserId = getAdminIdentity(context.auth)?.id ?? null
  if (editRow) {
    let stored = (await context.db.findOne(users, { where: { id: editRow.id } })) as
      | User
      | undefined
    if (stored) {
      editRow = {
        ...editRow,
        email_verified: stored.email_verified,
        created_at: stored.created_at,
        updated_at: stored.updated_at,
      }
    }
  }
  return renderGridFormError<SafeUser>({
    render: context.render,
    activeItem: 'users',
    loadRows: () =>
      loadUsersPage(context.db, {
        offset: opts.offset,
        column: opts.column,
        direction: opts.direction,
        filter: opts.filter,
        status: opts.status,
        pageSize: opts.pageSize,
      }),
    buildPage: (page) => (
      <AdminUsersPage
        rows={page.rows}
        offset={page.offset}
        hasMore={page.hasMore}
        total={page.total}
        prevOffset={Math.max(0, page.offset - page.pageSize)}
        nextOffset={page.offset + page.pageSize}
        sortColumn={page.sortColumn}
        sortDirection={page.sortDirection}
        filter={page.filter}
        status={parseUserStatus(page.status)}
        currentUserId={currentUserId}
        editRow={editRow}
        creating={opts.creating ?? false}
        pageSize={page.pageSize}
        pageKey={page.pageKey}
        pageSizeOverride={page.pageSizeOverride}
        formValues={page.formValues}
        fieldErrors={page.fieldErrors}
        formError={page.formError}
      />
    ),
    formValues: opts.formValues,
    fieldErrors: opts.fieldErrors,
    formError: opts.formError,
    fullHeight: !(editRow || opts.creating),
    grid,
    status: opts.responseStatus,
  })
}

/**
 * Shared renderer for the users grid. Reads the grid state (offset, sort,
 * order, filter) from the request URL. Used by the index action and by the
 * frame action-path resolver, which re-renders the grid when a stale frame
 * reload GETs the POST toggle path.
 */
export async function renderUsersIndex(
  context: Pick<AppContext, 'db' | 'render' | 'session' | 'url' | 'auth'>,
): Promise<Response> {
  let pageKey = PAGE_SIZE_KEYS.adminUsers
  let effectivePageSize = getPageSize(context.session, USERS_PAGE_SIZE, pageKey)
  let pageSizeOverride = getPageSizeOverride(context.session, pageKey)
  // `offset=Infinity`/`1e21` would otherwise reach the SQL OFFSET and 500 the
  // page; parseOffsetParam keeps the value inside the safe-integer range.
  let offset = parseOffsetParam(context.url.searchParams.get('offset'))
  let { filter, status, column, direction } = parseUsersQuery(context.url)

  let { rows, hasMore, total } = await loadUsersPage(context.db, {
    offset,
    column,
    direction,
    filter,
    status,
    pageSize: effectivePageSize,
  })

  let editingRowId = parseId(context.url.searchParams.get('editing'))
  let editRow: SafeUser | null = null
  if (editingRowId !== undefined && editingRowId > 0) {
    let found = await context.db.findOne(users, { where: { id: editingRowId } })
    if (found) editRow = toSafeUser(found as User)
  }

  let creating = context.url.searchParams.get('creating') === 'true'

  return renderAdminPage(
    context.render,
    'users',
    <AdminUsersPage
      rows={rows}
      offset={offset}
      hasMore={hasMore}
      total={total}
      prevOffset={Math.max(0, offset - effectivePageSize)}
      nextOffset={offset + effectivePageSize}
      sortColumn={column}
      sortDirection={direction}
      filter={filter}
      status={status}
      currentUserId={getAdminIdentity(context.auth)?.id ?? null}
      editRow={editRow}
      creating={creating}
      pageSize={effectivePageSize}
      pageKey={pageKey}
      pageSizeOverride={pageSizeOverride}
    />,
    { fullHeight: !(editRow || creating) },
  )
}

export default createController(routes.admin.users, {
  middleware: [requireAuth(), requireAdmin()],

  actions: {
    async index(context) {
      return renderUsersIndex(context)
    },

    // The frame commits the PUT/DELETE action path (`/admin/users/:id`) as its
    // address; a reload must not fall through to the router 404. Both verbs
    // share the path, so render the grid's edit panel when the row still exists
    // and the plain grid after a delete (no matching row).
    async show(context) {
      return editPanelRedirect(routes.admin.users.index.href(), context.params.id)
    },

    // The frame commits the POST toggle action path as its src after a
    // submission, and a later reload (e.g. the agent-events workflow-finish
    // reload) GETs that path. Render the users grid so a stale GET resolves
    // instead of a 405 (see admin chatlog/messages destroyResolve).
    async toggleDisabledResolve(context) {
      return renderUsersIndex(context)
    },

    async create(context) {
      let db = context.db
      let formData = context.formData
      let effectivePageSize = getPageSize(
        context.session,
        USERS_PAGE_SIZE,
        PAGE_SIZE_KEYS.adminUsers,
      )

      let rawValues = readFormFieldValues(USERS_FORM_KEYS, formData)
      let parseResult = s.parseSafe(userCreateSchema, formData)

      if (!parseResult.success) {
        return renderUsersError(context, {
          creating: true,
          formValues: userFormValues(rawValues),
          fieldErrors: issuesToFieldErrors(parseResult.issues),
          offset: gridOffset(rawValues),
          column: gridSortColumn(rawValues, USERS_SORTABLE_FIELDS, 'name'),
          direction: gridSortDirection(rawValues),
          filter: gridFilter(rawValues),
          status: parseUserStatus(rawValues._status),
          pageSize: effectivePageSize,
        })
      }
      let fields = parseResult.value

      if (!fields.password) {
        return renderUsersError(context, {
          creating: true,
          formValues: userFormValues(rawValues),
          fieldErrors: { password: 'Passwort ist erforderlich.' },
          offset: gridOffset(rawValues),
          column: gridSortColumn(rawValues, USERS_SORTABLE_FIELDS, 'name'),
          direction: gridSortDirection(rawValues),
          filter: gridFilter(rawValues),
          status: parseUserStatus(rawValues._status),
          pageSize: effectivePageSize,
        })
      }
      let complexityError = validatePasswordComplexity(fields.password)
      if (complexityError) {
        return renderUsersError(context, {
          creating: true,
          formValues: userFormValues(rawValues),
          fieldErrors: { password: complexityError },
          offset: gridOffset(rawValues),
          column: gridSortColumn(rawValues, USERS_SORTABLE_FIELDS, 'name'),
          direction: gridSortDirection(rawValues),
          filter: gridFilter(rawValues),
          status: parseUserStatus(rawValues._status),
          pageSize: effectivePageSize,
        })
      }

      let existing = await db.findOne(users, {
        where: { email: fields.email.trim().toLowerCase() },
      })
      if (existing) {
        return renderUsersError(context, {
          creating: true,
          formValues: userFormValues(rawValues),
          fieldErrors: { email: 'E-Mail existiert bereits.' },
          offset: gridOffset(rawValues),
          column: gridSortColumn(rawValues, USERS_SORTABLE_FIELDS, 'name'),
          direction: gridSortDirection(rawValues),
          filter: gridFilter(rawValues),
          status: parseUserStatus(rawValues._status),
          pageSize: effectivePageSize,
        })
      }

      let passwordHash = await hashPassword(fields.password)
      let role = fields.role === 'admin' ? 'admin' : 'customer'
      let authIdentity = getAdminIdentity(context.auth)

      let row = await db.transaction(async (tx) => {
        let created = await tx.create(
          users,
          {
            name: fields.name.trim(),
            email: fields.email.trim().toLowerCase(),
            password_hash: passwordHash,
            role,
            token_version: 1,
          },
          { returnRow: true },
        )

        if (authIdentity) {
          await logAdminActionStrict(tx, {
            admin_user_id: authIdentity.id,
            admin_email: authIdentity.email,
            action_type: 'create',
            target_type: 'users',
            target_id: created.id as number,
            details: { name: fields.name.trim(), email: fields.email.trim().toLowerCase(), role },
          })
        }

        return created
      })

      let redirectState = gridStateFromForm(rawValues)
      let params = gridStateToParams(redirectState)
      params.set('editing', String(row.id))
      let baseUrl = routes.admin.users.index.href()
      return redirect(baseUrl + '?' + params.toString(), 303)
    },

    async update(context) {
      let db = context.db
      let formData = context.formData
      let effectivePageSize = getPageSize(
        context.session,
        USERS_PAGE_SIZE,
        PAGE_SIZE_KEYS.adminUsers,
      )

      let id = parseId(context.params.id)
      if (id === undefined || id < 1) {
        if (!isPageRequest(context.request)) {
          return context.json({ ok: false, error: 'Invalid id' }, { status: 400 })
        }
        flashError(context.session, 'Ungültige ID.')
        return redirectToUsersGrid(formData)
      }

      let existingUser = (await db.findOne(users, { where: { id } })) as User | undefined
      if (!existingUser) {
        if (!isPageRequest(context.request)) {
          return context.json({ ok: false, error: 'User not found' }, { status: 404 })
        }
        flashError(context.session, 'Benutzer nicht gefunden.')
        return redirectToUsersGrid(formData)
      }

      let rawValues = readFormFieldValues(USERS_FORM_KEYS, formData)
      let parseResult = s.parseSafe(userUpdateSchema, formData)

      if (!parseResult.success) {
        return renderUsersError(context, {
          editRow: buildEditRowFromRaw(id, rawValues),
          formValues: userFormValues(rawValues),
          fieldErrors: issuesToFieldErrors(parseResult.issues),
          offset: gridOffset(rawValues),
          column: gridSortColumn(rawValues, USERS_SORTABLE_FIELDS, 'name'),
          direction: gridSortDirection(rawValues),
          filter: gridFilter(rawValues),
          status: parseUserStatus(rawValues._status),
          pageSize: effectivePageSize,
        })
      }
      let fields = parseResult.value

      if (fields.email) {
        let existing = await db.findOne(users, {
          where: { email: fields.email.trim().toLowerCase() },
        })
        if (existing && existing.id !== id) {
          return renderUsersError(context, {
            editRow: buildEditRowFromRaw(id, rawValues),
            formValues: userFormValues(rawValues),
            fieldErrors: { email: 'E-Mail existiert bereits.' },
            offset: gridOffset(rawValues),
            column: gridSortColumn(rawValues, USERS_SORTABLE_FIELDS, 'name'),
            direction: gridSortDirection(rawValues),
            filter: gridFilter(rawValues),
            status: parseUserStatus(rawValues._status),
            pageSize: effectivePageSize,
          })
        }
      }

      if (fields.password) {
        let complexityError = validatePasswordComplexity(fields.password)
        if (complexityError) {
          return renderUsersError(context, {
            editRow: buildEditRowFromRaw(id, rawValues),
            formValues: userFormValues(rawValues),
            fieldErrors: { password: complexityError },
            offset: gridOffset(rawValues),
            column: gridSortColumn(rawValues, USERS_SORTABLE_FIELDS, 'name'),
            direction: gridSortDirection(rawValues),
            filter: gridFilter(rawValues),
            status: parseUserStatus(rawValues._status),
            pageSize: effectivePageSize,
          })
        }
      }

      // Guard self-disable / last-admin-disable (mirrors the destroy guards).
      if (fields.disabled === 'true') {
        let currentUser = (await db.find(users, id)) as User | undefined
        if (currentUser && currentUser.disabled_at == null) {
          let reason = await disableGuardReason(db, currentUser, getAdminIdentity(context.auth))
          if (reason) {
            if (!isPageRequest(context.request)) {
              return context.json({ ok: false, error: reason, field: 'disabled' }, { status: 403 })
            }
            return renderUsersError(context, {
              editRow: buildEditRowFromRaw(id, rawValues),
              formValues: userFormValues(rawValues),
              formError: reason,
              offset: gridOffset(rawValues),
              column: gridSortColumn(rawValues, USERS_SORTABLE_FIELDS, 'name'),
              direction: gridSortDirection(rawValues),
              filter: gridFilter(rawValues),
              status: parseUserStatus(rawValues._status),
              pageSize: effectivePageSize,
              responseStatus: 403,
            })
          }
        }
      }

      let desiredDisabled = fields.disabled === 'true'
      let disabledChanged = desiredDisabled !== (existingUser.disabled_at != null)
      let now = Date.now()

      let profileChanges: Partial<TableRow<typeof users>> = {}
      if (fields.name?.trim()) profileChanges.name = fields.name.trim()
      if (fields.email?.trim()) profileChanges.email = fields.email.trim().toLowerCase()
      if (fields.role === 'admin' || fields.role === 'customer') {
        profileChanges.role = fields.role
      }
      let passwordHash = fields.password ? await hashPassword(fields.password) : undefined

      // The credential change, its API-token wipe, the disabled-state transition
      // and the audit row are one transaction: a failure anywhere rolls the
      // whole mutation back (logAdminActionStrict keeps the audit entry from
      // being swallowed).
      await db.transaction(async (tx) => {
        if (Object.keys(profileChanges).length > 0) {
          await tx.updateMany(users, profileChanges, { where: { id } })
        }
        if (passwordHash !== undefined) {
          await setUserPassword(tx, { id, passwordHash, now })
        }
        if (disabledChanged) {
          // A combined password + state change bumps token_version exactly once
          // in setUserPassword; only a state-only edit bumps it here.
          await setUserDisabled(tx, {
            id,
            disabled: desiredDisabled,
            now,
            bumpTokenVersion: passwordHash === undefined,
          })
        }

        let authIdentity = getAdminIdentity(context.auth)
        if (authIdentity) {
          let safeChanges: Record<string, unknown> = { ...profileChanges }
          if (disabledChanged) {
            safeChanges.disabled_at = desiredDisabled ? now : null
          }
          if (passwordHash !== undefined) {
            safeChanges.password_hash = '***REDACTED***'
          }
          await logAdminActionStrict(tx, {
            admin_user_id: authIdentity.id,
            admin_email: authIdentity.email,
            action_type: 'update',
            target_type: 'users',
            target_id: id,
            details: { changes: safeChanges },
          })
        }
      })

      let redirectState = gridStateFromForm(rawValues)
      let params = gridStateToParams(redirectState)
      let qs = params.toString()
      let baseUrl = routes.admin.users.index.href()
      return redirect(baseUrl + (qs ? '?' + qs : ''), 303)
    },

    async destroy(context) {
      let db = context.db
      let formData = context.formData

      let rejected = (message: string): Response | Promise<Response> => {
        if (!isPageRequest(context.request)) {
          return context.json({ ok: false, error: message }, { status: 403 })
        }
        let rawValues = {
          _offset: String(formData.get('_offset') ?? ''),
          _sort: String(formData.get('_sort') ?? ''),
          _order: String(formData.get('_order') ?? ''),
          _filter: String(formData.get('_filter') ?? ''),
          _status: String(formData.get('_status') ?? ''),
        }
        return renderUsersError(context, {
          formError: message,
          offset: gridOffset(rawValues),
          column: gridSortColumn(rawValues, USERS_SORTABLE_FIELDS, 'name'),
          direction: gridSortDirection(rawValues),
          filter: gridFilter(rawValues),
          status: parseUserStatus(rawValues._status),
          pageSize: getPageSize(context.session, USERS_PAGE_SIZE, PAGE_SIZE_KEYS.adminUsers),
          responseStatus: 403,
        })
      }

      let id = parseId(context.params.id)
      if (id === undefined || id < 1) {
        if (!isPageRequest(context.request)) {
          return context.json({ ok: false, error: 'Invalid id' }, { status: 400 })
        }
        flashError(context.session, 'Ungültige ID.')
        return redirectToUsersGrid(formData)
      }

      let existing = await db.findOne(users, { where: { id } })
      if (!existing) {
        if (!isPageRequest(context.request)) {
          return context.json({ ok: false, error: 'User not found' }, { status: 404 })
        }
        flashError(context.session, 'Benutzer nicht gefunden.')
        return redirectToUsersGrid(formData)
      }

      let authIdentity = getAdminIdentity(context.auth)
      if (!authIdentity) {
        return rejected('Nicht autorisiert.')
      }
      if (id === authIdentity.id) {
        return rejected('Das eigene Konto kann nicht gelöscht werden.')
      }

      let user = existing as User
      let deletedEmail = user.email
      let deletedName = user.name

      // The last-admin guard, the deletes and the audit row run in one
      // transaction: admin rows are locked FOR UPDATE before the count, so a
      // concurrent role change or delete cannot slip between the check and the
      // deletion, and a failed audit rolls the delete back.
      let blocked = await db.transaction(async (tx) => {
        if (user.role === 'admin') {
          // Ordered acquisition prevents two concurrent destroys from locking
          // the same admin rows in different orders.
          await tx.exec(`SELECT id FROM users WHERE role = 'admin' ORDER BY id FOR UPDATE`, [])
          let adminCount = await tx.count(users, { where: { role: 'admin' } })
          if (adminCount <= 1) return true
        }
        await tx.deleteMany(apiTokens, { where: { user_id: id } })
        await tx.deleteMany(users, { where: { id } })
        await logAdminActionStrict(tx, {
          admin_user_id: authIdentity.id,
          admin_email: authIdentity.email,
          action_type: 'destroy',
          target_type: 'users',
          target_id: id,
        })
        return false
      })
      if (blocked) {
        return rejected('Das letzte Admin-Konto kann nicht gelöscht werden.')
      }

      if (process.env.NODE_ENV !== 'test') {
        try {
          await sendAccountDeletionEmail(
            context.mailer,
            { name: deletedName, email: deletedEmail },
            'admin',
          )
        } catch (err) {
          logEvent(context.logger, 'error', 'admin.user_delete_email_failed', {
            error: String(err),
            user_id: id,
          })
        }
      }

      let params = gridStateToParams(gridStateFromFormData(formData))
      let qs = params.toString()
      let baseUrl = routes.admin.users.index.href()
      return redirect(baseUrl + (qs ? '?' + qs : ''), 303)
    },

    async toggleDisabled(context) {
      let db = context.db
      let id = parseId(context.params.id)

      let params = gridStateToParams(gridStateFromFormData(context.formData))
      let baseUrl = routes.admin.users.index.href()

      let fail = (message: string): Response => {
        flashError(context.session, message)
        let qs = params.toString()
        return redirect(baseUrl + (qs ? '?' + qs : ''), 303)
      }

      let hasDesiredDisabled = context.formData.has('desired_disabled')
      let desiredDisabled = parseDesiredDisabled(context.formData.get('desired_disabled'))
      if (hasDesiredDisabled && desiredDisabled === undefined) {
        return fail('Ungültiger Status.')
      }

      if (id === undefined || id < 1) {
        return fail('Ungültige Benutzer-ID.')
      }

      let existing = await db.findOne(users, { where: { id } })
      if (!existing) {
        return fail('Benutzer nicht gefunden.')
      }

      let user = existing as User
      let authIdentity = getAdminIdentity(context.auth)
      if (!authIdentity) {
        return fail('Nicht autorisiert.')
      }
      // The row form submits the state its button promises, so a retried POST
      // after a lost response is a no-op instead of flipping the row back.
      let targetDisabled = desiredDisabled ?? user.disabled_at == null
      // Guard self-disable / last-admin-disable (mirrors the destroy guards)
      // before turning an active account into a disabled one.
      if (targetDisabled && user.disabled_at == null) {
        let reason = await disableGuardReason(db, user, authIdentity)
        if (reason) {
          return fail(reason)
        }
      }
      if (targetDisabled !== (user.disabled_at != null)) {
        let now = Date.now()
        // The state change and its audit row are one transaction: a privileged
        // write must not commit without its audit entry.
        await db.transaction(async (tx) => {
          let changed = await setUserDisabled(tx, {
            id,
            disabled: targetDisabled,
            now,
          })
          if (!changed) return

          await logAdminActionStrict(tx, {
            admin_user_id: authIdentity.id,
            admin_email: authIdentity.email,
            action_type: 'update',
            target_type: 'users',
            target_id: id,
            details: { disabled_at: targetDisabled ? 'set' : 'cleared' },
          })
        })
      }

      let qs = params.toString()
      return redirect(baseUrl + (qs ? '?' + qs : ''), 303)
    },
  },
})
