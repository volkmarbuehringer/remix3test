import { createAction } from 'remix/router'
import { SuperHeaders } from 'remix/headers'
import { system } from '../../routes.ts'
import { insertAppWebhookRequest } from '../../data/app-webhook.ts'
import { getWebhookRequest, updateWebhookRequestHermesStatus } from '../../data/webhook-requests.ts'
import { webhookChannel } from '../../utils/sse-events.ts'
import { sourceIp } from '../../utils/request-ip.ts'
import { SENSITIVE_HEADERS } from '../../utils/sensitive-headers.ts'
import { apiTokenAuth } from '../../middleware/api-token-auth.ts'
import { requireApiAdmin } from '../../middleware/api-require-auth.ts'
import { webhookSignature, webhookDeliveryId } from '../../middleware/webhook-signature.ts'
import { createLogger } from '../../utils/logger.ts'
const appWebhookLog = createLogger('[Webhook]')
function hermesUrl(): string {
  return process.env.HERMES_URL ?? 'http://127.0.0.1:8644/webhooks/app-webhook'
}

const HERMES_TIMEOUT_MS = 3_000
const MAX_PAYLOAD_BYTES = 256 * 1024

export default createAction(system.appWebhook, {
  middleware: [webhookSignature(), apiTokenAuth(), requireApiAdmin()],
  handler: async (context) => {
    let body = context.jsonBody
    if (!body) {
      return new Response('Expected application/json', { status: 400 })
    }

    let serializedPayload = JSON.stringify(body)
    if (serializedPayload.length > MAX_PAYLOAD_BYTES) {
      return new Response('Payload too large', { status: 413 })
    }

    let now = Date.now()

    let headers: Record<string, string> = {}
    context.request.headers.forEach((value, key) => {
      if (!SENSITIVE_HEADERS.has(key.toLowerCase())) {
        headers[key] = value
      }
    })

    let { id, duplicate } = await insertAppWebhookRequest(context.db, {
      serialized: serializedPayload,
      headers: JSON.stringify(headers),
      sourceIp: sourceIp(context.request),
      now,
      deliveryId: context.get(webhookDeliveryId),
    })
    if (!id) throw new Error('INSERT did not return an id')

    let callbackUrl = process.env.WEBHOOK_CALLBACK_URL ?? 'http://[::1]:44100/callback'
    let responseHeaders = new SuperHeaders()
    responseHeaders.contentType = { mediaType: 'application/json' }

    // A replay resolves to the original delivery: return the stored payload and
    // do not re-forward to Hermes, re-broadcast, or touch the delivery status.
    if (duplicate) {
      let stored = await getWebhookRequest(context.db, id)
      appWebhookLog(`Duplikat: id=${id} (kein Hermes-Forward)`)
      return new Response(
        JSON.stringify({ id, callbackUrl, payload: stored?.payload ?? body, duplicate: true }),
        { status: 200, headers: responseHeaders },
      )
    }

    webhookChannel.broadcast('invalidate')

    let hermesStatusText: string
    let hermesPayload = JSON.stringify({ id, callbackUrl, payload: body })
    appWebhookLog(`Sende an Hermes: ${hermesUrl()} id=${id}`)

    try {
      // Stop waiting for Hermes when the caller disconnects; the timeout still
      // bounds a caller that stays connected. The router settles cooperatively,
      // so the status write below still runs after an abort.
      let signal = AbortSignal.any([AbortSignal.timeout(HERMES_TIMEOUT_MS), context.request.signal])
      let hermesResponse = await fetch(hermesUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: hermesPayload,
        signal,
      })
      hermesStatusText = String(hermesResponse.status)
    } catch {
      // Record a disconnect separately from a delivery failure; the payload row
      // is already stored, and Hermes may still have processed the request.
      hermesStatusText = context.request.signal.aborted ? 'aborted' : 'error'
    }

    await updateWebhookRequestHermesStatus(context.db, id, hermesStatusText)

    let responseBody = { id, callbackUrl, payload: body, duplicate: false }

    return new Response(JSON.stringify(responseBody), {
      status: 200,
      headers: responseHeaders,
    })
  },
})
