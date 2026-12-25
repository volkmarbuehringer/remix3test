import * as s from 'remix/data-schema'
import * as fd from 'remix/data-schema/experimental/form'
import type { FormSubmission } from 'remix/data-schema/experimental/form'

import { parseIsoDateUtc } from '../../utils/date-utils.ts'
import { readFormFieldValues } from '../../utils/schema-utils.ts'
import { ClientFormSchema, clientErrorMap } from './public/client-form-schema.ts'
import type { ClientStatus } from './public/client-form-schema.ts'

export { clientErrorMap }
export type { ClientStatus }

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
const CLIENT_OPTIONAL_FORM_KEYS = ['role', 'status', 'registered'] as const

/** The desired state submitted by a row toggle; absent on stale pre-deploy forms. */
export function parseDesiredClientStatus(value: unknown): ClientStatus | undefined {
  return value === 'Active' || value === 'Inactive' ? value : undefined
}

export function parseDate(value: string): number | undefined {
  if (!value || value === '0') return undefined
  return parseIsoDateUtc(value) ?? undefined
}

/**
 * Standard-schema parse used by the create path and the service-backed lab.
 * The form schema is the same object the edit panel's `form.Context` uses, so
 * browser constraints and server validation cannot drift.
 */
export function parseClientForm(formData: FormData) {
  return s.parseSafe(ClientFormSchema, formData, { errorMap: clientErrorMap })
}

/**
 * Form-submission parse used by the edit panel. It returns the failed
 * submission (raw values + grouped messages) that `form.Context` consumes.
 */
export function parseClientFormSubmission(formData: FormData) {
  return fd.parseSafe(ClientFormSchema, formData, { errorMap: clientErrorMap })
}

/**
 * Adapts the legacy `{ formValues, fieldErrors }` page props still passed by
 * the create path and the service-backed Client Lab routes into the
 * `FormSubmission` shape `form.Context` consumes for server error restoration.
 */
export function adaptFormSubmission(
  formValues: Record<string, string> | undefined,
  fieldErrors: Record<string, string> | undefined,
): FormSubmission | undefined {
  if (!formValues && !fieldErrors) return undefined
  let fields: Record<string, string[]> = {}
  for (let [field, message] of Object.entries(fieldErrors ?? {})) {
    if (message) fields[field] = [message]
  }
  return { values: formValues ?? {}, errors: { fields } }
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
