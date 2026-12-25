import { createController } from 'remix/router'
import { and, isNull } from 'remix/data-table'
import * as s from 'remix/data-schema'
import { max, maxLength, min, minLength } from 'remix/data-schema/checks'
import { getCsrfToken } from 'remix/middleware/csrf'

import {
  listAppointmentsByWeek,
  createAppointment,
  updateAppointment,
  deleteAppointment,
  AppointmentError,
  AppointmentCollisionError,
  isExclusionViolation,
} from '../../data/appointments.ts'
import {
  listAppointTypes,
  createAppointType,
  updateAppointType,
  deleteAppointType,
  AppointTypeError,
} from '../../data/appointtypes.ts'
import { listOfferingsByWeek, isSlotBookable } from '../../data/appointofferings.ts'
import { parseId } from '../../utils/ids.ts'
import { isDateInPast, isoWeeksInYear } from '../../utils/date-utils.ts'
import { listResources } from '../../data/resources.ts'
import { appointments } from '../../data/schema.ts'
import { listUserEmails, createAppointmentFromType } from '../../data/appointment.ts'
import { AppointmentPage } from '../../ui/appointment-page.tsx'
import { AppointTypePanel } from '../../ui/appointtype-panel.browser.tsx'
import { appointmentChannel } from '../../utils/appointments-sse.ts'
import { createRateLimiter } from '../../utils/rate-limiter.ts'
import { envPositiveNumber } from '../../config.ts'
import { issuesToFieldErrors, trimmedText } from '../../utils/schema-utils.ts'
import { requireAuth } from '../../middleware/auth.ts'
import { fragmentResponseInit } from '../../utils/fragment-response.ts'
import { frames, routes } from '../../routes.ts'
import { isFrameTargeted } from '../../utils/frame-target.ts'

const MINUTES_IN_DAY = 1440
const MINIMUM_DURATION = 15

// ── Appointment ──

const RATE_LIMIT_MS = envPositiveNumber('APPOINTMENT_RATE_LIMIT_MS', 1000)
const appointmentCreateLimiter = createRateLimiter({ windowMs: RATE_LIMIT_MS, perUser: true })
const appointmentUpdateLimiter = createRateLimiter({ windowMs: RATE_LIMIT_MS, perUser: true })
const appointmentDeleteLimiter = createRateLimiter({ windowMs: RATE_LIMIT_MS, perUser: true })

const wholeNumber = s
  .number()
  .refine((value) => Number.isSafeInteger(value), 'Expected a whole number.')
const minuteOfDay = wholeNumber.pipe(min(0), max(MINUTES_IN_DAY))
const positiveResourceId = wholeNumber.refine((value) => value > 0, 'Invalid resource ID.')

const appointmentCreateSchema = s.object({
  title: trimmedText().pipe(minLength(1), maxLength(80)),
  date: wholeNumber,
  start_min: minuteOfDay,
  end_min: minuteOfDay,
  resource_id: positiveResourceId,
})

const appointmentUpdateSchema = s.object({
  title: s.optional(trimmedText().pipe(minLength(1), maxLength(80))),
  date: s.optional(wholeNumber),
  start_min: s.optional(minuteOfDay),
  end_min: s.optional(minuteOfDay),
  resource_id: s.optional(positiveResourceId),
})

function getMondayOfWeek(year: number, week: number): number {
  let jan4 = new Date(Date.UTC(year, 0, 4))
  let dayOfWeek = jan4.getUTCDay() || 7
  let jan4Monday = jan4.getTime() - (dayOfWeek - 1) * 86_400_000
  return jan4Monday + (week - 1) * 7 * 86_400_000
}

function getWeekNumber(date: Date): { year: number; week: number } {
  let target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  let dayOfWeek = target.getUTCDay() || 7
  target.setUTCDate(target.getUTCDate() + 4 - dayOfWeek)
  let yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1))
  let week = Math.ceil(((target.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7)
  return { year: target.getUTCFullYear(), week }
}

function clampYear(year: number): number {
  if (year < 2026) return 2026
  if (year > 2030) return 2030
  return year
}

function clampWeek(week: number, year?: number): number {
  if (week < 1) return 1
  let maxWeek = year !== undefined ? isoWeeksInYear(year) : 53
  if (week > maxWeek) return maxWeek
  return week
}

const DAY_NAMES = [
  'Montag',
  'Dienstag',
  'Mittwoch',
  'Donnerstag',
  'Freitag',
  'Samstag',
  'Sonntag',
] as const

function weekDates(mondayMs: number): Array<{ dayName: string; date: number; dateStr: string }> {
  let days: Array<{ dayName: string; date: number; dateStr: string }> = []
  for (let i = 0; i < 7; i++) {
    let ms = mondayMs + i * 86_400_000
    let d = new Date(ms)
    days.push({
      dayName: DAY_NAMES[i]!,
      date: ms,
      dateStr: `${d.getUTCDate()}.${d.getUTCMonth() + 1}.`,
    })
  }
  return days
}

export const appointment = createController(routes.appointment, {
  middleware: [requireAuth()],

  actions: {
    async index(context) {
      let auth = context.auth
      let currentUser = auth.identity
      let currentUserId = currentUser.id
      let isAdmin = currentUser.role === 'admin'

      let now = new Date()
      let current = getWeekNumber(now)
      let yearParam = context.url.searchParams.get('year')
      let weekParam = context.url.searchParams.get('week')
      let resourceIdParam = context.url.searchParams.get('resource_id')

      let parsedYear = parseId(yearParam)
      let parsedWeek = parseId(weekParam)
      let parsedResourceId = parseId(resourceIdParam)

      let selectedYear = parsedYear === undefined ? clampYear(current.year) : clampYear(parsedYear)
      let selectedWeek =
        parsedWeek === undefined ? clampWeek(current.week) : clampWeek(parsedWeek, selectedYear)

      let mondayMs = getMondayOfWeek(selectedYear, selectedWeek)
      let nextMondayMs = mondayMs + 7 * 86_400_000
      let days = weekDates(mondayMs)

      let allResources = await listResources(context.db)
      let selectedResourceId =
        parsedResourceId !== undefined && parsedResourceId > 0
          ? parsedResourceId
          : (allResources[0]?.id ?? 0)
      let appts = await listAppointmentsByWeek(
        context.db,
        mondayMs,
        nextMondayMs,
        selectedResourceId,
        isAdmin ? undefined : { userId: currentUserId },
      )

      if (isAdmin && appts.length > 0) {
        let adminUserIds = appts
          .map((a) => a.user_id)
          .filter((id): id is number => id !== undefined)
        let userIds = [...new Set(adminUserIds)]
        let rows = await listUserEmails(context.db, userIds)
        let emailMap = new Map(rows.map((r) => [r.id, r.email]))
        for (let appt of appts as Array<Record<string, unknown>>) {
          appt.user_email = emailMap.get(appt.user_id as number) ?? ''
        }
      }

      let offerings = await listOfferingsByWeek(
        context.db,
        mondayMs,
        nextMondayMs,
        selectedResourceId,
      )

      let isFrame = isFrameTargeted(context.request, frames.appointmentContent)

      return context.render(
        <AppointmentPage
          isFrame={isFrame}
          year={selectedYear}
          week={selectedWeek}
          days={days}
          appointments={appts}
          offerings={offerings}
          resources={allResources}
          selectedResourceId={selectedResourceId}
          csrfToken={getCsrfToken(context)}
          currentUserId={currentUserId}
          isAdmin={isAdmin}
        />,
      )
    },

    async create(context) {
      let auth = context.auth
      let userId = auth.identity.id

      if (process.env.NODE_ENV !== 'test' && !appointmentCreateLimiter.attempt(userId)) {
        return context.json(
          { error: 'Too many requests. Please wait before creating another appointment.' },
          { status: 429 },
        )
      }

      let body = context.jsonBody as Record<string, unknown> | undefined

      if (!body) {
        return context.json({ error: 'Expected a valid JSON request body.' }, { status: 400 })
      }

      if (typeof body.typeId === 'number') {
        let typeId = body.typeId
        let date = body.date
        let startMin = body.start_min
        let resourceId = body.resource_id
        if (typeof date !== 'number' || typeof startMin !== 'number') {
          return context.json(
            { error: 'date and start_min are required with typeId.' },
            { status: 400 },
          )
        }
        if (typeof resourceId !== 'number') {
          return context.json({ error: 'resource_id is required.' }, { status: 400 })
        }
        if (
          !Number.isSafeInteger(typeId) ||
          typeId < 1 ||
          !Number.isSafeInteger(date) ||
          !Number.isSafeInteger(startMin) ||
          startMin < 0 ||
          startMin > MINUTES_IN_DAY - 15 ||
          !Number.isSafeInteger(resourceId) ||
          resourceId < 1
        ) {
          return context.json({ error: 'Invalid booking parameters.' }, { status: 400 })
        }

        if (isDateInPast(date)) {
          return context.json(
            {
              error: 'Termine in der Vergangenheit können nicht erstellt oder bearbeitet werden.',
            },
            { status: 422 },
          )
        }

        let bookable = await isSlotBookable(context.db, date, resourceId, startMin, startMin + 15)
        if (!bookable) {
          return context.json({ error: 'Slot is not bookable.' }, { status: 403 })
        }

        let now = Date.now()
        try {
          let id = await createAppointmentFromType(context.db, {
            date,
            startMin,
            now,
            typeId,
            userId,
            resourceId,
          })

          if (!id) {
            return context.json(
              { error: 'Appointment type not found or access denied.' },
              { status: 404 },
            )
          }

          appointmentChannel.broadcast('invalidate')
          return context.json({ id }, { status: 201 })
        } catch (error) {
          if (isExclusionViolation(error)) {
            return context.json(
              { error: 'Time slot already taken.', code: 'collision' },
              { status: 409 },
            )
          }
          throw error
        }
      }

      let parsed = s.parseSafe(appointmentCreateSchema, body)
      if (!parsed.success) {
        return context.json(
          { error: 'Validation failed.', errors: issuesToFieldErrors(parsed.issues) },
          { status: 400 },
        )
      }

      if (parsed.value.end_min - parsed.value.start_min < MINIMUM_DURATION) {
        return context.json(
          { error: `Minimum duration is ${MINIMUM_DURATION} minutes.` },
          { status: 400 },
        )
      }

      let bookable = await isSlotBookable(
        context.db,
        parsed.value.date,
        parsed.value.resource_id,
        parsed.value.start_min,
        parsed.value.end_min,
      )
      if (!bookable) {
        return context.json({ error: 'Slot is not bookable.' }, { status: 403 })
      }

      try {
        let appt = await createAppointment(context.db, userId, parsed.value)
        appointmentChannel.broadcast('invalidate')
        return context.json({ appointment: appt }, { status: 201 })
      } catch (error) {
        if (error instanceof AppointmentCollisionError) {
          return context.json({ error: error.message, code: 'collision' }, { status: error.status })
        }
        throw error
      }
    },

    async update(context) {
      let auth = context.auth
      let currentUser = auth.identity
      let userId = currentUser.id
      let isAdmin = currentUser.role === 'admin'

      if (process.env.NODE_ENV !== 'test' && !appointmentUpdateLimiter.attempt(userId)) {
        return context.json(
          { error: 'Too many requests. Please wait before updating.' },
          { status: 429 },
        )
      }

      let appointmentId = parseId(context.params.id)
      if (appointmentId === undefined) {
        return context.json({ error: 'Invalid appointment ID.' }, { status: 400 })
      }

      let body = context.jsonBody

      if (!body) {
        return context.json({ error: 'Expected a valid JSON request body.' }, { status: 400 })
      }

      let parsed = s.parseSafe(appointmentUpdateSchema, body)
      if (!parsed.success) {
        return context.json(
          { error: 'Validation failed.', errors: issuesToFieldErrors(parsed.issues) },
          { status: 400 },
        )
      }

      let hasSlotChange =
        parsed.value.date !== undefined ||
        parsed.value.start_min !== undefined ||
        parsed.value.end_min !== undefined ||
        parsed.value.resource_id !== undefined
      if (hasSlotChange) {
        let apptQuery: { id: number; user_id?: number } = { id: appointmentId }
        if (!isAdmin) apptQuery.user_id = userId
        let current = await context.db.findOne(appointments, {
          where: and(apptQuery, isNull('deleted_at')),
        })
        if (!current) {
          return context.json({ error: 'Appointment not found.' }, { status: 404 })
        }
        let mergedDate = parsed.value.date ?? Number(current.date)
        let mergedStartMin = parsed.value.start_min ?? (current.start_min as number)
        let mergedEndMin = parsed.value.end_min ?? (current.end_min as number)
        let mergedResourceId = parsed.value.resource_id ?? (current.resource_id as number)

        // A partial update (e.g. only start_min) is merged with the stored
        // bounds, so the duration rule must run on the merged values too —
        // otherwise a one-sided edit could produce an invalid slot that fails
        // later inside the table hook as an unhandled 500.
        if (mergedEndMin - mergedStartMin < MINIMUM_DURATION) {
          return context.json(
            { error: `Minimum duration is ${MINIMUM_DURATION} minutes.` },
            { status: 400 },
          )
        }

        let bookable = await isSlotBookable(
          context.db,
          mergedDate,
          mergedResourceId,
          mergedStartMin,
          mergedEndMin,
        )
        if (!bookable) {
          return context.json({ error: 'Slot is not bookable.' }, { status: 403 })
        }
      }

      try {
        let appt = await updateAppointment(
          context.db,
          userId,
          appointmentId,
          parsed.value,
          isAdmin ? { adminBypass: true } : undefined,
        )
        appointmentChannel.broadcast('invalidate')
        return context.json({ appointment: appt })
      } catch (error) {
        if (error instanceof AppointmentError) {
          return context.json({ error: error.message }, { status: error.status })
        }
        throw error
      }
    },

    async destroy(context) {
      let auth = context.auth
      let currentUser = auth.identity
      let userId = currentUser.id
      let isAdmin = currentUser.role === 'admin'

      if (process.env.NODE_ENV !== 'test' && !appointmentDeleteLimiter.attempt(userId)) {
        return context.json(
          { error: 'Too many requests. Please wait before deleting.' },
          { status: 429 },
        )
      }

      let appointmentId = parseId(context.params.id)
      if (appointmentId === undefined) {
        return context.json({ error: 'Invalid appointment ID.' }, { status: 400 })
      }

      try {
        await deleteAppointment(
          context.db,
          userId,
          appointmentId,
          isAdmin ? { adminBypass: true } : undefined,
        )
        appointmentChannel.broadcast('invalidate')
        return context.json({ deleted: true })
      } catch (error) {
        if (error instanceof AppointmentError) {
          return context.json({ error: error.message }, { status: error.status })
        }
        throw error
      }
    },

    async events(context) {
      return appointmentChannel.subscribe(context.request)
    },
  },
})

// ── AppointTypes ──

const appointTypeCreateSchema = s.object({
  title: trimmedText().pipe(minLength(1), maxLength(80)),
})

const appointTypeUpdateSchema = s.object({
  title: s.optional(trimmedText().pipe(minLength(1), maxLength(80))),
})

export const appointmentTypes = createController(routes.appointment.types, {
  middleware: [requireAuth()],

  actions: {
    async index(context) {
      let auth = context.auth
      let userId = auth.identity.id

      let types = await listAppointTypes(context.db, userId)
      let csrfToken = getCsrfToken(context)

      return context.render(
        <AppointTypePanel
          csrfToken={csrfToken}
          types={types}
          appointmentTypesHref={routes.appointment.types.index.href()}
        />,
        fragmentResponseInit(),
      )
    },

    async create(context) {
      let auth = context.auth
      let userId = auth.identity.id

      let body = context.jsonBody

      if (!body) {
        return context.json({ error: 'Expected a valid JSON request body.' }, { status: 400 })
      }

      let parsed = s.parseSafe(appointTypeCreateSchema, body)
      if (!parsed.success) {
        return context.json(
          { error: 'Validation failed.', errors: issuesToFieldErrors(parsed.issues) },
          { status: 400 },
        )
      }

      let type = await createAppointType(context.db, userId, parsed.value)
      return context.json({ type }, { status: 201 })
    },

    async update(context) {
      let auth = context.auth
      let userId = auth.identity.id
      let typeId = parseId(context.params.id)
      if (typeId === undefined) {
        return context.json({ error: 'Invalid type ID.' }, { status: 400 })
      }

      let body = context.jsonBody

      if (!body) {
        return context.json({ error: 'Expected a valid JSON request body.' }, { status: 400 })
      }

      let parsed = s.parseSafe(appointTypeUpdateSchema, body)
      if (!parsed.success) {
        return context.json(
          { error: 'Validation failed.', errors: issuesToFieldErrors(parsed.issues) },
          { status: 400 },
        )
      }

      try {
        let type = await updateAppointType(context.db, userId, typeId, parsed.value)
        return context.json({ type })
      } catch (error) {
        if (error instanceof AppointTypeError) {
          return context.json({ error: error.message }, { status: error.status })
        }
        throw error
      }
    },

    async destroy(context) {
      let auth = context.auth
      let userId = auth.identity.id
      let typeId = parseId(context.params.id)
      if (typeId === undefined) {
        return context.json({ error: 'Invalid type ID.' }, { status: 400 })
      }

      try {
        await deleteAppointType(context.db, userId, typeId)
        return context.json({ deleted: true })
      } catch (error) {
        if (error instanceof AppointTypeError) {
          return context.json({ error: error.message }, { status: error.status })
        }
        throw error
      }
    },
  },
})
