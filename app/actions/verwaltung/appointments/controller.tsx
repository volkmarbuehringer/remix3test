import { createController } from 'remix/router'
import { redirect } from 'remix/response/redirect'
import { isConstraintViolation, isExclusionConstraintError } from '../../../utils/db-errors.ts'
import { logAdminActionStrict } from '../../../data/audit-log.ts'
import type { AppContext } from '../../../types/context.ts'
import { requireAuth } from '../../../middleware/auth.ts'
import { requireAdmin } from '../../../middleware/admin.ts'
import { renderVerwaltungPage } from '../../../ui/verwaltung-layout.tsx'
import { routes } from '../../../routes.ts'
import { parseId } from '../../../utils/ids.ts'
import { parseOffsetParam } from '../../../utils/query-params.ts'
import { isDateInPast } from '../../../utils/date-utils.ts'
import { isSlotBookable, listOfferingsByDayRange } from '../../../data/appointofferings.ts'
import { parseDuring } from '../../../utils/during.ts'
import * as s from 'remix/data-schema'
import { createRateLimiter } from '../../../utils/rate-limiter.ts'
import { envPositiveNumber } from '../../../config.ts'
import { appointmentChannel } from '../../../utils/appointments-sse.ts'
import { appointments, resources, users } from '../../../data/schema.ts'
import { appointmentSaveSchema, APPOINTMENT_FORM_KEYS } from '../../../utils/appointment-schema.ts'
import { issuesToFieldErrors, readFormFieldValues } from '../../../utils/schema-utils.ts'
import { parseSort } from '../../../utils/sort-params.ts'
import {
  gridStateFromFormData,
  gridStateToParams,
  gridStateOverrides,
} from '../../../utils/grid-state.ts'
import { getAdminIdentity } from '../../../utils/context.ts'
import { getPageSize, getPageSizeOverride, PAGE_SIZE_KEYS } from '../../../utils/get-page-size.ts'
import type { PageSizeKey } from '../../../utils/get-page-size.ts'
import { AdminAppointmentsPage } from '../../../ui/admin-appointments-page.tsx'

import {
  listAppointments,
  fetchAppointmentEditRow,
  listResourcesForAppointments,
  listUsersForAppointments,
  listAppointmentTitleSuggestions,
  adminCreateAppointment,
  adminUpdateAppointment,
  adminDeleteAppointment,
  restoreAppointment,
} from '../../../data/appointments.ts'
import type {
  AppointmentRow,
  AppointmentResourceOption,
  AppointmentUserOption,
} from '../../../data/appointments.ts'
import { createAppointmentsIcs, icsAttachmentResponse } from '../../../utils/appointments-ics.ts'
import { flashError, flashSuccess } from '../../../utils/flash.ts'
import {
  APPOINTMENTS_UNDO_KEY,
  VERWALTUNG_RESTORE_FOCUS_KEY,
  parsePendingRestoreFocus,
  parsePendingRowUndo,
  type PendingRowUndo,
} from '../../../utils/verwaltung-undo.ts'

// ═══════════════════════════════════════════════════════════════════
// Appointments
// ═══════════════════════════════════════════════════════════════════

const APPOINTMENTS_PAGE_SIZE = 15

// Hard cap for the ICS export so a single export can never drain the DB.
const APPOINTMENTS_ICS_LIMIT = 10_000

const FRAME_DOWNLOAD_PARAM = 'frameDownload'

const APPOINTMENTS_RATE_LIMIT_MS = envPositiveNumber('ADMIN_APPOINTMENT_RATE_LIMIT_MS', 1000)
const appointmentsCreateLimiter = createRateLimiter({
  windowMs: APPOINTMENTS_RATE_LIMIT_MS,
  perUser: true,
})
const appointmentsUpdateLimiter = createRateLimiter({
  windowMs: APPOINTMENTS_RATE_LIMIT_MS,
  perUser: true,
})
const appointmentsDeleteLimiter = createRateLimiter({
  windowMs: APPOINTMENTS_RATE_LIMIT_MS,
  perUser: true,
})

const CACHE_TTL_MS = 60_000
let appointmentsResourcesCache: { data: AppointmentResourceOption[]; expiresAt: number } | null =
  null
let appointmentsUsersCache: { data: AppointmentUserOption[]; expiresAt: number } | null = null
let appointmentsTitleSuggestionsCache: { data: string[]; expiresAt: number } | null = null

const APPOINTMENTS_SORTABLE_FIELDS = [
  'a.id',
  'a.title',
  'u.email',
  'r.description',
  'a.date',
  'a.during',
  'a.created_at',
  'a.updated_at',
] as const

interface AppointmentPageData {
  rows: AppointmentRow[]
  offset: number
  hasMore: boolean
  prevOffset: number
  nextOffset: number
  pageKey: PageSizeKey
  pageSizeOverride: number | null
  sortColumn: string
  sortDirection: 'asc' | 'desc'
  filter: string | undefined
  period: string | undefined
  status: string | undefined
  resources: AppointmentResourceOption[]
  users: AppointmentUserOption[]
  titleSuggestions: string[]
  editRow: AppointmentRow | null
  creating: boolean
  error: string | undefined
  defaultStartMin: number
  defaultEndMin: number
  formValues?: Record<string, string> | undefined
  fieldErrors?: Record<string, string> | undefined
  formError?: string | undefined
  pendingUndo?: PendingRowUndo | undefined
  restoredRowId?: number | undefined
}

/** Builds the appointments grid index URL from the submitted grid-state form fields. */
function appointmentsGridUrl(formData: FormData): string {
  let params = gridStateToParams(gridStateFromFormData(formData))
  let qs = params.toString()
  return routes.verwaltung.appointments.index.href() + (qs ? '?' + qs : '')
}

/**
 * Reads the grid's filter/period/status from the request URL. Shared by the
 * grid page loader and the ICS export so the download always matches the view
 * the page shows (see `remix3 § Server > File Uploads & Downloads` → `references/remix-file-uploads/report-pdf-export.md`).
 */
function readAppointmentGridFilter(context: Pick<AppContext, 'url'>) {
  return {
    filter: context.url.searchParams.get('filter') || undefined,
    period: context.url.searchParams.get('period') || undefined,
    status: context.url.searchParams.get('status') || undefined,
  }
}

async function loadAppointmentPageData(
  context: Pick<AppContext, 'db' | 'session' | 'url'>,
  overrides?: {
    creating?: boolean | undefined
    editRow?: AppointmentRow | null | undefined
    error?: string | undefined
    formValues?: Record<string, string> | undefined
    fieldErrors?: Record<string, string> | undefined
    formError?: string | undefined
    offset?: number | undefined
    sortColumn?: string | undefined
    sortDirection?: 'asc' | 'desc' | undefined
    filter?: string | undefined
    period?: string | undefined
    status?: string | undefined
    pendingUndo?: PendingRowUndo | undefined
    restoredRowId?: number | undefined
  },
): Promise<AppointmentPageData> {
  let pageKey = PAGE_SIZE_KEYS.verwaltungAppointments
  let effectivePageSize = getPageSize(context.session, APPOINTMENTS_PAGE_SIZE, pageKey)
  let pageSizeOverride = getPageSizeOverride(context.session, pageKey)
  let offset = overrides?.offset ?? parseOffsetParam(context.url.searchParams.get('offset'))
  let gridFilter = readAppointmentGridFilter(context)
  let filter = overrides?.filter ?? gridFilter.filter
  let period = overrides?.period ?? gridFilter.period
  let status = overrides?.status ?? gridFilter.status

  let { column, direction } = overrides?.sortColumn
    ? { column: overrides.sortColumn, direction: overrides.sortDirection ?? ('asc' as const) }
    : parseSort(context.url, {
        allowedColumns: APPOINTMENTS_SORTABLE_FIELDS,
        defaultColumn: 'a.date',
        defaultDirection: 'asc',
      })

  let [{ rows, hasMore }, resourcesResult, usersResult, titleSuggestions] = await Promise.all([
    listAppointments(context.db, {
      offset,
      pageSize: effectivePageSize,
      column,
      direction,
      filter,
      period,
      status,
    }),
    (() => {
      if (appointmentsResourcesCache && Date.now() < appointmentsResourcesCache.expiresAt) {
        return Promise.resolve(appointmentsResourcesCache.data)
      }
      return listResourcesForAppointments(context.db).then((data) => {
        appointmentsResourcesCache = { data, expiresAt: Date.now() + CACHE_TTL_MS }
        return data
      })
    })(),
    (() => {
      if (appointmentsUsersCache && Date.now() < appointmentsUsersCache.expiresAt) {
        return Promise.resolve(appointmentsUsersCache.data)
      }
      return listUsersForAppointments(context.db).then((data) => {
        appointmentsUsersCache = { data, expiresAt: Date.now() + CACHE_TTL_MS }
        return data
      })
    })(),
    (() => {
      if (
        appointmentsTitleSuggestionsCache &&
        Date.now() < appointmentsTitleSuggestionsCache.expiresAt
      ) {
        return Promise.resolve(appointmentsTitleSuggestionsCache.data)
      }
      return listAppointmentTitleSuggestions(context.db).then((data) => {
        appointmentsTitleSuggestionsCache = { data, expiresAt: Date.now() + CACHE_TTL_MS }
        return data
      })
    })(),
  ])

  let editingParam =
    overrides?.editRow !== undefined ? null : context.url.searchParams.get('editing')
  let editingRowId = parseId(editingParam)
  let editRow = overrides?.editRow ?? null
  if (!editRow && editingRowId !== undefined && editingRowId > 0) {
    editRow = (await fetchAppointmentEditRow(context.db, String(editingRowId))) ?? null
  }

  let creating = overrides?.creating ?? context.url.searchParams.get('creating') === 'true'

  let defaultStartMin = 480
  let defaultEndMin = 1020
  if (creating && resourcesResult.length > 0) {
    let firstResourceId = resourcesResult[0]!.id
    let today = new Date()
    let searchStart =
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) + 86_400_000
    let searchEnd = searchStart + 14 * 86_400_000
    let offerings = await listOfferingsByDayRange(
      context.db,
      searchStart,
      searchEnd,
      firstResourceId,
    )
    if (offerings.length > 0) {
      let parsed = parseDuring(offerings[0]!.during)
      if (parsed) {
        defaultStartMin = parsed.startMin
        defaultEndMin = parsed.endMin
      }
    }
  }

  let error = overrides?.error ?? (context.url.searchParams.get('error') || undefined)
  let formValues = overrides?.formValues ?? undefined
  let fieldErrors = overrides?.fieldErrors ?? undefined
  let formError = overrides?.formError ?? undefined

  return {
    rows,
    offset,
    hasMore,
    prevOffset: Math.max(0, offset - effectivePageSize),
    nextOffset: offset + effectivePageSize,
    pageKey,
    pageSizeOverride,
    sortColumn: column,
    sortDirection: direction,
    filter,
    period,
    status,
    resources: resourcesResult,
    users: usersResult,
    titleSuggestions,
    editRow,
    creating,
    error,
    defaultStartMin,
    defaultEndMin,
    formValues,
    fieldErrors,
    formError,
    pendingUndo: overrides?.pendingUndo,
    restoredRowId: overrides?.restoredRowId,
  }
}

function renderAppointmentsPage(
  context: { render: AppContext['render'] },
  data: AppointmentPageData,
  init?: ResponseInit,
): Response {
  return renderVerwaltungPage(
    context.render,
    <AdminAppointmentsPage
      rows={data.rows}
      offset={data.offset}
      hasMore={data.hasMore}
      prevOffset={data.prevOffset}
      nextOffset={data.nextOffset}
      pageKey={data.pageKey}
      pageSizeOverride={data.pageSizeOverride}
      sortColumn={data.sortColumn}
      sortDirection={data.sortDirection}
      filter={data.filter}
      period={data.period}
      status={data.status}
      editRow={data.editRow}
      creating={data.creating}
      resources={data.resources}
      users={data.users}
      titleSuggestions={data.titleSuggestions}
      error={data.error}
      defaultStartMin={data.defaultStartMin}
      defaultEndMin={data.defaultEndMin}
      formValues={data.formValues}
      fieldErrors={data.fieldErrors}
      formError={data.formError}
      pendingUndo={data.pendingUndo}
      restoredRowId={data.restoredRowId}
    />,
    { init, title: 'Termine – Verwaltung', fullHeight: !data.editRow && !data.creating },
  )
}

export default createController(routes.verwaltung.appointments, {
  middleware: [requireAuth(), requireAdmin()],

  actions: {
    async index(context) {
      let pendingUndo = parsePendingRowUndo(context.flashUntilRead.get(APPOINTMENTS_UNDO_KEY))
      let restoredRowId = parsePendingRestoreFocus(
        context.flashUntilRead.get(VERWALTUNG_RESTORE_FOCUS_KEY),
      )
      let data = await loadAppointmentPageData(context, { pendingUndo, restoredRowId })
      return renderAppointmentsPage(context, data)
    },

    // GET twin for the restore frame action path.
    async restoreResolve(context) {
      let data = await loadAppointmentPageData(context)
      return renderAppointmentsPage(context, data)
    },

    async show(context) {
      let id = context.params.id
      // The route param is a string; guard before the int4 comparison so a
      // malformed id PRGs to the grid instead of failing the query.
      if (id === undefined || parseId(id) === undefined) {
        return redirect(routes.verwaltung.appointments.index.href())
      }
      let editRow = (await fetchAppointmentEditRow(context.db, id)) ?? null
      if (!editRow) {
        // The frame commits the form action path as its src and GETs it after a
        // PUT/DELETE. After a delete the row is gone, so rather than surfacing a
        // 404 "Eintrag nicht gefunden." card we PRG back to the grid (matching
        // the non-field-error contract for missing/not-found rows).
        return redirect(routes.verwaltung.appointments.index.href())
      }
      let data = await loadAppointmentPageData(context, { editRow })
      return renderAppointmentsPage(context, data)
    },

    async create(context) {
      let formData = context.formData
      let formValues = readFormFieldValues(APPOINTMENT_FORM_KEYS, formData)
      let gridValues = gridStateFromFormData(formData)

      let auth = context.auth
      if (auth?.ok) {
        let authUserId = (auth.identity as { id: number }).id
        if (process.env.NODE_ENV !== 'test' && !appointmentsCreateLimiter.attempt(authUserId)) {
          let data = await loadAppointmentPageData(context, {
            creating: true,
            formValues,
            formError: 'Bitte warten Sie, bevor Sie einen weiteren Termin anlegen.',
            ...gridStateOverrides(gridValues),
          })
          return renderAppointmentsPage(context, data, { status: 400 })
        }
      }

      let resourceIdRaw = formValues.resource_id ?? ''
      if (!resourceIdRaw.trim()) {
        let data = await loadAppointmentPageData(context, {
          creating: true,
          formValues,
          fieldErrors: { resource_id: 'ist erforderlich.' },
          ...gridStateOverrides(gridValues),
        })
        return renderAppointmentsPage(context, data, { status: 400 })
      }
      let userIdRaw = formValues.user_id ?? ''
      if (!userIdRaw.trim()) {
        let data = await loadAppointmentPageData(context, {
          creating: true,
          formValues,
          fieldErrors: { user_id: 'ist erforderlich.' },
          ...gridStateOverrides(gridValues),
        })
        return renderAppointmentsPage(context, data, { status: 400 })
      }

      let result = s.parseSafe(appointmentSaveSchema, formData)

      if (!result.success) {
        let fieldErrors = issuesToFieldErrors(result.issues)
        let data = await loadAppointmentPageData(context, {
          creating: true,
          formValues,
          fieldErrors,
          ...gridStateOverrides(gridValues),
        })
        return renderAppointmentsPage(context, data, { status: 400 })
      }

      let { resource_id, user_id, title, date, start_min, end_min } = result.value

      if (end_min <= start_min) {
        let data = await loadAppointmentPageData(context, {
          creating: true,
          formValues,
          formError: 'muss nach der Startzeit liegen.',
          fieldErrors: { end_min: 'muss nach der Startzeit liegen.' },
          ...gridStateOverrides(gridValues),
        })
        return renderAppointmentsPage(context, data, { status: 400 })
      }

      let [targetUser, targetResource] = await Promise.all([
        context.db.findOne(users, { where: { id: user_id } }),
        context.db.findOne(resources, { where: { id: resource_id } }),
      ])
      if (!targetUser) {
        let data = await loadAppointmentPageData(context, {
          creating: true,
          formValues,
          fieldErrors: { user_id: 'Benutzer nicht gefunden.' },
          ...gridStateOverrides(gridValues),
        })
        return renderAppointmentsPage(context, data, { status: 400 })
      }
      if (!targetResource) {
        let data = await loadAppointmentPageData(context, {
          creating: true,
          formValues,
          fieldErrors: { resource_id: 'Ressource nicht gefunden.' },
          ...gridStateOverrides(gridValues),
        })
        return renderAppointmentsPage(context, data, { status: 400 })
      }

      let trimmedTitle = title.trim()
      let dayMs = new Date(date + 'T00:00:00Z').getTime()

      if (isDateInPast(dayMs)) {
        let data = await loadAppointmentPageData(context, {
          creating: true,
          formValues,
          formError: 'Termine in der Vergangenheit können nicht erstellt oder bearbeitet werden.',
          ...gridStateOverrides(gridValues),
        })
        return renderAppointmentsPage(context, data, { status: 400 })
      }

      let bookable = await isSlotBookable(context.db, dayMs, resource_id, start_min, end_min)
      if (!bookable) {
        let data = await loadAppointmentPageData(context, {
          creating: true,
          formValues,
          formError: 'Der gewünschte Zeitraum liegt außerhalb der Buchungszeiten.',
          ...gridStateOverrides(gridValues),
        })
        return renderAppointmentsPage(context, data, { status: 400 })
      }

      let during = `[${start_min},${end_min})`
      let newId: number

      try {
        newId = await context.db.transaction(async (tx) => {
          let created = await adminCreateAppointment(tx, {
            title: trimmedTitle,
            userId: user_id,
            resourceId: resource_id,
            date: dayMs,
            during,
          })
          appointmentsTitleSuggestionsCache = null

          let authIdentity = getAdminIdentity(context.auth)
          if (authIdentity) {
            await logAdminActionStrict(tx, {
              admin_user_id: authIdentity.id,
              admin_email: authIdentity.email,
              action_type: 'create',
              target_type: 'appointment',
              target_id: created,
              details: { resource_id, user_id, title: date, during },
            })
          }

          return created
        })
      } catch (error: unknown) {
        if (isExclusionConstraintError(error)) {
          let data = await loadAppointmentPageData(context, {
            creating: true,
            formValues,
            formError: 'Dieser Zeitraum überschneidet sich mit einem bestehenden Termin.',
            ...gridStateOverrides(gridValues),
          })
          return renderAppointmentsPage(context, data, { status: 400 })
        }
        throw error
      }

      appointmentChannel.broadcast('invalidate')

      let params = gridStateToParams(gridValues)
      params.set('editing', String(newId))
      let qs = params.toString()
      return redirect(routes.verwaltung.appointments.index.href() + (qs ? '?' + qs : ''), 303)
    },

    async update(context) {
      let formData = context.formData
      let formValues = readFormFieldValues(APPOINTMENT_FORM_KEYS, formData)
      let gridValues = gridStateFromFormData(formData)

      let auth = context.auth
      let updateId = context.params.id
      // The route param is a string; guard before any int4 comparison.
      if (updateId === undefined || parseId(updateId) === undefined) {
        flashError(context.session, 'Ungültige ID.')
        return redirect(appointmentsGridUrl(formData), 303)
      }

      // Existence comes before parsing (guide 11 §"Parse and save the submitted
      // form"): a missing row is a not-found outcome even when the body is also
      // invalid, and it must not render a 400 page without the edit panel.
      let existing = await fetchAppointmentEditRow(context.db, updateId)
      if (!existing) {
        flashError(context.session, 'Eintrag nicht gefunden.')
        return redirect(appointmentsGridUrl(formData), 303)
      }

      if (auth?.ok) {
        let authUserId = (auth.identity as { id: number }).id
        if (process.env.NODE_ENV !== 'test' && !appointmentsUpdateLimiter.attempt(authUserId)) {
          let data = await loadAppointmentPageData(context, {
            editRow: existing,
            formValues,
            formError: 'Bitte warten Sie, bevor Sie einen Termin bearbeiten.',
            ...gridStateOverrides(gridValues),
          })
          return renderAppointmentsPage(context, data, { status: 400 })
        }
      }

      let id = updateId

      let resourceIdRaw = formValues.resource_id ?? ''
      if (!resourceIdRaw.trim()) {
        let data = await loadAppointmentPageData(context, {
          editRow: existing,
          formValues,
          fieldErrors: { resource_id: 'ist erforderlich.' },
          ...gridStateOverrides(gridValues),
        })
        return renderAppointmentsPage(context, data, { status: 400 })
      }
      let userIdRaw = formValues.user_id ?? ''
      if (!userIdRaw.trim()) {
        let data = await loadAppointmentPageData(context, {
          editRow: existing,
          formValues,
          fieldErrors: { user_id: 'ist erforderlich.' },
          ...gridStateOverrides(gridValues),
        })
        return renderAppointmentsPage(context, data, { status: 400 })
      }

      let result = s.parseSafe(appointmentSaveSchema, formData)

      if (!result.success) {
        let fieldErrors = issuesToFieldErrors(result.issues)
        let data = await loadAppointmentPageData(context, {
          editRow: existing,
          formValues,
          fieldErrors,
          ...gridStateOverrides(gridValues),
        })
        return renderAppointmentsPage(context, data, { status: 400 })
      }

      let { resource_id, user_id, title, date, start_min, end_min } = result.value

      if (end_min <= start_min) {
        let data = await loadAppointmentPageData(context, {
          editRow: existing,
          formValues,
          formError: 'muss nach der Startzeit liegen.',
          fieldErrors: { end_min: 'muss nach der Startzeit liegen.' },
          ...gridStateOverrides(gridValues),
        })
        return renderAppointmentsPage(context, data, { status: 400 })
      }

      let [targetUser, targetResource] = await Promise.all([
        context.db.findOne(users, { where: { id: user_id } }),
        context.db.findOne(resources, { where: { id: resource_id } }),
      ])
      if (!targetUser) {
        let data = await loadAppointmentPageData(context, {
          editRow: existing,
          formValues,
          fieldErrors: { user_id: 'Benutzer nicht gefunden.' },
          ...gridStateOverrides(gridValues),
        })
        return renderAppointmentsPage(context, data, { status: 400 })
      }
      if (!targetResource) {
        let data = await loadAppointmentPageData(context, {
          editRow: existing,
          formValues,
          fieldErrors: { resource_id: 'Ressource nicht gefunden.' },
          ...gridStateOverrides(gridValues),
        })
        return renderAppointmentsPage(context, data, { status: 400 })
      }

      let trimmedTitle = title.trim()
      let dayMs = new Date(date + 'T00:00:00Z').getTime()

      if (isDateInPast(dayMs)) {
        let data = await loadAppointmentPageData(context, {
          editRow: existing,
          formValues,
          formError: 'Termine in der Vergangenheit können nicht erstellt oder bearbeitet werden.',
          ...gridStateOverrides(gridValues),
        })
        return renderAppointmentsPage(context, data, { status: 400 })
      }

      let bookable = await isSlotBookable(context.db, dayMs, resource_id, start_min, end_min)
      if (!bookable) {
        let data = await loadAppointmentPageData(context, {
          editRow: existing,
          formValues,
          formError: 'Der gewünschte Zeitraum liegt außerhalb der Buchungszeiten.',
          ...gridStateOverrides(gridValues),
        })
        return renderAppointmentsPage(context, data, { status: 400 })
      }

      let during = `[${start_min},${end_min})`

      try {
        let updated = await context.db.transaction(async (tx) => {
          let changed = await adminUpdateAppointment(tx, id, {
            title: trimmedTitle,
            userId: user_id,
            resourceId: resource_id,
            date: dayMs,
            during,
          })
          appointmentsTitleSuggestionsCache = null
          if (!changed) return false

          let authIdentity = getAdminIdentity(context.auth)
          if (authIdentity) {
            await logAdminActionStrict(tx, {
              admin_user_id: authIdentity.id,
              admin_email: authIdentity.email,
              action_type: 'update',
              target_type: 'appointment',
              target_id: id,
              details: { resource_id, user_id, title: date, during },
            })
          }
          return true
        })

        if (!updated) {
          flashError(context.session, 'Eintrag nicht gefunden.')
          return redirect(appointmentsGridUrl(formData), 303)
        }
      } catch (error: unknown) {
        if (isExclusionConstraintError(error)) {
          let editRow = await fetchAppointmentEditRow(context.db, id)
          let data = await loadAppointmentPageData(context, {
            editRow,
            formValues,
            formError: 'Dieser Zeitraum überschneidet sich mit einem bestehenden Termin.',
            ...gridStateOverrides(gridValues),
          })
          return renderAppointmentsPage(context, data, { status: 400 })
        }
        throw error
      }

      appointmentChannel.broadcast('invalidate')

      let params = gridStateToParams(gridValues)
      let qs = params.toString()
      return redirect(routes.verwaltung.appointments.index.href() + (qs ? '?' + qs : ''), 303)
    },

    async destroy(context) {
      let formData = context.formData

      let auth = context.auth
      if (auth?.ok) {
        let authUserId = (auth.identity as { id: number }).id
        if (process.env.NODE_ENV !== 'test' && !appointmentsDeleteLimiter.attempt(authUserId)) {
          flashError(context.session, 'Bitte warten Sie, bevor Sie einen Termin löschen.')
          return redirect(appointmentsGridUrl(formData), 303)
        }
      }

      let id = parseId(context.params.id)
      if (id === undefined || id < 1) {
        flashError(context.session, 'Ungültige ID.')
        return redirect(appointmentsGridUrl(formData), 303)
      }

      let existing = await fetchAppointmentEditRow(context.db, String(id))
      if (!existing) {
        flashError(context.session, 'Eintrag nicht gefunden.')
        return redirect(appointmentsGridUrl(formData), 303)
      }

      try {
        let deleted = await context.db.transaction(async (tx) => {
          let removed = await adminDeleteAppointment(tx, String(id))
          appointmentsTitleSuggestionsCache = null
          if (!removed) return false

          let authIdentity = getAdminIdentity(context.auth)
          if (authIdentity) {
            await logAdminActionStrict(tx, {
              admin_user_id: authIdentity.id,
              admin_email: authIdentity.email,
              action_type: 'destroy',
              target_type: 'appointment',
              target_id: id,
            })
          }
          return true
        })

        if (!deleted) {
          flashError(context.session, 'Eintrag nicht gefunden.')
          return redirect(appointmentsGridUrl(formData), 303)
        }
      } catch (error: unknown) {
        if (isConstraintViolation(error)) {
          flashError(
            context.session,
            'Dieser Termin kann nicht gelöscht werden, da noch Verweise darauf bestehen.',
          )
          return redirect(appointmentsGridUrl(formData), 303)
        }
        throw error
      }

      context.flashUntilRead.set(APPOINTMENTS_UNDO_KEY, {
        id,
        label: existing.title,
      } satisfies PendingRowUndo)
      flashSuccess(context.session, 'Termin gelöscht.')
      appointmentChannel.broadcast('invalidate')

      let params = gridStateToParams(gridStateFromFormData(formData))
      let qs = params.toString()
      return redirect(routes.verwaltung.appointments.index.href() + (qs ? '?' + qs : ''), 303)
    },

    // -- POST /verwaltung/appointments/:id/restore -- Undo a soft-delete --
    async restore(context) {
      let db = context.db
      let formData = context.formData
      let redirectToGrid = (): Response => redirect(appointmentsGridUrl(formData), 303)

      let id = parseId(context.params.id)
      if (id === undefined || id < 1) {
        flashError(context.session, 'Ungültige ID.')
        return redirectToGrid()
      }

      let existing = await db.findOne(appointments, { where: { id } })
      if (!existing) {
        flashError(context.session, 'Eintrag nicht gefunden.')
        return redirectToGrid()
      }

      // Retrying a restore whose response was lost is a no-op success rather
      // than an error or a second audit entry.
      if (existing.deleted_at == null) {
        context.flashUntilRead.set(VERWALTUNG_RESTORE_FOCUS_KEY, id)
        flashSuccess(context.session, 'Termin wiederhergestellt.')
        return redirectToGrid()
      }

      try {
        let authIdentity = getAdminIdentity(context.auth)
        let restored = await db.transaction(async (tx) => {
          let changed = await restoreAppointment(tx, String(id))
          if (!changed) return false
          if (authIdentity) {
            await logAdminActionStrict(tx, {
              admin_user_id: authIdentity.id,
              admin_email: authIdentity.email,
              action_type: 'restore',
              target_type: 'appointment',
              target_id: id,
            })
          }
          return true
        })
        appointmentsTitleSuggestionsCache = null
        if (!restored) {
          flashSuccess(context.session, 'Termin wiederhergestellt.')
          return redirectToGrid()
        }
      } catch (error: unknown) {
        if (isExclusionConstraintError(error) || isConstraintViolation(error)) {
          flashError(
            context.session,
            'Termin kann nicht wiederhergestellt werden, da der Zeitraum inzwischen belegt ist.',
          )
          return redirectToGrid()
        }
        throw error
      }

      context.flashUntilRead.set(VERWALTUNG_RESTORE_FOCUS_KEY, id)
      flashSuccess(context.session, 'Termin wiederhergestellt.')
      appointmentChannel.broadcast('invalidate')
      return redirectToGrid()
    },

    async events(context) {
      return appointmentChannel.subscribe(context.request)
    },

    async ics(context) {
      let url = new URL(context.url)

      // The frame client re-sends X-Remix-Frame when fetch follows a redirect,
      // so a bare 302 to the same URL loops until the browser aborts. Redirect
      // once to a marker URL: the marked request renders HTML (terminating the
      // chain), after which the frame client bails to a full-page navigation of
      // the marked URL, which downloads the .ics without frame headers.
      if (context.request.headers.get('X-Remix-Frame') === 'true') {
        if (url.searchParams.get(FRAME_DOWNLOAD_PARAM) === '1') {
          return renderAppointmentsPage(context, await loadAppointmentPageData(context))
        }
        url.searchParams.set(FRAME_DOWNLOAD_PARAM, '1')
        return redirect(url.href)
      }

      let { filter, period, status } = readAppointmentGridFilter(context)
      let { rows, hasMore } = await listAppointments(context.db, {
        offset: 0,
        pageSize: APPOINTMENTS_ICS_LIMIT,
        column: 'a.date',
        direction: 'asc',
        filter,
        period,
        status,
      })

      let filename = `termine-${new Date().toISOString().slice(0, 10)}.ics`
      return icsAttachmentResponse(
        createAppointmentsIcs(rows, new Date(), { truncated: hasMore }),
        filename,
      )
    },
  },
})
