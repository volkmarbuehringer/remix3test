import type { Database } from 'remix/data-table'

import { insertWebhookRequest } from './webhook-requests.ts'

/**
 * Store an app-webhook delivery. Both ingestion endpoints write the same
 * `webhook_requests` table, so this delegates to the single insert writer
 * (ADR-006 one write policy) rather than duplicating the INSERT and its
 * delivery-id idempotency handling.
 */
export async function insertAppWebhookRequest(
  db: Database,
  data: {
    serialized: string
    headers: string
    sourceIp: string
    now: number
    deliveryId?: string | undefined
  },
): Promise<{ id: string; duplicate: boolean }> {
  return insertWebhookRequest(db, {
    payload: data.serialized,
    headers: data.headers,
    sourceIp: data.sourceIp,
    now: data.now,
    deliveryId: data.deliveryId,
  })
}
