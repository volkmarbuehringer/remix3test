import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Webhook ingestion signatures (WP3, 2026-12-12 architecture re-review).
 *
 * Bearer-token auth alone means a leaked token can replay any captured request
 * forever. When `WEBHOOK_SIGNING_SECRET` is set, both ingestion endpoints
 * (`/webhook`, `/app-webhook`) additionally require an HMAC-SHA256 signature
 * over `${timestamp}.${rawBody}`, a fresh timestamp, and a delivery id. The
 * timestamp bounds the replay window; the delivery id (unique index) makes a
 * retry within that window idempotent instead of a second stored delivery.
 *
 * The signature is computed over the exact raw body bytes, so it must be
 * verified before any re-serialization. Millisecond timestamps match the
 * app's `Date.now()` convention used everywhere else.
 */

/** A request older (or further in the future) than this is rejected. */
export const WEBHOOK_SIGNATURE_TOLERANCE_MS = 5 * 60 * 1000

/** Delivery ids longer than this are rejected (they are indexed, not free text). */
export const MAX_DELIVERY_ID_LENGTH = 200

export type WebhookSignatureResult =
  | { ok: true; deliveryId: string }
  | { ok: false; reason: string }

/** Compute the `sha256=<hex>` header value for a timestamp + raw body. */
export function webhookSignatureHeader(
  secret: string,
  timestampMs: number,
  rawBody: string,
): string {
  let mac = createHmac('sha256', secret).update(`${timestampMs}.${rawBody}`).digest('hex')
  return `sha256=${mac}`
}

/**
 * Verify the signature headers against the raw body. Returns the delivery id on
 * success, or a machine-readable reason on failure (logged, never echoed to the
 * caller, so the response cannot be used to probe which check failed).
 */
export function verifyWebhookSignature(input: {
  headers: Headers
  rawBody: string
  secret: string
  now: number
}): WebhookSignatureResult {
  let { headers, rawBody, secret, now } = input

  let timestampText = headers.get('X-Webhook-Timestamp')
  if (timestampText == null) return { ok: false, reason: 'missing-timestamp' }
  let timestamp = Number(timestampText)
  if (!Number.isFinite(timestamp)) return { ok: false, reason: 'invalid-timestamp' }
  if (Math.abs(now - timestamp) > WEBHOOK_SIGNATURE_TOLERANCE_MS) {
    return { ok: false, reason: 'stale-timestamp' }
  }

  let signature = headers.get('X-Webhook-Signature')
  if (signature == null) return { ok: false, reason: 'missing-signature' }
  if (!signature.startsWith('sha256=')) return { ok: false, reason: 'invalid-signature-format' }

  let expected = webhookSignatureHeader(secret, timestamp, rawBody)
  if (!constantTimeEqual(signature, expected)) {
    return { ok: false, reason: 'signature-mismatch' }
  }

  let deliveryId = headers.get('X-Webhook-Delivery-Id')?.trim()
  if (!deliveryId) return { ok: false, reason: 'missing-delivery-id' }
  if (deliveryId.length > MAX_DELIVERY_ID_LENGTH) {
    return { ok: false, reason: 'delivery-id-too-long' }
  }

  return { ok: true, deliveryId }
}

/** Length-safe constant-time string compare (timingSafeEqual throws on length mismatch). */
function constantTimeEqual(a: string, b: string): boolean {
  let ab = Buffer.from(a)
  let bb = Buffer.from(b)
  if (ab.length !== bb.length) return false
  return timingSafeEqual(ab, bb)
}
