import * as s from 'remix/data-schema'
import * as f from 'remix/data-schema/form-data'
import * as coerce from 'remix/data-schema/coerce'
import { parseIsoDateUtc } from './date-utils.ts'
import { APPOINTMENT_TITLE_MAX_LENGTH } from './input-limits.ts'
import { gridQueryFields, gridStatusField } from './grid-params.ts'

export const APPOINTMENT_FORM_KEYS = [
  'resource_id',
  'user_id',
  'title',
  'date',
  'start_min',
  'end_min',
] as const
export const APPOINTMENTS_NEW_FORM_KEYS = [
  'resource_id',
  'title',
  'date',
  'start_min',
  'day_start',
] as const

export const appointmentSaveSchema = f.object({
  resource_id: f.field(
    coerce.number().refine((n) => Number.isSafeInteger(n) && n > 0, 'ist erforderlich.'),
  ),
  user_id: f.field(
    coerce.number().refine((n) => Number.isSafeInteger(n) && n > 0, 'ist erforderlich.'),
  ),
  // Required: keep the trim/refine chain OUTSIDE `s.defaulted(...)`. A schema
  // wrapped inside returns its default without running those checks, so an
  // omitted field would parse as '' and bypass the required rule.
  title: f.field(
    s
      .defaulted(s.string(), '')
      .transform((v) => v.trim())
      .refine(
        (v) => v.length <= APPOINTMENT_TITLE_MAX_LENGTH,
        `Titel darf höchstens ${APPOINTMENT_TITLE_MAX_LENGTH} Zeichen enthalten.`,
      )
      .refine((v) => v.length > 0, 'Titel ist erforderlich.'),
  ),
  // Round-trip parse, not a shape-only regex: non-calendar dates would roll
  // over to another day and be saved there.
  date: f.field(
    s
      .string()
      .refine((v) => parseIsoDateUtc(v) !== null, 'Gültiges Datum erforderlich (YYYY-MM-DD).'),
  ),
  start_min: f.field(
    coerce.number().refine((n) => n >= 0 && n <= 1380 && n % 15 === 0, 'ist ungültig.'),
  ),
  end_min: f.field(
    coerce.number().refine((n) => n >= 60 && n <= 1440 && n % 15 === 0, 'ist ungültig.'),
  ),
  ...gridQueryFields,
  ...gridStatusField,
})

export const appointmentsNewSaveSchema = f.object({
  resource_id: f.field(
    coerce.number().refine((n) => Number.isSafeInteger(n) && n > 0, 'ist erforderlich.'),
  ),
  title: f.field(
    s
      .defaulted(s.string(), '')
      .transform((v) => v.trim())
      .refine(
        (v) => v.length <= APPOINTMENT_TITLE_MAX_LENGTH,
        `Titel darf höchstens ${APPOINTMENT_TITLE_MAX_LENGTH} Zeichen enthalten.`,
      ),
  ),
  // Round-trip parse, not a shape-only regex: non-calendar dates would roll
  // over to another day and be saved there.
  date: f.field(
    s
      .string()
      .refine((v) => parseIsoDateUtc(v) !== null, 'Gültiges Datum erforderlich (YYYY-MM-DD).'),
  ),
  start_min: f.field(
    coerce.number().refine((n) => n >= 0 && n <= 1380 && n % 15 === 0, 'ist ungültig.'),
  ),
  ...gridQueryFields,
  ...gridStatusField,
})
