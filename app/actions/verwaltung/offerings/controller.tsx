import * as s from 'remix/data-schema'
import * as f from 'remix/data-schema/form-data'
import { createController } from 'remix/router'
import { redirect } from 'remix/response/redirect'

import { isConstraintViolation, isExclusionConstraintError } from '../../../utils/db-errors.ts'
import { logAdminAction, logAdminActionStrict } from '../../../data/audit-log.ts'
import type { Database } from 'remix/data-table'
import type { AppContext } from '../../../types/context.ts'
import { requireAuth } from '../../../middleware/auth.ts'
import { requireAdmin } from '../../../middleware/admin.ts'
import { renderVerwaltungPage } from '../../../ui/verwaltung-layout.tsx'
import { routes } from '../../../routes.ts'
import { parseId } from '../../../utils/ids.ts'
import { parseOffsetParam } from '../../../utils/query-params.ts'
import { isDateInPast, isoWeeksInYear } from '../../../utils/date-utils.ts'
import Holidays from 'date-holidays'
import { offeringSaveSchema, OFFERING_FORM_KEYS } from '../../../utils/offering-schema.ts'
import { issuesToFieldErrors, readFormFieldValues } from '../../../utils/schema-utils.ts'
import { parseSort } from '../../../utils/sort-params.ts'
import {
  editPanelRedirect,
  editingRedirect,
  gridStateFromFormData,
  gridStateToParams,
  gridStateOverrides,
} from '../../../utils/grid-state.ts'
import { getAdminIdentity } from '../../../utils/context.ts'

import { AdminOfferingsPage } from '../../../ui/admin-offerings-page.tsx'
import { appointofferings, resources } from '../../../data/schema.ts'
import { getConfig, upsertConfig, generateWeek } from '../../../data/offering-configs.ts'
import type { OfferingConfig } from '../../../data/offering-configs.ts'
import { getPageSize, getPageSizeOverride, PAGE_SIZE_KEYS } from '../../../utils/get-page-size.ts'
import type { PageSizeKey } from '../../../utils/get-page-size.ts'

import {
  listOfferings,
  fetchOfferingEditRow,
  listResources,
  createOffering,
  updateOffering,
  deleteOffering,
  restoreOffering,
  listResourceIdsWithConfigs,
  deletePastOfferings,
  countPastOfferings,
} from '../../../data/offerings-queries.ts'
import type { OfferingRow, OfferingsResourceOption } from '../../../data/offerings-queries.ts'
import { flashError, flashSuccess } from '../../../utils/flash.ts'
import {
  OFFERINGS_UNDO_KEY,
  VERWALTUNG_RESTORE_FOCUS_KEY,
  parsePendingRestoreFocus,
  parsePendingRowUndo,
  type PendingRowUndo,
} from '../../../utils/verwaltung-undo.ts'

const hd = new Holidays('DE', 'rp')

// ═══════════════════════════════════════════════════════════════════
// Offerings
// ═══════════════════════════════════════════════════════════════════

const OFFERINGS_PAGE_SIZE = 12

const OFFERING_CONFIG_DAY_KEYS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const

const OFFERING_CONFIG_FORM_KEYS = [
  'resource_id',
  ...OFFERING_CONFIG_DAY_KEYS.flatMap((key) => [`${key}_enabled`, `${key}_start`, `${key}_end`]),
] as const

const OFFERINGS_SORTABLE_FIELDS = [
  'ao.id',
  'ao.day',
  'ao.resource_id',
  'r.description',
  'ao.during',
  'ao.created_at',
  'ao.updated_at',
] as const

interface OfferingPageData {
  rows: OfferingRow[]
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
  editRow: OfferingRow | null
  creating: boolean
  resources: OfferingsResourceOption[]
  error: string | undefined
  configResourceId: number | undefined
  offeringConfig: OfferingConfig | undefined
  addWeek: boolean
  pastCount: number
  formValues?: Record<string, string> | undefined
  fieldErrors?: Record<string, string> | undefined
  formError?: string | undefined
  pendingUndo?: PendingRowUndo | undefined
  restoredRowId?: number | undefined
}

type Undefinable<T> = { [K in keyof T]: T[K] | undefined }

async function loadOfferingPageData(
  context: Pick<AppContext, 'db' | 'session' | 'url'>,
  overrides?: Undefinable<
    Partial<
      Pick<
        OfferingPageData,
        | 'creating'
        | 'editRow'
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
        | 'configResourceId'
        | 'addWeek'
        | 'pendingUndo'
        | 'restoredRowId'
      >
    >
  >,
): Promise<OfferingPageData> {
  let pageKey = PAGE_SIZE_KEYS.verwaltungOfferings
  let effectivePageSize = getPageSize(context.session, OFFERINGS_PAGE_SIZE, pageKey)
  let pageSizeOverride = getPageSizeOverride(context.session, pageKey)
  let offset = overrides?.offset ?? parseOffsetParam(context.url.searchParams.get('offset'))
  let filter = (overrides?.filter ?? context.url.searchParams.get('filter')) || undefined
  let period = (overrides?.period ?? context.url.searchParams.get('period')) || undefined
  let status = overrides?.status ?? (context.url.searchParams.get('status') || undefined)

  let { column, direction } = overrides?.sortColumn
    ? { column: overrides.sortColumn, direction: overrides.sortDirection ?? ('asc' as const) }
    : parseSort(context.url, {
        allowedColumns: OFFERINGS_SORTABLE_FIELDS,
        defaultColumn: 'ao.day',
        defaultDirection: 'asc',
      })

  let [{ rows, hasMore }, resourceOptions, pastCount] = await Promise.all([
    listOfferings(context.db, {
      offset,
      pageSize: effectivePageSize,
      column,
      direction,
      filter,
      period,
      status,
    }),
    listResources(context.db),
    countPastOfferings(context.db),
  ])

  let editingParam =
    overrides?.editRow !== undefined ? null : context.url.searchParams.get('editing')
  let editingRowId = parseId(editingParam)
  let editRow = overrides?.editRow ?? null
  if (!editRow && editingRowId !== undefined && editingRowId > 0) {
    editRow = await fetchOfferingEditRow(context.db, String(editingRowId))
  }

  let creating = overrides?.creating ?? context.url.searchParams.get('creating') === 'true'

  let error = (overrides?.error ?? context.url.searchParams.get('error')) || undefined
  let formValues = overrides?.formValues ?? undefined
  let fieldErrors = overrides?.fieldErrors ?? undefined
  let formError = overrides?.formError ?? undefined

  let configResourceId =
    overrides?.configResourceId ?? parseId(context.url.searchParams.get('config'))
  let addWeek = overrides?.addWeek ?? context.url.searchParams.get('addweek') === 'true'

  let offeringConfig: OfferingConfig | null = null
  if (configResourceId !== undefined && configResourceId > 0) {
    offeringConfig = await getConfig(context.db, configResourceId)
  }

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
    editRow,
    creating,
    resources: resourceOptions,
    error,
    configResourceId:
      configResourceId !== undefined && configResourceId > 0 ? configResourceId : undefined,
    offeringConfig: offeringConfig ?? undefined,
    addWeek,
    pastCount,
    formValues,
    fieldErrors,
    formError,
    pendingUndo: overrides?.pendingUndo,
    restoredRowId: overrides?.restoredRowId,
  }
}

function renderOfferingsPage(
  context: { render: AppContext['render'] },
  data: OfferingPageData,
  init?: ResponseInit,
): Response {
  return renderVerwaltungPage(context.render, <AdminOfferingsPage {...data} />, {
    init,
    title: 'Angebote – Verwaltung',
    fullHeight: !data.editRow && !data.creating,
  })
}

/**
 * The offerings grid as the index route renders it. `index` and the two panel
 * resolve twins share this entry point so a frame reload of a committed POST
 * path shows the same page as a fresh GET (query parsing lives here once).
 */
async function renderOfferingsIndex(
  context: Pick<AppContext, 'db' | 'render' | 'session' | 'url'>,
  overrides?: { pendingUndo?: PendingRowUndo | undefined; restoredRowId?: number | undefined },
): Promise<Response> {
  return renderOfferingsPage(
    context,
    await loadOfferingPageData(
      context,
      overrides
        ? { pendingUndo: overrides.pendingUndo, restoredRowId: overrides.restoredRowId }
        : undefined,
    ),
  )
}

function offeringUndoLabel(row: OfferingRow): string {
  let name = row.resource_name?.trim() || row.resource_description?.trim() || 'Angebot'
  let date = new Date(Number(row.day)).toLocaleDateString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
  return `${name} am ${date}`
}

/** Builds the offerings grid index URL from the submitted grid-state form fields. */
function offeringsGridUrl(formData: FormData): string {
  let params = gridStateToParams(gridStateFromFormData(formData))
  let qs = params.toString()
  return routes.verwaltung.offerings.index.href() + (qs ? '?' + qs : '')
}

const OFFERING_OVERLAP_ERROR = 'Dieser Zeitraum überschneidet sich mit einem bestehenden Angebot.'

interface ValidatedOffering {
  resource_id: number
  day: string
  dayMs: number
  during: string
}

/** A validation failure always carries at least one message (field-level or form-level). */
type OfferingFormError =
  | { fieldErrors: Record<string, string>; formError?: string }
  | { formError: string }

/**
 * Shared validation chain for the create and update actions: schema parse,
 * end-after-start, holiday, and past-date checks run in the same order with
 * the same messages. The exclusion-constraint check can only run after the
 * write — both actions catch it and surface {@link OFFERING_OVERLAP_ERROR}.
 */
async function validateOfferingForm(
  db: Database,
  formData: FormData,
): Promise<{ ok: true; value: ValidatedOffering } | { ok: false; error: OfferingFormError }> {
  let result = s.parseSafe(offeringSaveSchema, formData)
  if (!result.success) {
    return { ok: false, error: { fieldErrors: issuesToFieldErrors(result.issues) } }
  }

  let { resource_id, day, start_min, end_min } = result.value

  let resource = await db.findOne(resources, { where: { id: resource_id } })
  if (!resource) {
    return {
      ok: false,
      error: { fieldErrors: { resource_id: 'Ressource nicht gefunden.' } },
    }
  }

  if (end_min <= start_min) {
    return {
      ok: false,
      error: {
        fieldErrors: { end_min: 'muss nach der Startzeit liegen.' },
        formError: 'muss nach der Startzeit liegen.',
      },
    }
  }

  let dayMs = new Date(day + 'T00:00:00Z').getTime()

  if (hd.isHoliday(new Date(dayMs))) {
    return { ok: false, error: { formError: 'Dieses Datum ist ein Feiertag.' } }
  }

  if (isDateInPast(dayMs)) {
    return {
      ok: false,
      error: {
        formError: 'Angebote in der Vergangenheit können nicht erstellt oder bearbeitet werden.',
      },
    }
  }

  return { ok: true, value: { resource_id, day, dayMs, during: `[${start_min},${end_min})` } }
}

type OfferingAuditEntry = Omit<
  Parameters<typeof logAdminActionStrict>[1],
  'admin_user_id' | 'admin_email'
>

/** Write the audit row inside the caller's mutation transaction. */
async function logOfferingAction(
  tx: Database,
  context: Pick<AppContext, 'auth'>,
  entry: OfferingAuditEntry,
): Promise<void> {
  let authIdentity = getAdminIdentity(context.auth)
  if (authIdentity) {
    await logAdminActionStrict(tx, {
      admin_user_id: authIdentity.id,
      admin_email: authIdentity.email,
      ...entry,
    })
  }
}

/** Bulk week generation has no single transaction to join (see its call site). */
function logOfferingActionBestEffort(
  context: Pick<AppContext, 'db' | 'auth'>,
  entry: OfferingAuditEntry,
): void {
  let authIdentity = getAdminIdentity(context.auth)
  if (authIdentity) {
    // Best-effort: generation tolerates per-resource insert errors, so there
    // is no single mutation transaction for the trail to share.
    void logAdminAction(context.db, {
      admin_user_id: authIdentity.id,
      admin_email: authIdentity.email,
      ...entry,
    })
  }
}

export default createController(routes.verwaltung.offerings, {
  middleware: [requireAuth(), requireAdmin()],

  actions: {
    async index(context) {
      let pendingUndo = parsePendingRowUndo(context.flashUntilRead.get(OFFERINGS_UNDO_KEY))
      let restoredRowId = parsePendingRestoreFocus(
        context.flashUntilRead.get(VERWALTUNG_RESTORE_FOCUS_KEY),
      )
      return renderOfferingsIndex(context, { pendingUndo, restoredRowId })
    },

    // GET twin for the restore frame action path.
    async restoreResolve(context) {
      return renderOfferingsIndex(context)
    },

    // Form action == frame src: the frame commits the PUT/DELETE row-action
    // path (`/verwaltung/offerings/:id`) as its address, so a later reload GETs
    // it. Send the reload to the grid's edit panel (or the plain grid when the
    // row was just deleted) instead of 404ing.
    async show(context) {
      return editPanelRedirect(routes.verwaltung.offerings.index.href(), context.params.id)
    },

    // GET twins for the two panel POST paths. Their POSTs PRG-redirect to the
    // grid, and the frame keeps the action path as its src, so a reload must
    // re-render that same grid rather than fall to a 404.
    async configResolve(context) {
      return renderOfferingsIndex(context)
    },

    async weekResolve(context) {
      return renderOfferingsIndex(context)
    },

    async create(context) {
      let formData = context.formData
      let formValues = readFormFieldValues(OFFERING_FORM_KEYS, formData)
      let gridValues = gridStateFromFormData(formData)

      let validated = await validateOfferingForm(context.db, formData)
      if (!validated.ok) {
        let data = await loadOfferingPageData(context, {
          creating: true,
          formValues,
          ...validated.error,
          ...gridStateOverrides(gridValues),
        })
        return renderOfferingsPage(context, data, { status: 400 })
      }

      let { resource_id, day, dayMs, during } = validated.value
      let newId: number

      try {
        newId = await context.db.transaction(async (tx) => {
          let created = await createOffering(tx, {
            dayMs,
            resourceId: resource_id,
            during,
          })

          await logOfferingAction(tx, context, {
            action_type: 'create',
            target_type: 'appointoffering',
            target_id: created,
            details: { resource_id, day, during },
          })

          return created
        })
      } catch (error: unknown) {
        if (isExclusionConstraintError(error)) {
          let data = await loadOfferingPageData(context, {
            creating: true,
            formValues,
            formError: OFFERING_OVERLAP_ERROR,
            ...gridStateOverrides(gridValues),
          })
          return renderOfferingsPage(context, data, { status: 400 })
        }
        throw error
      }

      return editingRedirect(routes.verwaltung.offerings.index.href(), newId, gridValues, 303)
    },

    async update(context) {
      let formData = context.formData
      let id = context.params.id
      if (id === undefined || parseId(id) === undefined) {
        flashError(context.session, 'Ungültige ID.')
        return redirect(offeringsGridUrl(formData), 303)
      }

      // Existence comes before parsing (guide 11 §"Parse and save the submitted
      // form"): a missing row is a not-found outcome even when the body is also
      // invalid, and it must not render a 400 page without the edit panel.
      let existing = await fetchOfferingEditRow(context.db, id)
      if (!existing) {
        flashError(context.session, 'Eintrag nicht gefunden.')
        return redirect(offeringsGridUrl(formData), 303)
      }

      let formValues = readFormFieldValues(OFFERING_FORM_KEYS, formData)
      let gridValues = gridStateFromFormData(formData)

      let validated = await validateOfferingForm(context.db, formData)
      if (!validated.ok) {
        let data = await loadOfferingPageData(context, {
          editRow: existing,
          formValues,
          ...validated.error,
          ...gridStateOverrides(gridValues),
        })
        return renderOfferingsPage(context, data, { status: 400 })
      }

      let { resource_id, day, dayMs, during } = validated.value

      try {
        let updated = await context.db.transaction(async (tx) => {
          let changed = await updateOffering(tx, id, {
            dayMs,
            resourceId: resource_id,
            during,
          })
          if (!changed) return false

          await logOfferingAction(tx, context, {
            action_type: 'update',
            target_type: 'appointoffering',
            target_id: id,
            details: { resource_id, day, during },
          })
          return true
        })

        if (!updated) {
          flashError(context.session, 'Eintrag nicht gefunden.')
          return redirect(offeringsGridUrl(formData), 303)
        }
      } catch (error: unknown) {
        if (isExclusionConstraintError(error)) {
          let editRow = await fetchOfferingEditRow(context.db, id)
          let data = await loadOfferingPageData(context, {
            editRow,
            formValues,
            formError: OFFERING_OVERLAP_ERROR,
            ...gridStateOverrides(gridValues),
          })
          return renderOfferingsPage(context, data, { status: 400 })
        }
        throw error
      }

      return redirect(offeringsGridUrl(formData), 303)
    },

    async destroy(context) {
      let id = context.params.id
      let formData = context.formData
      let numericId = parseId(id)
      if (numericId === undefined || numericId < 1) {
        flashError(context.session, 'Ungültige ID.')
        return redirect(offeringsGridUrl(formData), 303)
      }

      let existing = await fetchOfferingEditRow(context.db, String(numericId))
      if (!existing) {
        flashError(context.session, 'Eintrag nicht gefunden.')
        return redirect(offeringsGridUrl(formData), 303)
      }

      try {
        let deleted = await context.db.transaction(async (tx) => {
          let removed = await deleteOffering(tx, String(numericId))
          if (!removed) return false

          await logOfferingAction(tx, context, {
            action_type: 'destroy',
            target_type: 'appointoffering',
            target_id: numericId,
          })
          return true
        })

        if (!deleted) {
          flashError(context.session, 'Eintrag nicht gefunden.')
          return redirect(offeringsGridUrl(formData), 303)
        }
      } catch (error: unknown) {
        if (isConstraintViolation(error)) {
          flashError(
            context.session,
            'Der Eintrag kann nicht gelöscht werden, da er noch verwendet wird.',
          )
          return redirect(offeringsGridUrl(formData), 303)
        }
        throw error
      }

      context.flashUntilRead.set(OFFERINGS_UNDO_KEY, {
        id: numericId,
        label: offeringUndoLabel(existing),
      } satisfies PendingRowUndo)
      flashSuccess(context.session, 'Angebot gelöscht.')
      return redirect(offeringsGridUrl(formData), 303)
    },

    // -- POST /verwaltung/offerings/:id/restore -- Undo a soft-delete --
    async restore(context) {
      let db = context.db
      let formData = context.formData
      let redirectToGrid = (): Response => redirect(offeringsGridUrl(formData), 303)

      let id = parseId(context.params.id)
      if (id === undefined || id < 1) {
        flashError(context.session, 'Ungültige ID.')
        return redirectToGrid()
      }

      let existing = await db.findOne(appointofferings, { where: { id } })
      if (!existing) {
        flashError(context.session, 'Eintrag nicht gefunden.')
        return redirectToGrid()
      }

      // Retrying a restore whose response was lost is a no-op success rather
      // than an error or a second audit entry.
      if (existing.deleted_at == null) {
        context.flashUntilRead.set(VERWALTUNG_RESTORE_FOCUS_KEY, id)
        flashSuccess(context.session, 'Angebot wiederhergestellt.')
        return redirectToGrid()
      }

      try {
        let restored = await db.transaction(async (tx) => {
          let changed = await restoreOffering(tx, String(id))
          if (!changed) return false
          await logOfferingAction(tx, context, {
            action_type: 'restore',
            target_type: 'appointoffering',
            target_id: id,
          })
          return true
        })
        if (!restored) {
          flashSuccess(context.session, 'Angebot wiederhergestellt.')
          return redirectToGrid()
        }
      } catch (error: unknown) {
        if (isExclusionConstraintError(error) || isConstraintViolation(error)) {
          flashError(
            context.session,
            'Angebot kann nicht wiederhergestellt werden, da der Zeitraum inzwischen existiert.',
          )
          return redirectToGrid()
        }
        throw error
      }

      context.flashUntilRead.set(VERWALTUNG_RESTORE_FOCUS_KEY, id)
      flashSuccess(context.session, 'Angebot wiederhergestellt.')
      return redirectToGrid()
    },

    async configSave(context) {
      let formData = context.formData
      let gridValues = gridStateFromFormData(formData)
      let formValues = readFormFieldValues(OFFERING_CONFIG_FORM_KEYS, formData)

      let result = s.parseSafe(
        f.object({
          resource_id: f.field(
            s.string().refine((v) => {
              let id = parseId(v)
              return id !== undefined && id > 0
            }, 'Ressource ist erforderlich.'),
          ),
        }),
        formData,
      )

      if (!result.success) {
        // A validation failure re-renders at 400 (guide 11). Without a valid
        // resource id there is no panel to reopen, so the form error is shown
        // above the grid instead of losing the submission in a redirect.
        let data = await loadOfferingPageData(context, {
          configResourceId: 0,
          addWeek: false,
          creating: false,
          editRow: null,
          formValues,
          formError: 'Ressource ist erforderlich.',
          ...gridStateOverrides(gridValues),
        })
        return renderOfferingsPage(context, data, { status: 400 })
      }

      let resourceId = parseId(result.value.resource_id)!
      let resource = await context.db.findOne(resources, { where: { id: resourceId } })
      if (!resource) {
        // Validate the FK target before the raw-SQL upsert: a missing resource
        // would otherwise surface as an unhandled FK 500.
        let data = await loadOfferingPageData(context, {
          configResourceId: 0,
          addWeek: false,
          creating: false,
          editRow: null,
          formValues,
          formError: 'Ressource nicht gefunden.',
          ...gridStateOverrides(gridValues),
        })
        return renderOfferingsPage(context, data, { status: 400 })
      }

      let rules: Record<string, [number, number]> = {}
      let invalidDayKey: string | undefined
      for (let key of OFFERING_CONFIG_DAY_KEYS) {
        let enabled = formData.get(`${key}_enabled`)
        if (enabled !== '1') continue
        let startStr = formData.get(`${key}_start`)
        let endStr = formData.get(`${key}_end`)
        // Validate the raw string: parseInt silently truncates '600.5' to 600
        // and accepts trailing junk such as '660abc'.
        let start = typeof startStr === 'string' && /^\d+$/.test(startStr) ? Number(startStr) : NaN
        let end = typeof endStr === 'string' && /^\d+$/.test(endStr) ? Number(endStr) : NaN
        if (
          !Number.isInteger(start) ||
          !Number.isInteger(end) ||
          start < 0 ||
          end > 1440 ||
          start >= end
        ) {
          invalidDayKey = key
          break
        }
        rules[key] = [start, end]
      }

      if (invalidDayKey) {
        let data = await loadOfferingPageData(context, {
          configResourceId: resourceId,
          addWeek: false,
          creating: false,
          editRow: null,
          formValues,
          fieldErrors: { [`${invalidDayKey}_start`]: 'Ungültige Zeitangabe.' },
          formError: 'Ungültige Zeitangabe in der Konfiguration.',
          ...gridStateOverrides(gridValues),
        })
        return renderOfferingsPage(context, data, { status: 400 })
      }

      try {
        await context.db.transaction(async (tx) => {
          await upsertConfig(tx, resourceId, rules)

          await logOfferingAction(tx, context, {
            action_type: 'config_save',
            target_type: 'offering_configs',
            target_id: resourceId,
            details: { rules },
          })
        })
      } catch (error) {
        if (isConstraintViolation(error)) {
          let data = await loadOfferingPageData(context, {
            configResourceId: 0,
            addWeek: false,
            creating: false,
            editRow: null,
            formValues,
            formError: 'Ressource nicht gefunden.',
            ...gridStateOverrides(gridValues),
          })
          return renderOfferingsPage(context, data, { status: 400 })
        }
        throw error
      }

      return redirect(offeringsGridUrl(formData), 303)
    },

    async weekGenerate(context) {
      let formData = context.formData
      let gridValues = gridStateFromFormData(formData)
      let formValues = readFormFieldValues(['year', 'week'], formData)

      let result = s.parseSafe(
        f.object({
          year: f.field(s.string().refine((v) => /^\d+$/.test(v), 'Jahr ist erforderlich.')),
          week: f.field(s.string().refine((v) => /^\d+$/.test(v), 'Woche ist erforderlich.')),
        }),
        formData,
      )

      if (!result.success) {
        let fieldErrors = issuesToFieldErrors(result.issues)
        if (fieldErrors.year) fieldErrors.year = 'Jahr ist erforderlich.'
        if (fieldErrors.week) fieldErrors.week = 'Woche ist erforderlich.'
        let data = await loadOfferingPageData(context, {
          addWeek: true,
          configResourceId: 0,
          creating: false,
          editRow: null,
          formValues,
          fieldErrors,
          formError: 'Bitte wählen Sie Jahr und Woche aus.',
          ...gridStateOverrides(gridValues),
        })
        return renderOfferingsPage(context, data, { status: 400 })
      }

      let year = parseInt(result.value.year, 10)
      let week = parseInt(result.value.week, 10)

      // mondayOfWeek() rolls out-of-range weeks into adjacent years, so an
      // over-large week would silently generate a week the admin never named.
      // The UI offers 2026–2030; [2000,2100] leaves room for planning without
      // accepting absurd epochs.
      if (year < 2000 || year > 2100 || week < 1 || week > isoWeeksInYear(year)) {
        let data = await loadOfferingPageData(context, {
          addWeek: true,
          configResourceId: 0,
          creating: false,
          editRow: null,
          formValues,
          fieldErrors: { week: 'Ungültige Kalenderwoche.' },
          formError: 'Ungültige Kalenderwoche.',
          ...gridStateOverrides(gridValues),
        })
        return renderOfferingsPage(context, data, { status: 400 })
      }

      let resourceIds = await listResourceIdsWithConfigs(context.db)
      let totalCreated = 0
      let totalSkipped = 0
      let allErrors: string[] = []

      for (let resourceId of resourceIds) {
        let weekResult = await generateWeek(context.db, resourceId, year, week)
        totalCreated += weekResult.created
        totalSkipped += weekResult.skipped
        allErrors.push(...weekResult.errors)
      }

      if (allErrors.length > 0) {
        flashError(
          context.session,
          `${totalCreated} erstellt, ${totalSkipped} übersprungen. Fehler: ${allErrors[0]}`,
        )
      } else {
        flashSuccess(
          context.session,
          `${totalCreated} Angebote erstellt${totalSkipped > 0 ? `, ${totalSkipped} übersprungen.` : '.'}`,
        )
      }

      logOfferingActionBestEffort(context, {
        action_type: 'week_generate',
        target_type: 'appointoffering',
        details: { year, week, totalCreated, totalSkipped },
      })

      return redirect(offeringsGridUrl(formData), 303)
    },

    async deletePast(context) {
      let formData = context.formData

      let count = await context.db.transaction(async (tx) => {
        let deleted = await deletePastOfferings(tx)

        await logOfferingAction(tx, context, {
          action_type: 'delete_past',
          target_type: 'appointoffering',
          details: { deletedCount: deleted },
        })

        return deleted
      })

      flashSuccess(context.session, `${count} vergangene Angebote gelöscht.`)
      return redirect(offeringsGridUrl(formData), 303)
    },
  },
})
