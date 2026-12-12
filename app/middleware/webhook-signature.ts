import { createContextKey, type Middleware } from 'remix/router'

import { envString } from '../config.ts'
import { logSecurityEvent } from '../data/security-events.ts'
import { connectionIp } from '../utils/request-ip.ts'
import { verifyWebhookSignature } from '../utils/webhook-signature.ts'
import { databaseContext } from './database.ts'
import { RawBody } from './json-body.ts'

/**
 * The verified delivery id of a signed webhook request. Set only when
 * `webhookSignature()` accepts the request; the ingestion controllers pass it to
 * the data layer so a retry resolves to the original row (idempotency).
 */
export const webhookDeliveryId = createContextKey<string>()

/**
 * Opt-in HMAC gate for the webhook ingestion endpoints (`/webhook`,
 * `/app-webhook`). When `WEBHOOK_SIGNING_SECRET` is unset the middleware is a
 * no-op and the endpoints keep their existing bearer-token-only behavior, so
 * rolling this out cannot break a sender that has not adopted signing yet.
 *
 * When the secret is set, every request must carry a fresh, correctly signed
 * timestamp + delivery id over the exact raw body. A failure is logged as a
 * security event and answered with a generic 401 (the specific reason stays in
 * the log so the response is not a probing oracle). Runs after the root
 * `jsonBody()` middleware, which captures the raw text this verifies.
 */
export function webhookSignature(): Middleware<{
  key: typeof webhookDeliveryId
  value: string
  property: 'webhookDeliveryId'
}> {
  return async (context, next) => {
    let secret = envString('WEBHOOK_SIGNING_SECRET')
    if (!secret) return next()

    let rawBody = context.get(RawBody)
    let result =
      rawBody == null
        ? { ok: false as const, reason: 'missing-body' }
        : verifyWebhookSignature({
            headers: context.request.headers,
            rawBody,
            secret,
            now: Date.now(),
          })

    if (!result.ok) {
      let db = context.get(databaseContext)
      if (db) {
        await logSecurityEvent(db, {
          event_type: 'webhook_signature_failed',
          ip: connectionIp(context.request),
          details: {
            reason: result.reason,
            path: context.url.pathname,
            deliveryId: context.request.headers.get('X-Webhook-Delivery-Id'),
          },
        })
      }
      return Response.json({ error: 'Unauthorized' }, { status: 401 })
    }

    context.set(webhookDeliveryId, result.deliveryId, { property: 'webhookDeliveryId' })
    return next()
  }
}
