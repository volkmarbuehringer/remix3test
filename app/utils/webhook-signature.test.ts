import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { createHmac } from 'node:crypto'

import {
  verifyWebhookSignature,
  webhookSignatureHeader,
  WEBHOOK_SIGNATURE_TOLERANCE_MS,
} from './webhook-signature.ts'

const SECRET = 'test-webhook-secret'

function sign(timestamp: number, rawBody: string, secret = SECRET): string {
  return createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')
}

function headers(overrides: Record<string, string | null> = {}): Headers {
  let now = Date.now()
  let rawBody = '{"event":"test"}'
  let base: Record<string, string> = {
    'x-webhook-timestamp': String(now),
    'x-webhook-signature': `sha256=${sign(now, rawBody)}`,
    'x-webhook-delivery-id': 'delivery-1',
  }
  let h = new Headers()
  for (let [k, v] of Object.entries({ ...base, ...overrides })) {
    if (v !== null) h.set(k, v)
  }
  return h
}

const RAW_BODY = '{"event":"test"}'

describe('webhook-signature', () => {
  it('accepts a correctly signed, fresh request', () => {
    let result = verifyWebhookSignature({
      headers: headers(),
      rawBody: RAW_BODY,
      secret: SECRET,
      now: Date.now(),
    })
    assert.equal(result.ok, true)
    if (result.ok) assert.equal(result.deliveryId, 'delivery-1')
  })

  it('rejects a missing signature header', () => {
    let result = verifyWebhookSignature({
      headers: headers({ 'x-webhook-signature': null }),
      rawBody: RAW_BODY,
      secret: SECRET,
      now: Date.now(),
    })
    assert.equal(result.ok, false)
  })

  it('rejects a missing timestamp header', () => {
    let result = verifyWebhookSignature({
      headers: headers({ 'x-webhook-timestamp': null }),
      rawBody: RAW_BODY,
      secret: SECRET,
      now: Date.now(),
    })
    assert.equal(result.ok, false)
  })

  it('rejects a missing delivery-id header', () => {
    let result = verifyWebhookSignature({
      headers: headers({ 'x-webhook-delivery-id': null }),
      rawBody: RAW_BODY,
      secret: SECRET,
      now: Date.now(),
    })
    assert.equal(result.ok, false)
  })

  it('rejects a tampered body', () => {
    let result = verifyWebhookSignature({
      headers: headers(),
      rawBody: '{"event":"tampered"}',
      secret: SECRET,
      now: Date.now(),
    })
    assert.equal(result.ok, false)
  })

  it('rejects a signature made with a different secret', () => {
    let now = Date.now()
    let result = verifyWebhookSignature({
      headers: headers({ 'x-webhook-signature': `sha256=${sign(now, RAW_BODY, 'other')}` }),
      rawBody: RAW_BODY,
      secret: SECRET,
      now,
    })
    assert.equal(result.ok, false)
  })

  it('rejects a stale timestamp outside the tolerance window', () => {
    let now = Date.now()
    let old = now - WEBHOOK_SIGNATURE_TOLERANCE_MS - 1000
    let result = verifyWebhookSignature({
      headers: headers({
        'x-webhook-timestamp': String(old),
        'x-webhook-signature': `sha256=${sign(old, RAW_BODY)}`,
      }),
      rawBody: RAW_BODY,
      secret: SECRET,
      now,
    })
    assert.equal(result.ok, false)
  })

  it('rejects a future timestamp outside the tolerance window', () => {
    let now = Date.now()
    let future = now + WEBHOOK_SIGNATURE_TOLERANCE_MS + 1000
    let result = verifyWebhookSignature({
      headers: headers({
        'x-webhook-timestamp': String(future),
        'x-webhook-signature': `sha256=${sign(future, RAW_BODY)}`,
      }),
      rawBody: RAW_BODY,
      secret: SECRET,
      now,
    })
    assert.equal(result.ok, false)
  })

  it('accepts a timestamp just inside the tolerance window', () => {
    let now = Date.now()
    let edge = now - WEBHOOK_SIGNATURE_TOLERANCE_MS + 1000
    let result = verifyWebhookSignature({
      headers: headers({
        'x-webhook-timestamp': String(edge),
        'x-webhook-signature': `sha256=${sign(edge, RAW_BODY)}`,
      }),
      rawBody: RAW_BODY,
      secret: SECRET,
      now,
    })
    assert.equal(result.ok, true)
  })

  it('rejects a non-numeric timestamp', () => {
    let result = verifyWebhookSignature({
      headers: headers({ 'x-webhook-timestamp': 'not-a-number' }),
      rawBody: RAW_BODY,
      secret: SECRET,
      now: Date.now(),
    })
    assert.equal(result.ok, false)
  })

  it('rejects a signature without the sha256= prefix', () => {
    let now = Date.now()
    let result = verifyWebhookSignature({
      headers: headers({ 'x-webhook-signature': sign(now, RAW_BODY) }),
      rawBody: RAW_BODY,
      secret: SECRET,
      now,
    })
    assert.equal(result.ok, false)
  })

  it('rejects an empty delivery-id', () => {
    let result = verifyWebhookSignature({
      headers: headers({ 'x-webhook-delivery-id': '   ' }),
      rawBody: RAW_BODY,
      secret: SECRET,
      now: Date.now(),
    })
    assert.equal(result.ok, false)
  })

  it('rejects an over-long delivery-id', () => {
    let result = verifyWebhookSignature({
      headers: headers({ 'x-webhook-delivery-id': 'x'.repeat(201) }),
      rawBody: RAW_BODY,
      secret: SECRET,
      now: Date.now(),
    })
    assert.equal(result.ok, false)
  })

  it('webhookSignatureHeader produces a verifiable sha256= signature', () => {
    let now = Date.now()
    let header = webhookSignatureHeader(SECRET, now, RAW_BODY)
    assert.ok(header.startsWith('sha256='))
    let result = verifyWebhookSignature({
      headers: headers({
        'x-webhook-timestamp': String(now),
        'x-webhook-signature': header,
      }),
      rawBody: RAW_BODY,
      secret: SECRET,
      now,
    })
    assert.equal(result.ok, true)
  })
})
