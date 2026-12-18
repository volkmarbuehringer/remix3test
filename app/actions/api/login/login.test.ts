import { describe, it, before, after } from 'remix/test'
import * as assert from 'remix/assert'
import { DataTableConstraintError, DataTableDatabaseError } from 'remix/data-table'

import { router } from '../../../test-router.ts'
import { initializeAppDatabase } from '../../../db.ts'
import { db } from '../../../db.ts'
import { users } from '../../../data/schema.ts'
import { hashPassword } from '../../../utils/password-hash.ts'
import { __resetLoginRateLimits } from '../../../utils/login-rate-limit.ts'
import { routes } from '../../../routes.ts'
import { pool } from '../../../../test/pool.ts'
import { createCsrfSession } from '../../../../test/utils.ts'
import { isTokenHashCollision } from './controller.tsx'
import { LEGACY_PASSWORD, LEGACY_PASSWORD_HASH } from '../../../../test/legacy-password.ts'

const BASE = 'https://remix.run'

describe('API Login controller', () => {
  before(async () => {
    await initializeAppDatabase()

    // Create an unverified user for testing the 403 path
    let existing = await db.findOne(users, { where: { email: 'unverified@test.com' } })
    if (!existing) {
      await db.create(users, {
        email: 'unverified@test.com',
        password_hash: await hashPassword('test-password-123'),
        name: 'Unverified User',
        email_verified: 0,
      })
    }
  })

  it('POST /api/login returns token for valid credentials', async () => {
    let response = await router.fetch(`${BASE}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@newapp.com',
        password: process.env.SEED_ADMIN_PASSWORD!,
      }),
    })
    assert.equal(response.status, 200)
    let body = await response.json()
    assert.equal(typeof body.token, 'string', 'should return a token string')
    assert.ok(body.token.startsWith('tok_'), 'token should start with tok_')
  })

  it('POST /api/login returns 401 for invalid password', async () => {
    let response = await router.fetch(`${BASE}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@newapp.com',
        password: 'wrong-password',
      }),
    })
    assert.equal(response.status, 401)
    let body = await response.json()
    assert.equal(body.error, 'Invalid email or password')
  })

  it('upgrades a weaker stored hash on the next successful login', async () => {
    let email = 'legacy-hash@test.com'
    await db.deleteMany(users, { where: { email } })
    await db.create(users, {
      email,
      password_hash: LEGACY_PASSWORD_HASH,
      name: 'Legacy Hash',
      email_verified: 1,
    })

    try {
      let response = await router.fetch(`${BASE}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: LEGACY_PASSWORD }),
      })
      assert.equal(response.status, 200, 'the old hash must still authenticate')

      let upgraded = await db.findOne(users, { where: { email } })
      assert.match(
        String(upgraded?.password_hash),
        /^pbkdf2_sha256\$600000\$/,
        'the row must be rewritten at the current work factor',
      )
    } finally {
      await db.deleteMany(users, { where: { email } })
    }
  })

  it('POST /api/login returns 401 for non-existent user', async () => {
    let response = await router.fetch(`${BASE}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'nobody@example.com',
        password: 'some-password',
      }),
    })
    assert.equal(response.status, 401)
    let body = await response.json()
    assert.equal(body.error, 'Invalid email or password')
  })

  it('POST /api/login returns 400 for missing fields', async () => {
    let response = await router.fetch(`${BASE}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: '' }),
    })
    assert.equal(response.status, 400)
    let body = await response.json()
    assert.equal(body.error, 'Email and password are required')
  })

  it('POST /api/login returns 400 for invalid JSON', async () => {
    let response = await router.fetch(`${BASE}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not-json',
    })
    assert.equal(response.status, 400)
  })

  it('POST /api/login returns 403 for unverified email', async () => {
    let response = await router.fetch(`${BASE}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'unverified@test.com',
        password: 'test-password-123',
      }),
    })
    assert.equal(response.status, 403)
    let body = await response.json()
    assert.equal(body.error, 'Email not verified')
  })

  it('POST /api/login rejects a disabled account with the generic 401 and issues no token', async () => {
    let email = `api-disabled-${Date.now()}@test.com`
    let password = 'disabled-password-123!'
    let inserted = await pool.query(
      `INSERT INTO users (email, password_hash, name, role, email_verified, disabled_at, created_at, updated_at)
       VALUES ($1, $2, $3, 'customer', 1, $4, $4, $4) RETURNING id`,
      [email, await hashPassword(password), 'Disabled User', Date.now()],
    )
    let userId = Number(inserted.rows[0].id)
    try {
      let response = await router.fetch(`${BASE}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      assert.equal(response.status, 401)
      let body = await response.json()
      assert.equal(body.error, 'Invalid email or password')

      let tokens = await pool.query('SELECT id FROM api_tokens WHERE user_id = $1', [userId])
      assert.equal(tokens.rows.length, 0, 'disabled account must not receive a bearer token')

      let events = await pool.query(
        `SELECT details FROM security_events WHERE email = $1 AND event_type = 'api_login_failed' ORDER BY id DESC LIMIT 1`,
        [email],
      )
      assert.equal(events.rows[0]?.details?.reason, 'account_disabled')
    } finally {
      await pool.query('DELETE FROM security_events WHERE email = $1', [email])
      await pool.query('DELETE FROM api_tokens WHERE user_id = $1', [userId])
      await pool.query('DELETE FROM users WHERE id = $1', [userId])
      __resetLoginRateLimits()
    }
  })

  it('POST /api/login rejects oversized email and password fields', async () => {
    let response = await router.fetch(`${BASE}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `${'a'.repeat(300)}@example.com`,
        password: 'x',
      }),
    })
    assert.equal(response.status, 400)

    let longPassword = await router.fetch(`${BASE}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@newapp.com', password: 'p'.repeat(300) }),
    })
    assert.equal(longPassword.status, 400)
  })

  it('classifies a wrapped 23505 unique violation as a token-hash collision', () => {
    let cause = Object.assign(
      new Error('duplicate key value violates unique constraint "api_tokens_token_hash_key"'),
      { code: '23505' },
    )
    let wrapped = new DataTableDatabaseError('Database query failed', { cause })

    assert.ok(isTokenHashCollision(wrapped), 'the wrapped 23505 must trigger the retry path')
    assert.ok(!isTokenHashCollision(new DataTableConstraintError('unrelated')))
    assert.ok(!isTokenHashCollision(new Error('connection reset')))
  })
})

// ---------------------------------------------------------------------------
// H1: /api/login and /auth/login must share ONE escalating account lockout.
// The API endpoint used to have its own 10/60s limiter with no long-tier
// lockout, and its attempt() counted successful logins too.
// ---------------------------------------------------------------------------

describe('API login shares the browser account lockout (H1)', () => {
  let LOCK_EMAIL = `api-lock-${Date.now()}@example.com`

  before(async () => {
    await initializeAppDatabase()
    __resetLoginRateLimits()
  })

  after(() => {
    __resetLoginRateLimits()
  })

  async function postApiLogin(email: string, password: string) {
    return router.fetch(`${BASE}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
  }

  it('applies the escalating short-tier lockout after 5 failed attempts', async () => {
    for (let i = 0; i < 5; i++) {
      let response = await postApiLogin(LOCK_EMAIL, 'wrong-password')
      assert.equal(response.status, 401, `failure ${i + 1} should be rejected, not throttled`)
    }

    let blocked = await postApiLogin(LOCK_EMAIL, 'wrong-password')
    assert.equal(blocked.status, 429, 'the 6th attempt must be rate-limited')
    assert.ok(blocked.headers.get('Retry-After'), 'a 429 must carry Retry-After')
    let body = await blocked.json()
    assert.equal(body.error, 'Too many requests. Try again later.')
  })

  it('blocks the browser login with the same lockout state', async () => {
    // The browser form schema only trims; the API lowercases. The shared
    // limiter normalizes both, so a differently-cased email cannot split the
    // budget across two keys.
    let mixedCaseEmail = LOCK_EMAIL.replace('api-lock', 'Api-Lock')
    let { cookie, csrfToken } = await createCsrfSession(`${BASE}${routes.auth.login.index.href()}`)
    let response = await router.fetch(`${BASE}${routes.auth.login.index.href()}`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: new URLSearchParams({
        email: mixedCaseEmail,
        password: 'wrong-password',
        _csrf: csrfToken,
      }),
      redirect: 'manual',
    })

    assert.equal(response.status, 429, 'the browser login must see the API-induced lockout')
    let html = await response.text()
    assert.ok(html.includes('Zu viele Versuche'), 'the browser surfaces the lockout message')
  })

  it('counts only failures and clears stale failures on success', async () => {
    __resetLoginRateLimits()
    let password = process.env.SEED_ADMIN_PASSWORD!

    // Four wrong passwords must not trigger a lockout, but they do consume
    // the shared failure budget.
    for (let i = 0; i < 4; i++) {
      let response = await postApiLogin('admin@newapp.com', 'wrong-password')
      assert.equal(response.status, 401, `failed login ${i + 1} should be rejected`)
    }

    // The old limiter used attempt() on every request (10/60s), so 11 valid
    // logins would have produced a 429. Successes must not consume the budget.
    for (let i = 0; i < 11; i++) {
      let response = await postApiLogin('admin@newapp.com', password)
      assert.equal(response.status, 200, `successful login ${i + 1} must not be throttled`)
    }

    // A successful login resets the per-email failures: another four wrong
    // passwords are still rejected with 401 rather than 429.
    for (let i = 0; i < 4; i++) {
      let response = await postApiLogin('admin@newapp.com', 'wrong-password')
      assert.equal(response.status, 401, 'the reset leaves a full fresh budget')
    }
  })

  it('caps a parallel burst at the window size', async () => {
    // The regression: check() → await PBKDF2 → record() let every request in a
    // burst observe a free slot, so 5/15 s became "5 per event-loop turn".
    // Reserving before the hash means only the first five may start.
    __resetLoginRateLimits()
    let email = `api-burst-${Date.now()}@example.com`

    let responses = await Promise.all(
      Array.from({ length: 8 }, () => postApiLogin(email, 'wrong-password')),
    )
    let statuses = responses.map((response) => response.status)

    assert.equal(statuses.filter((status) => status === 401).length, 5, 'five guesses may start')
    assert.equal(statuses.filter((status) => status === 429).length, 3, 'the rest are throttled')

    let throttled = responses.filter((response) => response.status === 429)
    assert.ok(
      throttled.every((response) => response.headers.get('Retry-After')),
      'every throttled response carries Retry-After',
    )
  })
})
