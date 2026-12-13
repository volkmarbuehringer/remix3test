import * as s from 'remix/data-schema'
import { minLength, maxLength, email } from 'remix/data-schema/checks'
import * as f from 'remix/data-schema/form-data'

import { parseIsoDateUtc } from '../../utils/date-utils.ts'
import { readFormFieldValues, trimmedText } from '../../utils/schema-utils.ts'

export const CLIENT_FORM_KEYS = [
  'name',
  'email',
  'role',
  'status',
  'registered',
  '_offset',
  '_sort',
  '_order',
  '_filter',
  '_status',
] as const
export const CLIENT_OPTIONAL_FORM_KEYS = ['role', 'status', 'registered'] as const
export const CLIENT_ROLES = ['Admin', 'Editor', 'Viewer'] as const
export const CLIENT_STATUSES = ['Active', 'Inactive'] as const

export type ClientStatus = (typeof CLIENT_STATUSES)[number]

/** The desired state submitted by a row toggle; absent on stale pre-deploy forms. */
export function parseDesiredClientStatus(value: unknown): ClientStatus | undefined {
  return value === 'Active' || value === 'Inactive' ? value : undefined
}

/**
 * The lab's registered-date rule: a real calendar date in 2026. Date-only
 * strings parse as UTC midnight; comparing the round-trip catches rollovers
 * such as 2026-02-30 instead of accepting whatever the Date constructor did.
 */
function isClientRegisteredDate(value: string): boolean {
  let ms = parseIsoDateUtc(value)
  return ms !== null && new Date(ms).getUTCFullYear() === 2026
}

const clientSaveSchema = f.object({
  name: f.field(s.defaulted(trimmedText(), '').pipe(minLength(8), maxLength(100))),
  email: f.field(s.defaulted(trimmedText(), '').pipe(email(), maxLength(100))),
  role: f.field(s.optional(s.enum_(CLIENT_ROLES))),
  status: f.field(s.optional(s.enum_(CLIENT_STATUSES))),
  registered: f.field(
    s.defaulted(s.string(), '').refine((value) => {
      if (!value || value === '0') return true
      return isClientRegisteredDate(value)
    }, 'Bitte ein gültiges Datum aus 2026 angeben.'),
  ),
  _offset: f.field(s.defaulted(s.string(), '')),
  _sort: f.field(s.defaulted(s.string(), '')),
  _order: f.field(s.defaulted(s.string(), '')),
  _filter: f.field(s.defaulted(s.string(), '')),
  _status: f.field(s.defaulted(s.string(), '')),
})

export function parseDate(value: string): number | undefined {
  if (!value || value === '0') return undefined
  return parseIsoDateUtc(value) ?? undefined
}

/**
 * German UI copy for the schema's built-in checks, resolved from the check's
 * `code` via `parseSafe`'s `errorMap` instead of comparing the vendor's
 * English default messages. Standard Schema issues expose only `message` and
 * `path`, so the code is available solely through `errorMap`.
 */
export function clientErrorMap(context: s.ErrorMapContext): string | undefined {
  let field = context.path?.[0]

  if (field === 'name') {
    if (context.code === 'string.min_length') {
      return 'Der Name muss mindestens 8 Zeichen enthalten.'
    }
    if (context.code === 'string.max_length') {
      return 'Der Name darf höchstens 100 Zeichen enthalten.'
    }
  }

  if (field === 'email') {
    if (context.code === 'string.email') {
      return 'Bitte eine gültige E-Mail-Adresse eingeben.'
    }
    if (context.code === 'string.max_length') {
      return 'Die E-Mail-Adresse darf höchstens 100 Zeichen enthalten.'
    }
  }

  if (field === 'role') return 'Ungültige Rolle.'
  if (field === 'status') return 'Ungültiger Status.'

  return undefined
}

export function parseClientForm(formData: FormData) {
  return s.parseSafe(clientSaveSchema, formData, { errorMap: clientErrorMap })
}

/**
 * Values for the edit panel after a failed update. Required fields are always
 * present (empty when omitted, so their error stays visible); optional fields
 * are omitted when absent so the panel falls back to the row's current value
 * instead of inventing a role, status, or date.
 */
export function readClientFormValues(formData: FormData): Record<string, string> {
  let values = readFormFieldValues(CLIENT_FORM_KEYS, formData)
  for (let key of CLIENT_OPTIONAL_FORM_KEYS) {
    if (!formData.has(key)) delete values[key]
  }
  return values
}
