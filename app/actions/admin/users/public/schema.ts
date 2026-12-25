import * as s from 'remix/data-schema'
import { email, maxLength, minLength } from 'remix/data-schema/checks'
import * as fd from 'remix/data-schema/experimental/form'

import {
  EMAIL_MAX_LENGTH,
  NAME_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '../../../../utils/input-limits.ts'

export const ADMIN_USER_ROLES = ['customer', 'admin'] as const
export type AdminUserRole = (typeof ADMIN_USER_ROLES)[number]

/**
 * The Admin Users account schema shared by the server parser and the browser
 * `form.Context`. Keeping it in a `public/` module makes it browser-importable
 * without widening the asset allowlist.
 *
 * Only field constraints/requiredness live here. Password complexity,
 * duplicate-email checks, and the self/last-admin/role guards stay server-side
 * in `controller.tsx`.
 */
export const AdminUserFormSchema = fd.object({
  name: fd.text(
    s
      .string()
      .transform((value) => value.trim())
      .pipe(minLength(1), maxLength(NAME_MAX_LENGTH)),
    { errorMap: adminUserErrorMap },
  ),
  email: fd.text(
    s
      .string()
      .transform((value) => value.trim())
      .pipe(maxLength(EMAIL_MAX_LENGTH), email()),
    { errorMap: adminUserErrorMap },
  ),
  // Absent role stays optional so a partial update keeps the stored role; an
  // explicit blank/unknown select value still fails validation.
  role: fd.text(s.optional(s.enum_(ADMIN_USER_ROLES)), {
    empty: 'preserve',
    errorMap: adminUserErrorMap,
  }),
  password: fd.password(s.optional(s.string().pipe(maxLength(PASSWORD_MAX_LENGTH))), {
    errorMap: adminUserErrorMap,
  }),
  disabled: fd.checkbox(),
})

/**
 * German UI copy for the schema's built-in checks, resolved from the check's
 * `code` via `parseSafe`'s `errorMap` instead of comparing the vendor's
 * English default messages. The same mapping runs in the browser through
 * `form.control()` (including native required/email/length validity codes).
 */
export function adminUserErrorMap(context: s.ErrorMapContext): string | undefined {
  let field = context.path?.[0]
  let required = context.code === 'value.required'

  if (field === 'name') {
    if (required || context.code === 'string.min_length') return 'Name ist erforderlich.'
    if (context.code === 'string.max_length') {
      return `Der Name darf höchstens ${NAME_MAX_LENGTH} Zeichen enthalten.`
    }
  }

  if (field === 'email') {
    if (required) return 'E-Mail ist erforderlich.'
    if (context.code === 'string.email') return 'Bitte eine gültige E-Mail-Adresse eingeben.'
    if (context.code === 'string.max_length') {
      return `Die E-Mail-Adresse darf höchstens ${EMAIL_MAX_LENGTH} Zeichen enthalten.`
    }
  }

  if (field === 'role') {
    if (context.code === 'enum.invalid_value' || required) return 'Ungültige Rolle.'
  }

  if (field === 'password') {
    if (required) return 'Passwort ist erforderlich.'
    if (context.code === 'string.min_length') {
      return `Das Passwort muss mindestens ${PASSWORD_MIN_LENGTH} Zeichen lang sein.`
    }
    if (context.code === 'string.max_length') {
      return `Das Passwort darf höchstens ${PASSWORD_MAX_LENGTH} Zeichen enthalten.`
    }
  }

  return undefined
}
