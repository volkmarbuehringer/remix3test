import { Frame } from 'remix/component'
import { createController } from 'remix/router'
import * as s from 'remix/data-schema'
import { redirect } from 'remix/response/redirect'

import { frames, routes } from '../../routes.ts'
import { isFrameTargeted } from '../../utils/frame-target.ts'
import type { AppContext } from '../../types/context.ts'
import { getCurrentWeekMonday, getTodayUtcMidnight, isWithinHours } from '../../utils/date-utils.ts'
import {
  listOfferingsByDayRange,
  computeFullHourSlots,
  getBookedRangesForWeek,
  filterAvailableSlots,
  isSlotBookable,
} from '../../data/appointofferings.ts'
import { parseDuring } from '../../utils/during.ts'
import { requireAuth } from '../../middleware/auth.ts'
import { FlashFragment } from '../../ui/flash-fragment.tsx'
import { Layout } from '../../ui/layout.tsx'
import { AppointmentsNewPage } from '../../ui/appointments-new-page.tsx'
import { parseSort } from '../../utils/sort-params.ts'
import { parseId } from '../../utils/ids.ts'
import {
  parseIntegerParam,
  parseOffsetParam,
  parseTimestampParam,
} from '../../utils/query-params.ts'
import {
  gridStateToParams,
  gridStateFromFormData,
  gridStateOverrides,
} from '../../utils/grid-state.ts'
import { appointmentChannel } from '../../utils/appointments-sse.ts'
import {
  appointmentsNewSaveSchema,
  APPOINTMENTS_NEW_FORM_KEYS,
} from '../../utils/appointment-schema.ts'
import { issuesToFieldErrors, readFormFieldValues } from '../../utils/schema-utils.ts'
import { isExclusionConstraintError, isConstraintViolation } from '../../utils/db-errors.ts'
import { createRateLimiter } from '../../utils/rate-limiter.ts'
import { getPageSize } from '../../utils/get-page-size.ts'
import type { AppointmentsNewRow, ResourceOption, DayWithSlots } from '../../data/appointments.ts'
import {
  listResources,
  listAppointmentsNew,
  listAppointmentTitleSuggestions,
  APPOINTMENTS_NEW_PAGE_SIZE,
  APPOINTMENTS_NEW_ORDER_BY_COLUMNS,
  checkResourceExists,
  getAppointmentForDelete,
  createAppointmentRecord,
  getAppointmentRow,
  deleteAppointmentRecord,
} from '../../data/appointments.ts'
import { flashSuccess } from '../../utils/flash.ts'
import { envPositiveNumber, isProduction } from '../../config.ts'

const CACHE_TTL_MS = 60_000
let resourcesCache: { data: ResourceOption[]; expiresAt: number } | null = null

const RATE_LIMIT_MS = envPositiveNumber('APPOINTMENT_RATE_LIMIT_MS', isProduction ? 1000 : 0)
const createLimiter = createRateLimiter({ windowMs: RATE_LIMIT_MS, perUser: true })
const deleteLimiter = createRateLimiter({ windowMs: RATE_LIMIT_MS, perUser: true })

function errorRedirectDestroy(formData: FormData, error: string): Response {
  let params = gridStateToParams(gridStateFromFormData(formData))
  params.set('error', error)
  return redirect(routes.appointmentsNew.index.href() + '?' + params.toString(), 303)
}

interface AppointmentsNewPageData {
  rows: AppointmentsNewRow[]
  offset: number
  hasMore: boolean
  prevOffset: number
  nextOffset: number
  sortColumn: string
  sortDirection: 'asc' | 'desc'
  filter: string | undefined
  period: string | undefined
  status: string | undefined
  resources: ResourceOption[]
  deletingRow: AppointmentsNewRow | null
  creating: boolean
  error: string | undefined
  formValues?: Record<string, string> | undefined
  fieldErrors?: Record<string, string> | undefined
  formError?: string | undefined
  step?: number | undefined
  wizardResourceId?: string | undefined
  wizardResourceName?: string | undefined
  wizardResourceDescription?: string | undefined
  weekStart?: number | undefined
  daysWithSlots?: DayWithSlots[] | undefined
  titleSuggestions: string[]
}

type AppointmentsNewPageOverrides = Partial<{
  [
    K in
      | 'creating'
      | 'deletingRow'
      | 'error'
      | 'formValues'
      | 'fieldErrors'
      | 'formError'
      | 'offset'
      | 'sortColumn'
      | 'sortDirection'
      | 'filter'
      | 'period'
      | 'status'
      | 'step'
      | 'wizardResourceId'
      | 'weekStart'
  ]: AppointmentsNewPageData[K] | undefined
}>

// Computes the bookable per-day full-hour slots for a resource in a single week,
// after removing booked ranges and past days/past times. Shared by the default
// week and the auto-advance probe used when the default week has no free slots.
async function loadWeekSlots(
  db: AppContext['db'],
  resourceId: number,
  weekStart: number,
): Promise<DayWithSlots[]> {
  let searchEnd = weekStart + 7 * 86_400_000
  let offerings = await listOfferingsByDayRange(db, weekStart, searchEnd, resourceId)
  let bookedByDay = await getBookedRangesForWeek(db, resourceId, weekStart, searchEnd)

  let dayMap = new Map<
    number,
    { ranges: { startMin: number; endMin: number }[]; slots: number[] }
  >()
  for (let offering of offerings) {
    let d = Number(offering.day)
    if (!dayMap.has(d)) dayMap.set(d, { ranges: [], slots: [] })
    let parsed = parseDuring(offering.during)
    if (parsed) dayMap.get(d)!.ranges.push(parsed)
  }
  for (let [d, data] of dayMap) {
    data.slots = computeFullHourSlots(data.ranges)
    let booked = bookedByDay.get(d) ?? []
    if (booked.length > 0) data.slots = filterAvailableSlots(data.slots, booked)
  }

  let days = Array.from(dayMap.entries())
    .toSorted(([a], [b]) => a - b)
    .map(([day, data]) => ({
      day,
      dateStr: new Date(day).toISOString().split('T')[0]!,
      slots: data.slots,
      ranges: data.ranges,
    }))

  // Drop past days and, for today, past time slots.
  let todayMs = getTodayUtcMidnight()
  return days
    .filter((dws) => dws.day >= todayMs)
    .map((dws) => {
      if (dws.day === todayMs) {
        let now = new Date()
        let currentMin = now.getUTCHours() * 60 + now.getUTCMinutes()
        dws.slots = dws.slots.filter((min) => currentMin < min)
      }
      return dws
    })
    .filter((dws) => dws.slots.length > 0)
}

async function loadAppointmentsNewPageData(
  context: Pick<AppContext, 'auth' | 'db' | 'session' | 'url'>,
  userId: number,
  overrides?: AppointmentsNewPageOverrides,
): Promise<AppointmentsNewPageData> {
  let effectivePageSize = getPageSize(context.session, APPOINTMENTS_NEW_PAGE_SIZE)
  let offset = overrides?.offset ?? parseOffsetParam(context.url.searchParams.get('offset'))
  let filter = overrides?.filter ?? (context.url.searchParams.get('filter') || undefined)
  let period = (overrides?.period ?? context.url.searchParams.get('period')) || undefined
  let status = overrides?.status ?? (context.url.searchParams.get('status') || undefined)

  let { column, direction } = overrides?.sortColumn
    ? { column: overrides.sortColumn, direction: overrides.sortDirection ?? ('asc' as const) }
    : parseSort(context.url, {
        allowedColumns: Object.keys(APPOINTMENTS_NEW_ORDER_BY_COLUMNS),
        defaultColumn: 'a.date',
        defaultDirection: 'asc',
      })

  let { rows, hasMore } = await listAppointmentsNew(context.db, {
    userId,
    offset,
    pageSize: effectivePageSize,
    column,
    direction,
    period,
    status,
  })

  let deletingParam =
    overrides?.deletingRow !== undefined ? null : parseId(context.url.searchParams.get('deleting'))

  let creating = overrides?.creating ?? context.url.searchParams.get('creating') === 'true'

  let step =
    overrides?.step ??
    (creating ? (parseIntegerParam(context.url.searchParams.get('step')) === 2 ? 2 : 1) : undefined)

  // Resources are needed for step 1 selection and to surface the chosen
  // resource name/description in step 2.
  let needsResources = !creating || !step || step === 1 || step === 2

  let resources: ResourceOption[] = []

  if (needsResources) {
    if (resourcesCache && Date.now() < resourcesCache.expiresAt) {
      resources = resourcesCache.data
    } else {
      let data = await listResources(context.db)
      resourcesCache = { data, expiresAt: Date.now() + CACHE_TTL_MS }
      resources = data
    }
  }

  // The title autocomplete only appears in step 2; keep the distinct-title
  // query off the grid and step-1 paths. It is scoped to the signed-in user, so
  // it is queried per request rather than cached process-wide.
  let titleSuggestions: string[] = []
  if (creating && step === 2) {
    titleSuggestions = await listAppointmentTitleSuggestions(context.db, { userId })
  }

  let isAdmin = !!(context.auth?.ok && context.auth.identity.role === 'admin')
  for (let r of rows) {
    let apptStartMs = Number(r.date) + r.start_min * 60000
    let isWithinGracePeriod = r.created_at
      ? Date.now() - Number(r.created_at) < 10 * 60 * 1000
      : false
    r.blocked = !isAdmin && !isWithinHours(apptStartMs, 24) && !isWithinGracePeriod
  }
  let rawWizardResourceId =
    overrides?.wizardResourceId ?? (context.url.searchParams.get('resource_id') || undefined)
  let parsedWizardResourceId = parseId(rawWizardResourceId)
  let wizardResourceId =
    parsedWizardResourceId !== undefined && parsedWizardResourceId > 0
      ? String(parsedWizardResourceId)
      : undefined
  let wizardResourceName: string | undefined
  let wizardResourceDescription: string | undefined
  if (wizardResourceId) {
    let selected = resources.find((r) => String(r.id) === wizardResourceId)
    if (selected) {
      wizardResourceName = selected.name
      wizardResourceDescription = selected.description
    }
  }
  let weekStartRaw =
    overrides?.weekStart !== undefined
      ? String(overrides.weekStart)
      : context.url.searchParams.get('week_start') || undefined
  let parsedWeekStart = parseTimestampParam(weekStartRaw)
  let weekStart = parsedWeekStart ?? (creating && step === 2 ? getCurrentWeekMonday() : undefined)

  let daysWithSlots: DayWithSlots[] | undefined

  if (creating && step === 2 && parsedWizardResourceId !== undefined) {
    let resourceIdNum = parsedWizardResourceId
    let resourceExists = await checkResourceExists(context.db, resourceIdNum)
    if (resourceExists) {
      let baseWeek = weekStart!
      let explicitlyRequestedWeek = parsedWeekStart !== undefined
      // When the user lands on the default (current) week it can already have
      // no bookable slots (e.g. its offerings are in the past). Auto-advance to
      // the nearest week that actually has free slots so the wizard never shows
      // an empty time-picker on first load. Explicit week navigation is left
      // alone so the ◀/▶ buttons keep behaving predictably.
      let probeWeeks = explicitlyRequestedWeek ? 1 : 6
      let slots: DayWithSlots[] = []
      if (probeWeeks > 1) {
        // Cheap guard against the worst case: a resource with no offerings in
        // the whole horizon (e.g. a test fixture with no schedule) would run the
        // per-week probe ~probeWeeks times. One range query lets us bail out.
        let horizonEnd = baseWeek + probeWeeks * 7 * 86_400_000
        let horizonOfferings = await listOfferingsByDayRange(
          context.db,
          baseWeek,
          horizonEnd,
          resourceIdNum,
        )
        if (horizonOfferings.length > 0) {
          for (let i = 0; i < probeWeeks; i++) {
            let ws = baseWeek + i * 7 * 86_400_000
            slots = await loadWeekSlots(context.db, resourceIdNum, ws)
            if (slots.length > 0) {
              weekStart = ws
              break
            }
          }
        }
      } else {
        slots = await loadWeekSlots(context.db, resourceIdNum, baseWeek)
      }
      daysWithSlots = slots
    }
  }

  // Load row for delete confirmation
  let deletingRow: AppointmentsNewRow | null =
    overrides?.deletingRow !== undefined ? overrides.deletingRow : null
  if (!deletingRow && deletingParam != null) {
    deletingRow = (await getAppointmentForDelete(context.db, String(deletingParam), userId)) ?? null
    if (deletingRow) {
      let apptStartMs = Number(deletingRow.date) + deletingRow.start_min * 60000
      let isWithinGracePeriod = deletingRow.created_at
        ? Date.now() - Number(deletingRow.created_at) < 10 * 60 * 1000
        : false
      deletingRow.blocked = !isAdmin && !isWithinHours(apptStartMs, 24) && !isWithinGracePeriod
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
    sortColumn: column,
    sortDirection: direction,
    filter,
    period,
    status,
    resources,
    deletingRow,
    creating,
    error,
    formValues,
    fieldErrors,
    formError,
    step,
    wizardResourceId,
    wizardResourceName,
    wizardResourceDescription,
    weekStart,
    daysWithSlots,
    titleSuggestions,
  }
}

/** True when the request addresses the appointments-new content frame. */
function isAppointmentsNewFrameRequest(context: Pick<AppContext, 'request'>): boolean {
  return isFrameTargeted(context.request, frames.appointmentsNewContent)
}

/**
 * Renders the page body. A frame request gets the fragment alone (no `Layout`
 * and no nested frame); any other response wraps the body in the document shell.
 *
 * The inline shape matters for a full-document POST: the frame's content is
 * resolved by a separate GET that never sees the POST's validation state, so
 * rendering a `<Frame>` here would silently drop field errors on a no-JS submit.
 */
function renderAppointmentsNewPage(
  context: Pick<AppContext, 'request' | 'render'>,
  data: AppointmentsNewPageData,
  init?: ResponseInit,
): Response {
  let page = (
    <AppointmentsNewPage
      rows={data.rows}
      offset={data.offset}
      hasMore={data.hasMore}
      prevOffset={data.prevOffset}
      nextOffset={data.nextOffset}
      sortColumn={data.sortColumn}
      sortDirection={data.sortDirection}
      filter={data.filter}
      period={data.period}
      status={data.status}
      deletingRow={data.deletingRow}
      creating={data.creating}
      resources={data.resources}
      error={data.error}
      formValues={data.formValues}
      fieldErrors={data.fieldErrors}
      formError={data.formError}
      step={data.step}
      wizardResourceId={data.wizardResourceId}
      wizardResourceName={data.wizardResourceName}
      wizardResourceDescription={data.wizardResourceDescription}
      weekStart={data.weekStart}
      daysWithSlots={data.daysWithSlots}
      titleSuggestions={data.titleSuggestions}
    />
  )

  if (isAppointmentsNewFrameRequest(context)) {
    // The create PRG redirect follows in-frame (frameRedirects), so the
    // one-shot success flash must render in this fragment — the document
    // Layout is not part of a frame response. FlashFragment owns the rule.
    return context.render(<FlashFragment>{page}</FlashFragment>, init)
  }

  return context.render(<Layout>{page}</Layout>, init)
}

export default createController(routes.appointmentsNew, {
  middleware: [requireAuth()],

  actions: {
    async index(context) {
      // A full page renders only the shell and defers the body to the blocking
      // frame, so the frame's own GET is the only place that loads page data
      // (no double query on first paint).
      if (!isAppointmentsNewFrameRequest(context)) {
        let frameSrc = context.url.pathname + context.url.search
        return context.render(
          <Layout>
            <Frame name={frames.appointmentsNewContent} src={frameSrc} />
          </Layout>,
        )
      }

      let auth = context.auth
      let userId = auth.identity.id
      let data = await loadAppointmentsNewPageData(context, userId)
      return renderAppointmentsNewPage(context, data)
    },

    async create(context) {
      let auth = context.auth
      let userId = auth.identity.id
      let formData = context.formData
      let formValues = readFormFieldValues(APPOINTMENTS_NEW_FORM_KEYS, formData)
      let gridValues = gridStateFromFormData(formData)

      let step = formData.get('step') as string | null

      // Combined step 2: validate and create appointment in one submission
      if (step === '2') {
        let resourceIdRaw = formValues.resource_id ?? ''
        let dayStartValue = formData.get('day_start')
        let dayStartRaw = typeof dayStartValue === 'string' ? dayStartValue : ''
        let weekStartValue = formData.get('week_start')
        let weekStartRaw =
          typeof weekStartValue === 'string' && weekStartValue ? weekStartValue : undefined
        let weekStart = parseTimestampParam(weekStartRaw)

        if (!createLimiter.attempt(userId)) {
          let data = await loadAppointmentsNewPageData(context, userId, {
            creating: true,
            step: 2,
            wizardResourceId: resourceIdRaw || undefined,
            weekStart,
            formValues,
            formError: 'Bitte warten Sie, bevor Sie einen weiteren Termin anlegen.',
            ...gridStateOverrides(gridValues),
          })
          return renderAppointmentsNewPage(context, data, { status: 400 })
        }

        // Validate day_start is present (combined "epoch_ms:minutes")
        if (!dayStartRaw.trim()) {
          let data = await loadAppointmentsNewPageData(context, userId, {
            creating: true,
            step: 2,
            wizardResourceId: resourceIdRaw || undefined,
            weekStart,
            formValues,
            fieldErrors: { day_start: 'Bitte wählen Sie eine Uhrzeit aus.' },
            ...gridStateOverrides(gridValues),
          })
          return renderAppointmentsNewPage(context, data, { status: 400 })
        }

        // Parse combined "epoch_ms:minutes" value
        let parts = dayStartRaw.split(':')
        if (parts.length !== 2) {
          let data = await loadAppointmentsNewPageData(context, userId, {
            creating: true,
            step: 2,
            wizardResourceId: resourceIdRaw || undefined,
            weekStart,
            formValues,
            fieldErrors: { day_start: 'Ungültiges Format.' },
            ...gridStateOverrides(gridValues),
          })
          return renderAppointmentsNewPage(context, data, { status: 400 })
        }
        let dayMs = parseIntegerParam(parts[0])
        let startMin = parseIntegerParam(parts[1])
        if (
          dayMs === undefined ||
          startMin === undefined ||
          Number.isNaN(new Date(dayMs).getTime())
        ) {
          let data = await loadAppointmentsNewPageData(context, userId, {
            creating: true,
            step: 2,
            wizardResourceId: resourceIdRaw || undefined,
            weekStart,
            formValues,
            fieldErrors: { day_start: 'Ungültiges Format.' },
            ...gridStateOverrides(gridValues),
          })
          return renderAppointmentsNewPage(context, data, { status: 400 })
        }
        let selectedDay = new Date(dayMs)
        // Collapse the submitted timestamp to UTC midnight so the stored date
        // matches both the `appointoffering.day` values and the exclusion
        // constraint's `date WITH =` comparison.
        let normalizedDayMs = Date.UTC(
          selectedDay.getUTCFullYear(),
          selectedDay.getUTCMonth(),
          selectedDay.getUTCDate(),
        )
        let dateStr = new Date(normalizedDayMs).toISOString().split('T')[0]!

        // Create a modified formData with date and start_min for schema validation
        let createFormData = new FormData()
        for (let [key, val] of formData) {
          createFormData.append(key, val)
        }
        createFormData.set('date', dateStr)
        createFormData.set('start_min', String(startMin))

        let result = s.parseSafe(appointmentsNewSaveSchema, createFormData)

        if (!result.success) {
          // The combined step-2 form exposes `day_start` (date + minutes) and
          // `title`; schema issues for its split helper fields must map back to
          // a control that is actually rendered, or the 400 response silently
          // drops the error (guide 11 §"Return validation failures with the
          // form"). A missing resource cannot reopen step 2, so show it on the
          // step-1 resource picker instead.
          let {
            resource_id: resourceError,
            date: dateError,
            start_min: startError,
            ...other
          } = issuesToFieldErrors(result.issues)
          let fieldErrors: Record<string, string> = { ...other }
          let timeError = startError ?? dateError
          if (timeError) fieldErrors.day_start = timeError
          let formError = resourceError ? 'Ressource ist erforderlich.' : undefined
          let data = await loadAppointmentsNewPageData(context, userId, {
            creating: true,
            step: 2,
            wizardResourceId: resourceIdRaw || undefined,
            weekStart,
            formValues,
            fieldErrors,
            ...(formError !== undefined ? { formError } : {}),
            ...gridStateOverrides(gridValues),
          })
          return renderAppointmentsNewPage(context, data, { status: 400 })
        }

        let { resource_id, title, start_min } = result.value
        if (!(await checkResourceExists(context.db, resource_id))) {
          let data = await loadAppointmentsNewPageData(context, userId, {
            creating: true,
            step: 2,
            wizardResourceId: String(resource_id),
            weekStart,
            formValues,
            formError: 'Ressource nicht gefunden.',
            ...gridStateOverrides(gridValues),
          })
          return renderAppointmentsNewPage(context, data, { status: 400 })
        }
        let end_min = start_min + 60

        let appointmentStartMs = normalizedDayMs + start_min * 60000
        if (appointmentStartMs <= Date.now()) {
          let data = await loadAppointmentsNewPageData(context, userId, {
            creating: true,
            step: 2,
            wizardResourceId: resourceIdRaw || undefined,
            weekStart,
            formValues,
            formError: 'Termine in der Vergangenheit können nicht erstellt oder bearbeitet werden.',
            ...gridStateOverrides(gridValues),
          })
          return renderAppointmentsNewPage(context, data, { status: 400 })
        }

        // The wizard's step-2 POST is a direct create surface: enforce the
        // same configured-offering check as the JSON appointment route, not
        // just resource existence and the future check.
        let bookable = await isSlotBookable(
          context.db,
          normalizedDayMs,
          resource_id,
          start_min,
          end_min,
        )
        if (!bookable) {
          let data = await loadAppointmentsNewPageData(context, userId, {
            creating: true,
            step: 2,
            wizardResourceId: resourceIdRaw || undefined,
            weekStart,
            formValues,
            formError: 'Dieser Zeitpunkt ist nicht buchbar.',
            ...gridStateOverrides(gridValues),
          })
          return renderAppointmentsNewPage(context, data, { status: 400 })
        }

        let during = `[${start_min},${end_min})`
        let now = Date.now()

        try {
          await createAppointmentRecord(context.db, {
            userId,
            resourceId: resource_id,
            title,
            dayMs: normalizedDayMs,
            during,
            now,
          })
        } catch (error: unknown) {
          if (isExclusionConstraintError(error)) {
            let data = await loadAppointmentsNewPageData(context, userId, {
              creating: true,
              step: 2,
              wizardResourceId: resourceIdRaw || undefined,
              weekStart,
              formValues,
              formError: 'Dieser Zeitraum überschneidet sich mit einem bestehenden Termin.',
              ...gridStateOverrides(gridValues),
            })
            return renderAppointmentsNewPage(context, data, { status: 400 })
          }
          throw error
        }

        appointmentChannel.broadcast('invalidate')

        flashSuccess(context.session, 'Termin angelegt.')

        let params = gridStateToParams({
          ...gridValues,
          period: '',
          filter: '',
          offset: '',
          status: '',
        })
        let qs = params.toString()
        return redirect(routes.appointmentsNew.index.href() + (qs ? '?' + qs : ''), 303)
      }

      // No valid step — redirect to step 1 (resource cards)
      return redirect(routes.appointmentsNew.index.href() + '?creating=true', 303)
    },

    // The frame commits the DELETE action path as its src; a reload must land
    // back on the grid instead of 404ing (guide 07 §"Navigate a frame with a form").
    async destroyResolve(_context) {
      return redirect(routes.appointmentsNew.index.href(), 303)
    },

    async destroy(context) {
      let auth = context.auth
      let userId = auth.identity.id
      let id = context.params.id
      let formData = context.formData

      if (!deleteLimiter.attempt(userId)) {
        return errorRedirectDestroy(formData, 'Bitte warten Sie, bevor Sie einen Termin löschen.')
      }

      if (id === undefined || parseId(id) === undefined) {
        return errorRedirectDestroy(formData, 'Ungültige ID.')
      }

      let row = await getAppointmentRow(context.db, id, userId)
      if (!row) {
        return errorRedirectDestroy(formData, 'Eintrag nicht gefunden.')
      }
      let appointmentStartMs = Number(row.date) + row.start_min * 60000
      let isWithinGracePeriod = Date.now() - Number(row.created_at) < 10 * 60 * 1000
      if (
        !isWithinHours(appointmentStartMs, 24) &&
        !isWithinGracePeriod &&
        auth.identity.role !== 'admin'
      ) {
        return errorRedirectDestroy(
          formData,
          'Termine können nur bis 24 Stunden vor Beginn bearbeitet oder gelöscht werden.',
        )
      }

      try {
        let deleted = await deleteAppointmentRecord(context.db, id, userId)
        if (!deleted) {
          return errorRedirectDestroy(formData, 'Eintrag nicht gefunden.')
        }
      } catch (error: unknown) {
        if (isConstraintViolation(error)) {
          return errorRedirectDestroy(
            formData,
            'Dieser Termin kann nicht gelöscht werden, da noch Verweise darauf bestehen.',
          )
        }
        throw error
      }

      appointmentChannel.broadcast('invalidate')

      flashSuccess(context.session, 'Termin gelöscht.')

      let params = gridStateToParams({
        ...gridStateFromFormData(formData),
        period: '',
        filter: '',
        offset: '',
        status: '',
      })
      let qs = params.toString()
      return redirect(routes.appointmentsNew.index.href() + (qs ? '?' + qs : ''), 303)
    },

    async events(context) {
      return appointmentChannel.subscribe(context.request)
    },
  },
})
