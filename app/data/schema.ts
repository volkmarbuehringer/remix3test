import { column as c, table, type ColumnBuilder, DataTableConstraintError } from 'remix/data-table'
import type { TableRow } from 'remix/data-table'
import { decodeInt8Fields } from '../utils/schema-utils.ts'
import { createLogger } from '../utils/logger.ts'
import { formatDuringRange, parseDuring } from '../utils/during.ts'
import {
  CLIENT_ROLES,
  CLIENT_STATUSES,
  type ClientRole,
  type ClientStatus,
} from '../utils/client-options.ts'
import { toListItems } from './list-json.ts'

const log = createLogger('[schema]')

/**
 * BIGINT column that TypeScript treats as `number`.
 * pg returns BIGINT as string; decodeInt8Fields in afterRead converts it back.
 */
function bigint(): ColumnBuilder<number> {
  return c.bigint() as unknown as ColumnBuilder<number>
}

function bigintNullable(): ColumnBuilder<number | null> {
  return c.bigint().nullable() as unknown as ColumnBuilder<number | null>
}

/**
 * Stamp the `created_at`/`updated_at` pair shared by the timestamped tables:
 * create defaults both to one `now`, update refreshes `updated_at`. Tables with
 * extra normalization keep that above the call; keep this rule in one place so
 * their create/update semantics cannot drift apart.
 */
function stampTimestamps(
  next: { created_at?: number | undefined; updated_at?: number | undefined },
  operation: 'create' | 'update',
): void {
  if (operation === 'create') {
    let now = Date.now()
    if (next.created_at === undefined) next.created_at = now
    if (next.updated_at === undefined) next.updated_at = now
  }

  if (operation === 'update') {
    next.updated_at = Date.now()
  }
}

function validateAppointmentTimes(
  start_min: unknown,
  end_min: unknown,
  issues?: Array<{ message: string; path?: Array<string | number> }>,
): void {
  if ((start_min === undefined) !== (end_min === undefined)) {
    let msg = 'Both start_min and end_min are required when specifying time changes.'
    if (issues) {
      issues.push({ message: msg, path: ['start_min'] })
    } else {
      throw new DataTableConstraintError(msg)
    }
    return
  }
  if (typeof start_min !== 'number' || typeof end_min !== 'number') return
  if (start_min < 0 || start_min > 1440) {
    let msg = 'start_min must be between 0 and 1440.'
    if (issues) issues.push({ message: msg, path: ['start_min'] })
    else throw new DataTableConstraintError(msg)
    return
  }
  if (end_min < 0 || end_min > 1440) {
    let msg = 'end_min must be between 0 and 1440.'
    if (issues) issues.push({ message: msg, path: ['end_min'] })
    else throw new DataTableConstraintError(msg)
    return
  }
  if (start_min >= end_min) {
    let msg = 'start_min must be less than end_min.'
    if (issues) issues.push({ message: msg, path: ['start_min'] })
    else throw new DataTableConstraintError(msg)
    return
  }
}

export const users = table({
  name: 'users',
  columns: {
    id: c.integer(),
    email: c.text(),
    password_hash: c.text(),
    name: c.text(),
    role: c.enum(['customer', 'admin']),
    email_verified: c.integer(),
    verification_token: c.text().nullable(),
    verification_expires: bigintNullable(),
    password_reset_token: c.text().nullable(),
    password_reset_expires: bigintNullable(),
    token_version: c.integer(),
    disabled_at: bigintNullable(),
    created_at: bigint(),
    updated_at: bigint(),
  },
  beforeWrite({ operation, value }) {
    let next = { ...value }

    if (typeof next.name === 'string') {
      next.name = next.name.trim()
    }

    if (typeof next.email === 'string') {
      next.email = next.email.trim().toLowerCase()
    }

    if (typeof next.password_hash === 'string') {
      next.password_hash = next.password_hash.trim()
    }

    if (operation === 'create' && next.role === undefined) {
      next.role = 'customer'
    }

    if (operation === 'create' && next.email_verified === undefined) {
      next.email_verified = 0
    }

    if (operation === 'create' && next.created_at === undefined) {
      next.created_at = Date.now()
    }

    if (operation === 'create' && next.updated_at === undefined) {
      next.updated_at = Date.now()
    }

    if (operation === 'update') {
      next.updated_at = Date.now()
    }

    return { value: next }
  },
  validate({ operation, value }) {
    let issues: Array<{ message: string; path?: Array<string | number> }> = []
    let email = typeof value.email === 'string' ? value.email.trim().toLowerCase() : undefined
    let name = typeof value.name === 'string' ? value.name.trim() : undefined

    if (operation === 'create' && !name) {
      issues.push({ message: 'Name is required.', path: ['name'] })
    }

    if (name !== undefined && name.length === 0) {
      issues.push({ message: 'Name is required.', path: ['name'] })
    }

    if (operation === 'create' && !email) {
      issues.push({ message: 'Email is required.', path: ['email'] })
    }

    if (email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      issues.push({ message: 'Email address is invalid.', path: ['email'] })
    }

    if (
      (operation === 'create' && typeof value.password_hash !== 'string') ||
      (typeof value.password_hash === 'string' && value.password_hash.length === 0)
    ) {
      issues.push({
        message: 'Password is required.',
        path: ['password_hash'],
      })
    }

    return issues.length > 0 ? { issues } : { value }
  },
  afterRead({ value }) {
    return {
      value: decodeInt8Fields(
        value,
        'created_at',
        'updated_at',
        'disabled_at',
        'verification_expires',
        'password_reset_expires',
      ),
    }
  },
})

export const messages = table({
  name: 'messages',
  primaryKey: ['id'],
  columns: {
    id: c.integer(),
    // messages.sender_id is `ON DELETE SET NULL`; a deleted user leaves NULL.
    sender_id: c.integer().nullable(),
    content: c.text(),
    created_at: bigint(),
    /** Soft-delete tombstone; a deleted row can be restored from its undo window. */
    deleted_at: bigintNullable(),
  },
  beforeWrite({ operation, value }) {
    let next = { ...value }
    if (operation === 'create' && next.created_at === undefined) {
      next.created_at = Date.now()
    }
    return { value: next }
  },
  afterRead({ value }) {
    return { value: decodeInt8Fields(value, 'created_at', 'deleted_at') }
  },
})

export const clients = table({
  name: 'clients',
  primaryKey: ['id'],
  columns: {
    id: c.integer(),
    name: c.text(),
    email: c.text(),
    role: c.text(),
    status: c.text(),
    registered: bigint(),
    /** Soft-delete tombstone; a deleted row can be restored from its undo window. */
    deleted_at: bigintNullable(),
  },
  beforeWrite({ operation, value }) {
    let next = { ...value }

    if (typeof next.name === 'string') {
      next.name = next.name.trim()
    }

    if (typeof next.email === 'string') {
      next.email = next.email.trim().toLowerCase()
    }

    if (operation === 'create' && next.role === undefined) {
      next.role = 'Viewer'
    }

    if (operation === 'create' && next.status === undefined) {
      next.status = 'Active'
    }

    if (operation === 'create' && next.registered === undefined) {
      next.registered = Date.now()
    }

    if (typeof next.registered === 'string') {
      let parsed = /^\d+$/.test(next.registered)
        ? Number(next.registered)
        : Date.parse(next.registered)
      if (Number.isNaN(parsed)) {
        throw new DataTableConstraintError(
          'registered must be an epoch-millisecond value or a parseable date.',
        )
      }
      next.registered = parsed
    }

    return { value: next }
  },
  validate({ operation, value }) {
    let issues: Array<{ message: string; path?: Array<string | number> }> = []
    let name = typeof value.name === 'string' ? value.name.trim() : undefined

    if (operation === 'create' && !name) {
      issues.push({ message: 'Name is required.', path: ['name'] })
    }

    if (name !== undefined && name.length === 0) {
      issues.push({ message: 'Name is required.', path: ['name'] })
    }

    if (value.role !== undefined && !CLIENT_ROLES.includes(value.role as ClientRole)) {
      issues.push({ message: 'Invalid role.', path: ['role'] })
    }

    if (value.status !== undefined && !CLIENT_STATUSES.includes(value.status as ClientStatus)) {
      issues.push({ message: 'Invalid status.', path: ['status'] })
    }

    return issues.length > 0 ? { issues } : { value }
  },
  afterRead({ value }) {
    return { value: decodeInt8Fields(value, 'registered', 'deleted_at') }
  },
})

export const lists = table({
  name: 'lists',
  primaryKey: ['id'],
  columns: {
    id: c.integer(),
    // Ownerless lists are a first-class state: the admin create action and the
    // list-copy path both insert without a user_id.
    user_id: c.integer().nullable(),
    list: c.json(),
    title: c.text(),
    description: c.text(),
    created_at: bigint(),
    updated_at: bigint(),
    /** Soft-delete tombstone; a deleted row can be restored from its undo window. */
    deleted_at: bigintNullable(),
  },
  beforeWrite({ operation, value }) {
    let next = { ...value }

    if (typeof next.title === 'string') {
      next.title = next.title.trim()
    }

    if (typeof next.description === 'string') {
      next.description = next.description.trim()
    }

    stampTimestamps(next, operation)

    return { value: next }
  },
  afterRead({ value }) {
    let next = decodeInt8Fields(value, 'created_at', 'updated_at', 'user_id', 'deleted_at')
    // `select(...)` projections may omit `list`; leave them untouched.
    if ('list' in next) {
      // Legacy and hand-serialized rows store the array as JSONB text; a repeated
      // pre-serialization nests one layer deeper, so unwrap until it is a value.
      while (typeof next.list === 'string') {
        try {
          next.list = JSON.parse(next.list)
        } catch (error) {
          log.error('lists.list contained invalid JSON; returning [] for list', next.id, error)
          next.list = []
          break
        }
      }
      // The column is user data: a non-object element is dropped and shape drift
      // (an object/scalar instead of an array) renders as empty instead of
      // reaching a caller that iterates it. Shared with lists.ts parseRow.
      next.list = toListItems(next.list)
    }
    return { value: next }
  },
})

export const appointments = table({
  name: 'appointments',
  primaryKey: ['id'],
  columns: {
    id: c.integer(),
    user_id: c.integer(),
    resource_id: c.integer(),
    title: c.text(),
    date: bigint(),
    created_at: bigint(),
    updated_at: bigint(),
    during: c.text(),
    start_min: c.integer().computed('lower(during)', { stored: true }),
    end_min: c.integer().computed('upper(during)', { stored: true }),
    /** Soft-delete tombstone; a deleted row can be restored from its undo window. */
    deleted_at: bigintNullable(),
  },
  validate({ operation, value }) {
    let issues: Array<{ message: string; path?: Array<string | number> }> = []

    if (operation === 'create' && value.resource_id === undefined) {
      issues.push({
        message: 'resource_id is required.',
        path: ['resource_id'],
      })
    }

    // beforeWrite folds start_min/end_min into `during` and strips them, so
    // the range rule must run against the normalized `during` value — checking
    // value.start_min/end_min here would always see undefined.
    if (value.during !== undefined) {
      let range = parseDuring(value.during)
      if (range === null) {
        issues.push({ message: 'during must be a valid minute range.', path: ['during'] })
      } else if (range.startMin < 0 || range.endMin > 1440 || range.startMin >= range.endMin) {
        issues.push({
          message: 'during must be a positive range within a day (0–1440).',
          path: ['start_min'],
        })
      }
    }

    return issues.length > 0 ? { issues } : { value }
  },
  beforeWrite({ operation, value }) {
    let next = { ...value }

    // Validate and convert start_min/end_min to during range string
    validateAppointmentTimes(next.start_min, next.end_min)
    if (next.start_min !== undefined && next.end_min !== undefined) {
      next.during = `[${next.start_min},${next.end_min})`
    }
    // Strip generated columns — cannot be written directly
    delete next.start_min
    delete next.end_min

    stampTimestamps(next, operation)

    return { value: next }
  },
  afterRead({ value }) {
    let next = decodeInt8Fields(
      value,
      'created_at',
      'updated_at',
      'date',
      'resource_id',
      'deleted_at',
    )
    let during = formatDuringRange(next.during)
    if (during !== undefined) next.during = during
    return { value: next }
  },
})

export const appointtypes = table({
  name: 'appointtypes',
  primaryKey: ['id'],
  columns: {
    id: c.integer(),
    user_id: c.integer(),
    title: c.text(),
    created_at: bigint(),
    updated_at: bigint(),
  },
  beforeWrite({ operation, value }) {
    let next = { ...value }

    stampTimestamps(next, operation)

    return { value: next }
  },
  afterRead({ value }) {
    return { value: decodeInt8Fields(value, 'created_at', 'updated_at') }
  },
})

export const resources = table({
  name: 'resources',
  primaryKey: ['id'],
  columns: {
    id: c.integer(),
    name: c.text(),
    description: c.text(),
    // The SQL column is `TEXT DEFAULT ''` and nullable; raw SQL may leave NULL.
    capabilities: c.text().nullable(),
    created_at: bigint(),
    updated_at: bigint(),
  },
  beforeWrite({ operation, value }) {
    let next = { ...value }

    if (typeof next.name === 'string') {
      next.name = next.name.trim()
    }

    if (typeof next.description === 'string') {
      next.description = next.description.trim()
    }

    stampTimestamps(next, operation)

    return { value: next }
  },
  afterRead({ value }) {
    return { value: decodeInt8Fields(value, 'created_at', 'updated_at') }
  },
})

export const appointofferings = table({
  name: 'appointoffering',
  primaryKey: ['id'],
  columns: {
    id: c.integer(),
    day: bigint(),
    resource_id: c.integer(),
    during: c.text(),
    created_at: bigint(),
    updated_at: bigint(),
    /** Soft-delete tombstone; a deleted row can be restored from its undo window. */
    deleted_at: bigintNullable(),
  },
  validate({ operation, value }) {
    let issues: Array<{ message: string; path?: Array<string | number> }> = []

    // Write payloads are partial on update: only require fields on create.
    // Requiring every field unconditionally made any partial typed update fail.
    if (operation === 'create' && value.resource_id === undefined) {
      issues.push({ message: 'resource_id is required.', path: ['resource_id'] })
    }

    if (operation === 'create' && value.day === undefined) {
      issues.push({ message: 'day is required.', path: ['day'] })
    }

    if (operation === 'create' && value.during === undefined) {
      issues.push({ message: 'during is required.', path: ['during'] })
    }

    return issues.length > 0 ? { issues } : { value }
  },
  beforeWrite({ operation, value }) {
    let next = { ...value }

    stampTimestamps(next, operation)

    return { value: next }
  },
  afterRead({ value }) {
    let next = decodeInt8Fields(
      value,
      'created_at',
      'updated_at',
      'day',
      'resource_id',
      'deleted_at',
    )
    let during = formatDuringRange(next.during)
    if (during !== undefined) next.during = during
    return { value: next }
  },
})

export const offeringConfigs = table({
  name: 'offering_configs',
  primaryKey: ['id'],
  columns: {
    id: c.integer(),
    resource_id: c.integer(),
    rules: c.json(),
    created_at: bigint(),
    updated_at: bigint(),
    /** Soft-delete tombstone; a deleted row can be restored from its undo window. */
    deleted_at: bigintNullable(),
  },
  beforeWrite({ operation, value }) {
    let next = { ...value }

    stampTimestamps(next, operation)

    return { value: next }
  },
  afterRead({ value }) {
    let next = decodeInt8Fields(value, 'created_at', 'updated_at', 'resource_id', 'deleted_at')
    // `select(...)` projections may omit `rules`; leave them untouched.
    if ('rules' in next) {
      // Same nested-unwrap rule as `lists.list`: the rules object may have been
      // hand-serialized before 3.3.0, possibly more than once.
      while (typeof next.rules === 'string') {
        try {
          next.rules = JSON.parse(next.rules)
        } catch (error) {
          log.error(
            'offering_configs.rules contained invalid JSON; returning {} for config',
            next.id,
            error,
          )
          next.rules = {}
          break
        }
      }
      // Rules are a day->range record; a scalar, array, or JSON null from another
      // writer degrades to {} like the invalid-text case above.
      if (next.rules == null || typeof next.rules !== 'object' || Array.isArray(next.rules)) {
        next.rules = {}
      }
    }
    return { value: next }
  },
})

export type User = TableRow<typeof users>
export type Client = TableRow<typeof clients>
export type Appointment = TableRow<typeof appointments>
export type AppointType = TableRow<typeof appointtypes>
export type Resource = TableRow<typeof resources>
export const apiTokens = table({
  name: 'api_tokens',
  columns: {
    id: c.integer(),
    user_id: c.integer(),
    token_hash: c.text(),
    created_at: bigint(),
    expires_at: bigint(),
    // Revoked tokens keep the column NULL; the app sets it on logout.
    revoked_at: bigintNullable(),
  },
  beforeWrite({ operation, value }) {
    let next = { ...value }
    if (operation === 'create' && next.created_at === undefined) {
      next.created_at = Date.now()
    }
    return { value: next }
  },
  afterRead({ value }) {
    return { value: decodeInt8Fields(value, 'created_at', 'expires_at', 'revoked_at') }
  },
})

/**
 * Row type for the notifications inbox.
 *
 * All reads and writes go through the raw-SQL helpers in
 * `app/data/notifications.ts`, so this definition carries no lifecycle hooks:
 * raw SQL does not run `beforeWrite`/`afterRead` (guide ch. 10 §"Compose
 * queries and load relations"). Keep the wire decoding there.
 */
export const notifications = table({
  name: 'notifications',
  primaryKey: ['id'],
  columns: {
    id: c.integer(),
    user_id: c.integer(),
    type: c.text(),
    title: c.text(),
    body: c.text(),
    appointment_id: c.integer().nullable(),
    read_at: bigintNullable(),
    created_at: bigint(),
  },
})

export type Notification = TableRow<typeof notifications>
export type AppointOffering = TableRow<typeof appointofferings>
export type OfferingConfig = TableRow<typeof offeringConfigs>
