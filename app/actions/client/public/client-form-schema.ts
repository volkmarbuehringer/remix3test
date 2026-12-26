import * as s from 'remix/data-schema'
import { email, maxLength, minLength } from 'remix/data-schema/checks'
import * as fd from 'remix/data-schema/experimental/form'

import { parseIsoDateUtc } from '../../../utils/date-utils.ts'
import {
  CLIENT_ROLES,
  CLIENT_STATUSES,
  type ClientRole,
  type ClientStatus,
} from '../../../utils/client-options.ts'

export { CLIENT_ROLES, CLIENT_STATUSES }
export type { ClientRole, ClientStatus }

/**
 * The Client Lab save schema, shared by the server parser and the browser
 * form.Context. Keeping it in a `public/` module makes it browser-importable
 * without widening the asset allowlist.
 */
export const ClientFormSchema = fd.object({
  name: fd.text(
    s
      .defaulted(
        s.string().transform((value) => value.trim()),
        '',
      )
      .pipe(minLength(8), maxLength(100)),
    {
      errorMap: clientErrorMap,
    },
  ),
  email: fd.text(
    s
      .defaulted(
        s.string().transform((value) => value.trim()),
        '',
      )
      .pipe(email(), maxLength(100)),
    { errorMap: clientErrorMap },
  ),
  // Empty strings are preserved so an explicit blank/invalid select value still
  // fails validation while an omitted field remains optional for partial updates.
  role: fd.text(s.optional(s.enum_(CLIENT_ROLES)), {
    empty: 'preserve',
    errorMap: clientErrorMap,
  }),
  status: fd.text(s.optional(s.enum_(CLIENT_STATUSES)), {
    empty: 'preserve',
    errorMap: clientErrorMap,
  }),
  registered: fd.text(
    s.defaulted(s.string(), '').refine((value) => {
      if (!value || value === '0') return true
      return isClientRegisteredDate(value)
    }, 'Bitte ein gültiges Datum aus 2026 angeben.'),
    { errorMap: clientErrorMap },
  ),
})

/**
 * German UI copy for the schema's built-in checks, resolved from the check's
 * `code` via `parseSafe`'s `errorMap` instead of comparing the vendor's
 * English default messages. The same mapping runs in the browser through
 * `form.control()`.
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

/**
 * The lab's registered-date rule: a real calendar date in 2026. Date-only
 * strings parse as UTC midnight; comparing the round-trip catches rollovers
 * such as 2026-02-30 instead of accepting whatever the Date constructor did.
 */
function isClientRegisteredDate(value: string): boolean {
  let ms = parseIsoDateUtc(value)
  return ms !== null && new Date(ms).getUTCFullYear() === 2026
}
