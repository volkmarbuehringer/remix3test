import { describe, it, before, after } from 'remix/test'
import * as assert from 'remix/assert'
import { createServer } from 'node:http'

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

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
}

describe('App-Webhook controller', () => {
  let hermesServer: ReturnType<typeof createServer>
  let hermesHits = 0
  let previousCallbackUrl: string | undefined
  let previousHermesUrl: string | undefined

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

    previousCallbackUrl = process.env.WEBHOOK_CALLBACK_URL
    previousHermesUrl = process.env.HERMES_URL
    process.env.WEBHOOK_CALLBACK_URL = 'http://127.0.0.1:44100/callback'

    await new Promise<void>((resolve) => {
      hermesServer = createServer((_req, res) => {
        hermesHits++
        res.writeHead(202, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ status: 'accepted', delivery_id: 'test-delivery-1' }))
      })
      hermesServer.listen(0, '127.0.0.1', () => {
        let addr = hermesServer.address()
        if (addr && typeof addr === 'object') {
          process.env.HERMES_URL = `http://127.0.0.1:${addr.port}/webhooks/app-webhook`
        }
        resolve()
      })
    })
  })

  after(async () => {
    hermesServer?.close()
    for (let id of cleanupIds) {
      await pool.query(`DELETE FROM webhook_requests WHERE id = $1`, [id])
    }
    cleanupIds = []
    await pool.query(`DELETE FROM api_tokens WHERE token_hash = $1`, [hashToken(authToken)])
    restoreEnv('WEBHOOK_CALLBACK_URL', previousCallbackUrl)
    restoreEnv('HERMES_URL', previousHermesUrl)
  })

  it('inserts payload, returns id + callbackUrl + payload, and forwards to hermes', async () => {
    let url = `${BASE}${system.appWebhook.href()}`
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
    assert.equal(json.callbackUrl, 'http://127.0.0.1:44100/callback')
    assert.deepEqual(json.payload, { event: 'test', data: { foo: 'bar' } })

    let { rows } = await pool.query('SELECT hermes_status FROM webhook_requests WHERE id = $1', [
      json.id,
    ])
    assert.equal(rows[0].hermes_status, '202', 'hermes_status should store the HTTP response code')
    cleanupIds.push(json.id)
  })

  it('inserts source_ip and headers from request', async () => {
    let url = `${BASE}${system.appWebhook.href()}`
    let response = await router.fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
        'X-Forwarded-For': '192.168.1.1',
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
    assert.ok(rows[0].source_ip.includes('192.168.1.1'))
    assert.ok(rows[0].headers['x-custom-header'])
    cleanupIds.push(json.id)
  })

  it('returns 401 when Authorization header is missing', async () => {
    let url = `${BASE}${system.appWebhook.href()}`
    let response = await router.fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'test' }),
    })
    assert.equal(response.status, 401)
  })

  it('returns 401 for non-Bearer Authorization scheme', async () => {
    let url = `${BASE}${system.appWebhook.href()}`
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
    let url = `${BASE}${system.appWebhook.href()}`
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
    let url = `${BASE}${system.appWebhook.href()}`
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
    let url = `${BASE}${system.appWebhook.href()}`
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
    let url = `${BASE}${system.appWebhook.href()}`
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
      let url = `${BASE}${system.appWebhook.href()}`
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

  it('records an aborted wait when the caller disconnects', async (t) => {
    let url = `${BASE}${system.appWebhook.href()}`
    let client = new AbortController()
    let fetchMock = t.mock.method(globalThis, 'fetch')
    fetchMock.mock.mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          let signal = init?.signal
          if (!signal) {
            reject(new Error('expected a fetch signal'))
            return
          }
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          // Disconnect only once the handler is waiting on Hermes, so body
          // parsing and the insert above have already completed.
          setTimeout(() => client.abort(new Error('caller disconnected')), 10)
        }),
    )

    let response = router.fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ event: 'abort-test' }),
      signal: client.signal,
    })

    await assert.rejects(() => response, /caller disconnected/)

    let { rows } = await pool.query(
      `SELECT id, hermes_status FROM webhook_requests
       WHERE payload->>'event' = 'abort-test'
       ORDER BY created_at DESC LIMIT 1`,
    )
    assert.equal(rows[0]?.hermes_status, 'aborted', 'a disconnect must not be recorded as error')
    if (rows[0]?.id) cleanupIds.push(rows[0].id)
  })

  // ---------------------------------------------------------------------------
  // HMAC signature + delivery-id idempotency (opt-in via WEBHOOK_SIGNING_SECRET)
  // ---------------------------------------------------------------------------
  describe('with WEBHOOK_SIGNING_SECRET set', () => {
    let SECRET = 'test-app-webhook-signing-secret'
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
      return router.fetch(`${BASE}${system.appWebhook.href()}`, {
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

    it('accepts a signed request and forwards to Hermes once', async () => {
      let body = JSON.stringify({ event: 'signed-app' })
      let deliveryId = `test-app-signed-${Date.now()}`
      let hitsBefore = hermesHits
      let response = await post(body, signedWebhookHeaders(body, SECRET, { deliveryId }))
      assert.equal(response.status, 200)
      let json = await response.json()
      cleanupIds.push(json.id)
      assert.equal(
        hermesHits,
        hitsBefore + 1,
        'a fresh delivery must forward to Hermes exactly once',
      )
    })

    it('does not re-forward a replayed delivery to Hermes', async () => {
      let body = JSON.stringify({ event: 'replay-app' })
      let deliveryId = `test-app-replay-${Date.now()}`
      let headers = signedWebhookHeaders(body, SECRET, { deliveryId })

      let first = await post(body, headers)
      assert.equal(first.status, 200)
      let firstJson = await first.json()
      cleanupIds.push(firstJson.id)
      let hitsAfterFirst = hermesHits

      // A retry may re-sign a different body under the same delivery id; the
      // stored original payload must win and Hermes must not be called again.
      let retryBody = JSON.stringify({ event: 'replay-app', extra: 'retry' })
      let retryHeaders = signedWebhookHeaders(retryBody, SECRET, { deliveryId })
      let second = await post(retryBody, retryHeaders)
      assert.equal(second.status, 200)
      let secondJson = await second.json()
      assert.equal(secondJson.id, firstJson.id)
      assert.equal(secondJson.duplicate, true)
      assert.deepEqual(
        secondJson.payload,
        { event: 'replay-app' },
        'a replay must return the stored original payload',
      )
      assert.equal(hermesHits, hitsAfterFirst, 'a replay must not re-forward to Hermes')
    })
  })
})
