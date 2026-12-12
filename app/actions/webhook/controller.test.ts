import { describe, it, before, after } from 'remix/test'
import * as assert from 'remix/assert'

import { router } from '../../test-router.ts'
import { system } from '../../routes.ts'
import { initializeAppDatabase, db } from '../../db.ts'
import { pool } from '../../../test/pool.ts'
import { generateApiToken, hashToken, computeTokenExpiry } from '../../utils/api-token.ts'
import { users } from '../../data/schema.ts'
import { signedWebhookHeaders } from '../../../test/utils.ts'

const BASE = 'https://remix.run'
let authToken: string
let cleanupIds: string[] = []

describe('Webhook controller', () => {
  before(async () => {
    await initializeAppDatabase()
    let adminUser = await db.findOne(users, { where: { email: 'admin@newapp.com' } })
    if (!adminUser) throw new Error('Admin user not found')
    let rawToken = generateApiToken()
    let tokenHash = hashToken(rawToken)
    await pool.query(
      `INSERT INTO api_tokens (user_id, token_hash, created_at, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [adminUser.id, tokenHash, Date.now(), computeTokenExpiry()],
    )
    authToken = rawToken
  })

  after(async () => {
    for (let id of cleanupIds) {
      await pool.query(`DELETE FROM webhook_requests WHERE id = $1`, [id])
    }
    cleanupIds = []
    await pool.query(`DELETE FROM api_tokens WHERE token_hash = $1`, [hashToken(authToken)])
  })

  it('inserts payload and returns id', async () => {
    let url = `${BASE}${system.webhook.href()}`
    let rawBody = JSON.stringify({ event: 'test', data: { foo: 'bar' } })
    let response = await router.fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: rawBody,
    })

    assert.equal(response.status, 200)
    let json = await response.json()
    assert.ok(typeof json.id === 'string' && json.id.length > 0, 'should return a UUID string')

    let { rows } = await pool.query('SELECT payload FROM webhook_requests WHERE id = $1', [json.id])
    assert.deepEqual(rows[0].payload, { event: 'test', data: { foo: 'bar' } })
    cleanupIds.push(json.id)
  })

  it('inserts source_ip and headers from request', async () => {
    let url = `${BASE}${system.webhook.href()}`
    let response = await router.fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
        'X-Forwarded-For': '10.0.0.1',
        'X-Custom-Header': 'test-value',
      },
      body: JSON.stringify({ msg: 'hello' }),
    })

    let json = await response.json()
    assert.equal(response.status, 200)

    let { rows } = await pool.query(
      'SELECT source_ip, headers FROM webhook_requests WHERE id = $1',
      [json.id],
    )
    assert.ok(rows[0].source_ip.includes('10.0.0.1'))
    assert.ok(rows[0].headers['x-custom-header'])
    cleanupIds.push(json.id)
  })

  it('returns 401 when Authorization header is missing', async () => {
    let url = `${BASE}${system.webhook.href()}`
    let response = await router.fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'test' }),
    })
    assert.equal(response.status, 401)
  })

  it('returns 401 for non-Bearer Authorization scheme', async () => {
    let url = `${BASE}${system.webhook.href()}`
    let response = await router.fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Basic ' + Buffer.from('user:pass').toString('base64'),
      },
      body: JSON.stringify({ event: 'test' }),
    })
    assert.equal(response.status, 401)
  })

  it('returns 401 for empty Bearer token', async () => {
    let url = `${BASE}${system.webhook.href()}`
    let response = await router.fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ',
      },
      body: JSON.stringify({ event: 'test' }),
    })
    assert.equal(response.status, 401)
  })

  it('returns 401 for invalid token', async () => {
    let url = `${BASE}${system.webhook.href()}`
    let response = await router.fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer wrong-token',
      },
      body: JSON.stringify({ event: 'test' }),
    })
    assert.equal(response.status, 401)
  })

  it('returns 400 for non-JSON content type', async () => {
    let url = `${BASE}${system.webhook.href()}`
    let response = await router.fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain',
        Authorization: `Bearer ${authToken}`,
      },
      body: 'not json',
    })
    assert.equal(response.status, 400)
  })

  it('returns 413 for oversized payload', async () => {
    let largePayload = 'x'.repeat(300 * 1024)
    let body = JSON.stringify({ data: largePayload })
    let url = `${BASE}${system.webhook.href()}`
    let response = await router.fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
        'Content-Length': String(body.length),
      },
      body,
    })
    assert.equal(response.status, 413)
  })

  it('returns 403 for a non-admin customer token', async () => {
    let customer = await db.findOne(users, { where: { email: 'user@newapp.com' } })
    if (!customer) throw new Error('Customer user not found')
    let rawToken = generateApiToken()
    await pool.query(
      `INSERT INTO api_tokens (user_id, token_hash, created_at, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [customer.id, hashToken(rawToken), Date.now(), computeTokenExpiry()],
    )
    try {
      let url = `${BASE}${system.webhook.href()}`
      let response = await router.fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${rawToken}`,
        },
        body: JSON.stringify({ event: 'test' }),
      })
      assert.equal(response.status, 403)
    } finally {
      await pool.query('DELETE FROM api_tokens WHERE token_hash = $1', [hashToken(rawToken)])
    }
  })

  // ---------------------------------------------------------------------------
  // HMAC signature + delivery-id idempotency (opt-in via WEBHOOK_SIGNING_SECRET)
  // ---------------------------------------------------------------------------
  describe('with WEBHOOK_SIGNING_SECRET set', () => {
    const SECRET = 'test-webhook-signing-secret'
    let previousSecret: string | undefined

    before(() => {
      previousSecret = process.env.WEBHOOK_SIGNING_SECRET
      process.env.WEBHOOK_SIGNING_SECRET = SECRET
    })

    after(() => {
      if (previousSecret === undefined) delete process.env.WEBHOOK_SIGNING_SECRET
      else process.env.WEBHOOK_SIGNING_SECRET = previousSecret
    })

    function post(body: string, headers: Record<string, string> = {}) {
      return router.fetch(`${BASE}${system.webhook.href()}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
          ...headers,
        },
        body,
      })
    }

    it('rejects an unsigned request even with a valid bearer token', async () => {
      let response = await post(JSON.stringify({ event: 'unsigned' }))
      assert.equal(response.status, 401)
    })

    it('accepts a signed request and stores the delivery id', async () => {
      let body = JSON.stringify({ event: 'signed' })
      let deliveryId = `test-signed-${Date.now()}`
      let response = await post(body, signedWebhookHeaders(body, SECRET, { deliveryId }))
      assert.equal(response.status, 200)
      let json = await response.json()
      cleanupIds.push(json.id)

      let { rows } = await pool.query('SELECT delivery_id FROM webhook_requests WHERE id = $1', [
        json.id,
      ])
      assert.equal(rows[0].delivery_id, deliveryId)
    })

    it('rejects a tampered body', async () => {
      let signedBody = JSON.stringify({ event: 'original' })
      let response = await post(
        JSON.stringify({ event: 'tampered' }),
        signedWebhookHeaders(signedBody, SECRET),
      )
      assert.equal(response.status, 401)
    })

    it('rejects a stale timestamp', async () => {
      let body = JSON.stringify({ event: 'stale' })
      let stale = String(Date.now() - 10 * 60 * 1000)
      let response = await post(body, signedWebhookHeaders(body, SECRET, { timestamp: stale }))
      assert.equal(response.status, 401)
    })

    it('rejects a missing delivery id', async () => {
      let body = JSON.stringify({ event: 'no-delivery-id' })
      let headers = signedWebhookHeaders(body, SECRET)
      delete headers['X-Webhook-Delivery-Id']
      let response = await post(body, headers)
      assert.equal(response.status, 401)
    })

    it('returns the original id for a replayed delivery without a second row', async () => {
      let body = JSON.stringify({ event: 'replay' })
      let deliveryId = `test-replay-${Date.now()}`
      let headers = signedWebhookHeaders(body, SECRET, { deliveryId })

      let first = await post(body, headers)
      assert.equal(first.status, 200)
      let firstJson = await first.json()
      cleanupIds.push(firstJson.id)

      let second = await post(body, headers)
      assert.equal(second.status, 200)
      let secondJson = await second.json()
      assert.equal(secondJson.id, firstJson.id, 'a replay must resolve to the original row')
      assert.equal(secondJson.duplicate, true)

      let { rows } = await pool.query(
        'SELECT COUNT(*)::int AS n FROM webhook_requests WHERE delivery_id = $1',
        [deliveryId],
      )
      assert.equal(rows[0].n, 1, 'a replay must not insert a second row')
    })

    it('records a security event for a rejected signature', async () => {
      let body = JSON.stringify({ event: 'bad-signature' })
      let deliveryId = `test-badsig-${Date.now()}`
      let headers = signedWebhookHeaders(body, SECRET, {
        deliveryId,
        signature: 'sha256=deadbeef',
      })
      let response = await post(body, headers)
      assert.equal(response.status, 401)

      let { rows } = await pool.query(
        `SELECT event_type FROM security_events
         WHERE event_type = 'webhook_signature_failed' AND details->>'deliveryId' = $1`,
        [deliveryId],
      )
      assert.equal(rows.length, 1, 'a rejected signature must be logged as a security event')
      await pool.query(
        `DELETE FROM security_events
         WHERE event_type = 'webhook_signature_failed' AND details->>'deliveryId' = $1`,
        [deliveryId],
      )
    })
  })
})
