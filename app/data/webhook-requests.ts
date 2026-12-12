import { rawSql, sql, type Database } from 'remix/data-table'
import { z } from 'zod/v4'

import { orderByExpression, toSqlOrderDirection } from './order-by.ts'
import { int8, likePattern, queryRows, queryRow } from './rows.ts'

const webhookRequestRowSchema = z.object({
  id: z.string(),
  payload: z.record(z.string(), z.unknown()),
  headers: z.record(z.string(), z.string()),
  source_ip: z.string(),
  created_at: int8,
  hermes_status: z.string().nullable(),
  callback_response: z.union([z.record(z.string(), z.unknown()), z.string()]).nullable(),
  callback_received_at: int8.nullable(),
})

export type WebhookRequestRow = z.output<typeof webhookRequestRowSchema>

export const WEBHOOK_REQUESTS_PAGE_SIZE = 15

const WEBHOOK_REQUESTS_ORDER_BY_COLUMNS: Record<string, string> = {
  created_at: 'created_at',
  source_ip: 'source_ip',
  hermes_status: 'hermes_status',
  callback_received_at: 'callback_received_at',
}

/** Columns the viewer is allowed to sort by, derived from the ORDER BY map so they cannot drift. */
export const WEBHOOK_REQUESTS_SORTABLE_FIELDS: readonly string[] = Object.keys(
  WEBHOOK_REQUESTS_ORDER_BY_COLUMNS,
)

const MAX_PAYLOAD_LENGTH = 100_000
const MAX_KEY_LENGTH = 256
const MAX_VALUE_LENGTH = 10_000

type WebhookPayloadParse =
  | { ok: true; payload: Record<string, string> }
  | { ok: false; status: number; message: string }

/**
 * Parse the composer's serialized JSON payload into the flat string map stored
 * in the webhook_requests payload column. Shared by the create and update
 * controllers so the length/format limits live in one place.
 */
export function parseWebhookRequestPayload(raw: unknown): WebhookPayloadParse {
  if (raw == null || raw === '') return { ok: true, payload: {} }
  if (typeof raw !== 'string') return { ok: true, payload: {} }
  if (raw.length > MAX_PAYLOAD_LENGTH) {
    return { ok: false, status: 413, message: 'Payload zu groß.' }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, status: 400, message: 'Ungültiges JSON im Payload.' }
  }

  let payload: Record<string, string> = {}
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: true, payload }
  }

  for (let [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!key.trim()) continue
    if (key.length > MAX_KEY_LENGTH) {
      return { ok: false, status: 400, message: 'Schlüssel ist zu lang.' }
    }
    let strValue = String(value)
    if (strValue.length > MAX_VALUE_LENGTH) {
      return { ok: false, status: 400, message: 'Wert ist zu lang.' }
    }
    payload[key] = strValue
  }

  return { ok: true, payload }
}

interface ListWebhookRequestsOpts {
  offset: number
  column: string
  direction: 'asc' | 'desc'
  filter?: string | undefined
  pageSize?: number
}

export async function listWebhookRequests(
  db: Database,
  opts: ListWebhookRequestsOpts,
): Promise<{ rows: WebhookRequestRow[]; hasMore: boolean }> {
  let { offset, column, direction, filter, pageSize = WEBHOOK_REQUESTS_PAGE_SIZE } = opts

  let query = `SELECT id, payload, headers, source_ip, created_at, hermes_status, callback_response, callback_received_at FROM webhook_requests`
  let params: unknown[] = []
  let paramIndex = 0

  let pattern = likePattern(filter)
  if (pattern) {
    paramIndex++
    query += ` WHERE payload::text ILIKE $${paramIndex}`
    params.push(pattern)
  }

  paramIndex++
  let orderCol = orderByExpression(WEBHOOK_REQUESTS_ORDER_BY_COLUMNS, column)
  if (!orderCol) throw new Error(`Invalid sort column: ${column}`)
  let orderDir = toSqlOrderDirection(direction)
  query += ` ORDER BY ${orderCol} ${orderDir}, id DESC`
  query += ` LIMIT $${paramIndex}`
  params.push(pageSize + 1)

  paramIndex++
  query += ` OFFSET $${paramIndex}`
  params.push(offset)

  let rows = await queryRows(db, rawSql(query, params), webhookRequestRowSchema)
  let hasMore = rows.length > pageSize
  if (hasMore) rows.pop()

  return { rows, hasMore }
}

export async function getWebhookRequest(
  db: Database,
  id: string,
): Promise<WebhookRequestRow | undefined> {
  return await queryRow(
    db,
    sql`SELECT id, payload, headers, source_ip, created_at, hermes_status, callback_response, callback_received_at FROM webhook_requests WHERE id = ${id}`,
    webhookRequestRowSchema,
  )
}

export async function updateWebhookRequestPayload(
  db: Database,
  id: string,
  payload: string,
): Promise<boolean> {
  // The payload column is jsonb. Rejecting non-JSON strings here keeps bad
  // content from becoming a Postgres error deep inside the write; shaping and
  // validating the payload belongs to the caller (parseWebhookRequestPayload),
  // so this stays a defense-in-depth guard.
  try {
    JSON.parse(payload)
  } catch {
    throw new Error(`updateWebhookRequestPayload: payload for ${id} is not valid JSON`)
  }

  let result = await db.exec('UPDATE webhook_requests SET payload = $1 WHERE id = $2', [
    payload,
    id,
  ])
  return (result.affectedRows ?? 0) > 0
}

export async function getWebhookRequestPayload(
  db: Database,
  id: string,
): Promise<{ payload: Record<string, unknown> } | undefined> {
  return await queryRow(
    db,
    sql`SELECT payload FROM webhook_requests WHERE id = ${id}`,
    z.object({ payload: z.record(z.string(), z.unknown()) }),
  )
}

export async function resetWebhookRequestCallback(db: Database, id: string): Promise<void> {
  await db.exec(
    'UPDATE webhook_requests SET callback_response = NULL, callback_received_at = NULL WHERE id = $1',
    [id],
  )
}

export async function updateWebhookRequestHermesStatus(
  db: Database,
  id: string,
  status: string,
): Promise<void> {
  await db.exec('UPDATE webhook_requests SET hermes_status = $1 WHERE id = $2', [status, id])
}

export async function insertWebhookRequest(
  db: Database,
  data: {
    payload: string
    headers: string
    sourceIp: string
    now: number
    deliveryId?: string | undefined
  },
): Promise<{ id: string; duplicate: boolean }> {
  let deliveryId = data.deliveryId ?? null
  // ON CONFLICT against the partial unique index makes a retry idempotent: the
  // insert is skipped and we resolve to the original row instead of storing and
  // re-broadcasting a replay. NULL delivery ids (legacy senders, admin composer)
  // never conflict, so they always insert.
  let row = await queryRow(
    db,
    sql`INSERT INTO webhook_requests (payload, headers, source_ip, created_at, delivery_id)
     VALUES (${data.payload}, ${data.headers}, ${data.sourceIp}, ${data.now}, ${deliveryId})
     ON CONFLICT (delivery_id) WHERE delivery_id IS NOT NULL DO NOTHING
     RETURNING id`,
    z.object({ id: z.string() }),
  )
  if (row) return { id: row.id, duplicate: false }

  if (deliveryId != null) {
    let existing = await queryRow(
      db,
      sql`SELECT id FROM webhook_requests WHERE delivery_id = ${deliveryId}`,
      z.object({ id: z.string() }),
    )
    if (existing) return { id: existing.id, duplicate: true }
  }
  throw new Error('insertWebhookRequest: INSERT … RETURNING produced no row')
}
