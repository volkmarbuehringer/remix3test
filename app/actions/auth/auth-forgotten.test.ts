import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'

import { router } from '../../test-router.ts'
import { createCsrfSession, extractCookie } from '../../../test/utils.ts'
import { routes } from '../../routes.ts'
import { initializeAppDatabase } from '../../db.ts'

import { pool } from '../../../test/pool.ts'
import { hashToken } from '../../utils/api-token.ts'
const BASE = 'https://remix.run'

const TEST_PREFIX = `frgt-${Date.now()}-`

describe('Auth Forgot Password controller', () => {
  before(async () => {
    await initializeAppDatabase()
  })
  describe('index (GET /auth/forgotten)', () => {
    it('returns the forgot password form', async () => {
      let response = await router.fetch(`${BASE}${routes.auth.forgotten.index.href()}`)

      assert.equal(response.status, 200)
      let html = await response.text()

      assert.ok(html.includes('Passwort vergessen?'), 'page should contain heading')
      assert.ok(html.includes('<form'), 'page should contain a form element')
      assert.ok(html.includes('method="POST"'), 'form method should be POST')
      assert.ok(html.includes('name="email"'), 'should have email input')
      assert.ok(html.includes('type="submit"'), 'should have submit button')
      assert.ok(
        html.includes('Link zum Zurücksetzen senden'),
        'should have send-reset-link button text',
      )
      assert.ok(html.includes('name="_csrf"'), 'form should include CSRF token input')
    })
  })

  describe('POST /auth/forgotten (action)', () => {
    it('with valid existing email PRGs to the success page', async () => {
      let { cookie, csrfToken } = await createCsrfSession(
        `${BASE}${routes.auth.forgotten.index.href()}`,
      )

      let response = await router.fetch(`${BASE}${routes.auth.forgotten.action.href()}`, {
        method: 'POST',
        headers: { Cookie: cookie },
        body: new URLSearchParams({
          email: 'user@newapp.com',
          _csrf: csrfToken,
        }),
        redirect: 'manual',
      })

      // Guide 11 §"Redirect after saving": the POST writes the reset token and
      // sends mail, so it must PRG rather than render success at 200 (a refresh
      // would otherwise regenerate the token and invalidate the mailed link).
      assert.equal(response.status, 303)
      assert.equal(
        response.headers.get('Location'),
        routes.auth.forgotten.index.href() + '?sent=1',
        'should redirect to the GET confirmation page',
      )

      let follow = await router.fetch(`${BASE}${routes.auth.forgotten.index.href()}?sent=1`, {
        headers: { Cookie: cookie },
      })
      assert.equal(follow.status, 200)
      let html = await follow.text()
      assert.ok(html.includes('E-Mail prüfen'), 'should show success message')
      assert.ok(
        html.includes('Link zum Zurücksetzen des Passworts gesendet'),
        'should mention reset link sent',
      )
    })

    it('stores only the SHA-256 hash of the reset token, never the raw token (M1)', async () => {
      let email = `${TEST_PREFIX}hashed-at-rest@example.com`
      await pool.query(
        `INSERT INTO users (email, password_hash, name, role, email_verified, created_at)
         VALUES ($1, $2, $3, $4, 1, $5)`,
        [email, 'old-hash', 'Hashed At Rest', 'customer', Date.now()],
      )

      let { cookie, csrfToken } = await createCsrfSession(
        `${BASE}${routes.auth.forgotten.index.href()}`,
      )
      let response = await router.fetch(`${BASE}${routes.auth.forgotten.action.href()}`, {
        method: 'POST',
        headers: { Cookie: cookie },
        body: new URLSearchParams({ email, _csrf: csrfToken }),
        redirect: 'manual',
      })
      assert.equal(response.status, 303)

      let row = await pool.query('SELECT password_reset_token FROM users WHERE email = $1', [email])
      let stored = row.rows[0].password_reset_token as string
      assert.ok(stored, 'a reset token must be stored')
      assert.match(
        stored,
        /^[0-9a-f]{64}$/,
        'the stored value must be a SHA-256 hex digest, not the raw base64url token',
      )
    })

    it('with non-existing email returns same success page (no user enumeration)', async () => {
      let { cookie, csrfToken } = await createCsrfSession(
        `${BASE}${routes.auth.forgotten.index.href()}`,
      )

      let response = await router.fetch(`${BASE}${routes.auth.forgotten.action.href()}`, {
        method: 'POST',
        headers: { Cookie: cookie },
        body: new URLSearchParams({
          email: `nonexistent-${Date.now()}@example.com`,
          _csrf: csrfToken,
        }),
        redirect: 'manual',
      })

      assert.equal(response.status, 303)
      assert.equal(
        response.headers.get('Location'),
        routes.auth.forgotten.index.href() + '?sent=1',
        'the enumeration-safe response must look identical',
      )

      let follow = await router.fetch(`${BASE}${routes.auth.forgotten.index.href()}?sent=1`, {
        headers: { Cookie: cookie },
      })
      let html = await follow.text()
      assert.ok(html.includes('E-Mail prüfen'), 'should show same success message')
      assert.ok(
        html.includes('Link zum Zurücksetzen des Passworts gesendet'),
        'should mention reset link sent',
      )
    })

    it('does not rotate the reset token when the confirmation page is refreshed', async () => {
      let email = `${TEST_PREFIX}refresh@example.com`
      await pool.query(
        `INSERT INTO users (email, password_hash, name, role, email_verified, created_at)
         VALUES ($1, $2, $3, $4, 1, $5)`,
        [email, 'old-hash', 'Refresh Test User', 'customer', Date.now()],
      )

      let { cookie, csrfToken } = await createCsrfSession(
        `${BASE}${routes.auth.forgotten.index.href()}`,
      )
      let submitted = await router.fetch(`${BASE}${routes.auth.forgotten.action.href()}`, {
        method: 'POST',
        headers: { Cookie: cookie },
        body: new URLSearchParams({ email, _csrf: csrfToken }),
        redirect: 'manual',
      })
      assert.equal(submitted.status, 303)

      let tokenBefore = await pool.query(
        'SELECT password_reset_token FROM users WHERE email = $1',
        [email],
      )
      assert.ok(tokenBefore.rows[0].password_reset_token, 'the POST should store a token')

      for (let i = 0; i < 2; i++) {
        let refresh = await router.fetch(`${BASE}${routes.auth.forgotten.index.href()}?sent=1`, {
          headers: { Cookie: cookie },
        })
        assert.equal(refresh.status, 200)
      }

      let tokenAfter = await pool.query('SELECT password_reset_token FROM users WHERE email = $1', [
        email,
      ])
      assert.equal(
        tokenAfter.rows[0].password_reset_token,
        tokenBefore.rows[0].password_reset_token,
        'refreshing the GET destination must not re-run the POST',
      )
    })

    it('with invalid email format returns validation error', async () => {
      let { cookie, csrfToken } = await createCsrfSession(
        `${BASE}${routes.auth.forgotten.index.href()}`,
      )

      let response = await router.fetch(`${BASE}${routes.auth.forgotten.action.href()}`, {
        method: 'POST',
        headers: { Cookie: cookie },
        body: new URLSearchParams({
          email: 'not-an-email',
          _csrf: csrfToken,
        }),
        redirect: 'manual',
      })

      assert.equal(response.status, 400)
      let html = await response.text()
      assert.ok(html.includes('valid email'), 'should show validation error')
      assert.ok(
        html.includes('value="not-an-email"'),
        'the submitted email should be preserved in the re-rendered form (guide 11)',
      )
    })

    it('rate limits after too many attempts', async () => {
      let email = `${TEST_PREFIX}ratelimit@example.com`

      for (let i = 0; i < 5; i++) {
        let session = await createCsrfSession(`${BASE}${routes.auth.forgotten.index.href()}`)
        await router.fetch(`${BASE}${routes.auth.forgotten.action.href()}`, {
          method: 'POST',
          headers: { Cookie: session.cookie },
          body: new URLSearchParams({
            email,
            _csrf: session.csrfToken,
          }),
          redirect: 'manual',
        })
      }

      let finalSession = await createCsrfSession(`${BASE}${routes.auth.forgotten.index.href()}`)
      let response = await router.fetch(`${BASE}${routes.auth.forgotten.action.href()}`, {
        method: 'POST',
        headers: { Cookie: finalSession.cookie },
        body: new URLSearchParams({
          email,
          _csrf: finalSession.csrfToken,
        }),
        redirect: 'manual',
      })

      assert.equal(response.status, 429, 'should return 429 when rate limited')
    })
  })

  describe('GET /auth/forgotten/:token (reset form)', () => {
    it('with valid token renders reset form', async () => {
      let email = `${TEST_PREFIX}validtoken@example.com`
      let token = 'valid-reset-token-' + Date.now()
      let expires = Date.now() + 3600000

      await pool.query(
        `INSERT INTO users (email, password_hash, name, role, email_verified, created_at, password_reset_token, password_reset_expires)
         VALUES ($1, $2, $3, $4, 1, $5, $6, $7)
         ON CONFLICT (email) DO UPDATE SET password_reset_token = $6, password_reset_expires = $7`,
        [email, 'old-hash', 'Valid Token User', 'customer', Date.now(), hashToken(token), expires],
      )

      let response = await router.fetch(
        `${BASE}${routes.auth.forgottenReset.index.href({ token })}`,
      )

      assert.equal(response.status, 200)
      let html = await response.text()

      assert.ok(html.includes('Neues Passwort festlegen'), 'should contain reset heading')
      assert.ok(html.includes('name="password"'), 'should have password input')
      assert.ok(html.includes('name="confirmPassword"'), 'should have confirm password input')
      assert.ok(html.includes('Neues Passwort speichern'), 'should have reset button')
      assert.ok(html.includes('name="_csrf"'), 'form should include CSRF token input')
    })

    it('with expired token shows error', async () => {
      let email = `${TEST_PREFIX}expired@example.com`
      let token = 'expired-token-' + Date.now()
      let expires = Date.now() - 1000

      await pool.query(
        `INSERT INTO users (email, password_hash, name, role, email_verified, created_at, password_reset_token, password_reset_expires)
         VALUES ($1, $2, $3, $4, 1, $5, $6, $7)
         ON CONFLICT (email) DO UPDATE SET password_reset_token = $6, password_reset_expires = $7`,
        [email, 'old-hash', 'Expired User', 'customer', Date.now(), hashToken(token), expires],
      )

      let response = await router.fetch(
        `${BASE}${routes.auth.forgottenReset.index.href({ token })}`,
      )

      assert.equal(response.status, 400)
      let html = await response.text()
      assert.ok(html.includes('abgelaufen'), 'should show expired error')
    })

    it('rejects a reset token without expiration metadata', async () => {
      let email = `${TEST_PREFIX}null-expiry@example.com`
      let token = 'null-expiry-reset-token-' + Date.now()
      await pool.query(
        `INSERT INTO users (email, password_hash, name, role, email_verified, created_at, password_reset_token, password_reset_expires)
         VALUES ($1, $2, $3, $4, 1, $5, $6, $7)
         ON CONFLICT (email) DO UPDATE SET password_reset_token = $6, password_reset_expires = $7`,
        [email, 'old-hash', 'Null Expiry User', 'customer', Date.now(), hashToken(token), null],
      )

      let page = await router.fetch(`${BASE}${routes.auth.forgottenReset.index.href({ token })}`)
      assert.equal(page.status, 400)
      assert.ok((await page.text()).includes('Link abgelaufen'))

      let { cookie, csrfToken } = await createCsrfSession(
        `${BASE}${routes.auth.login.index.href()}`,
      )
      let submitted = await router.fetch(
        `${BASE}${routes.auth.forgottenReset.action.href({ token })}`,
        {
          method: 'POST',
          headers: { Cookie: cookie },
          body: new URLSearchParams({
            password: 'NewSecure1!pass',
            confirmPassword: 'NewSecure1!pass',
            _csrf: csrfToken,
          }),
          redirect: 'manual',
        },
      )
      assert.equal(submitted.status, 400)
      let row = await pool.query('SELECT password_hash FROM users WHERE email = $1', [email])
      assert.equal(row.rows[0]?.password_hash, 'old-hash', 'password must not change')
    })

    it('with unknown token shows error', async () => {
      let response = await router.fetch(
        `${BASE}${routes.auth.forgottenReset.index.href({ token: 'nonexistent-token-xyz' })}`,
      )

      assert.equal(response.status, 400)
      let html = await response.text()
      assert.ok(html.includes('Ungültiger Link zum Zurücksetzen'), 'should show invalid link error')
    })
  })

  describe('POST /auth/forgotten/:token (reset action)', () => {
    it('with valid token and password redirects to login', async () => {
      let email = `${TEST_PREFIX}reset@example.com`
      let token = 'reset-action-token-' + Date.now()
      let expires = Date.now() + 3600000

      await pool.query(
        `INSERT INTO users (email, password_hash, name, role, email_verified, created_at, password_reset_token, password_reset_expires)
         VALUES ($1, $2, $3, $4, 1, $5, $6, $7)
         ON CONFLICT (email) DO UPDATE SET password_reset_token = $6, password_reset_expires = $7`,
        [email, 'old-hash', 'Reset Test User', 'customer', Date.now(), hashToken(token), expires],
      )

      let { cookie, csrfToken } = await createCsrfSession(
        `${BASE}${routes.auth.forgottenReset.index.href({ token })}`,
      )

      let response = await router.fetch(
        `${BASE}${routes.auth.forgottenReset.action.href({ token })}`,
        {
          method: 'POST',
          headers: { Cookie: cookie },
          body: new URLSearchParams({
            password: 'newSecurePassword123!',
            confirmPassword: 'newSecurePassword123!',
            _csrf: csrfToken,
          }),
          redirect: 'manual',
        },
      )

      assert.equal(response.status, 303, 'should redirect on success')
      assert.equal(
        response.headers.get('Location'),
        routes.auth.login.index.href(),
        'should redirect to login',
      )

      // The flash must survive the redirect on the regenerated session and be
      // rendered by the login page's FlashBanner (guide 11 §"Redirect after saving").
      let loginCookie = extractCookie(response)
      let login = await router.fetch(`${BASE}${routes.auth.login.index.href()}`, {
        headers: { Cookie: loginCookie },
      })
      assert.equal(login.status, 200)
      let loginHtml = await login.text()
      assert.ok(
        loginHtml.includes('Passwort erfolgreich zurückgesetzt! Bitte melden Sie sich an.'),
        'the login page should render the one-shot reset message',
      )

      let loginAgain = await router.fetch(`${BASE}${routes.auth.login.index.href()}`, {
        headers: { Cookie: loginCookie },
      })
      assert.ok(
        !(await loginAgain.text()).includes('Passwort erfolgreich zurückgesetzt!'),
        'the flash must be consumed after one render',
      )

      let result = await pool.query(
        'SELECT password_reset_token, password_reset_expires FROM users WHERE email = $1',
        [email],
      )
      assert.equal(result.rows[0].password_reset_token, null, 'token should be cleared')
      assert.equal(result.rows[0].password_reset_expires, null, 'expires should be cleared')
    })

    it('deletes API tokens, bumps token_version, and audits within one transaction', async () => {
      let email = `${TEST_PREFIX}tokens@example.com`
      let token = 'api-token-wipe-' + Date.now()
      let expires = Date.now() + 3600000

      let insert = await pool.query(
        `INSERT INTO users (email, password_hash, name, role, email_verified, token_version, created_at, password_reset_token, password_reset_expires)
         VALUES ($1, $2, $3, $4, 1, 1, $5, $6, $7)
         RETURNING id`,
        [email, 'old-hash', 'Token Wipe User', 'customer', Date.now(), hashToken(token), expires],
      )
      let userId = insert.rows[0].id

      await pool.query(
        `INSERT INTO api_tokens (user_id, token_hash, created_at, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [userId, 'reset-wipe-token-hash-' + Date.now(), Date.now(), Date.now() + 86400000],
      )

      let { cookie, csrfToken } = await createCsrfSession(
        `${BASE}${routes.auth.forgottenReset.index.href({ token })}`,
      )

      let response = await router.fetch(
        `${BASE}${routes.auth.forgottenReset.action.href({ token })}`,
        {
          method: 'POST',
          headers: { Cookie: cookie },
          body: new URLSearchParams({
            password: 'wipeTokens12345!',
            confirmPassword: 'wipeTokens12345!',
            _csrf: csrfToken,
          }),
          redirect: 'manual',
        },
      )
      assert.equal(response.status, 303, 'reset should succeed')

      // The H1 invariant: a completed reset leaves no surviving API tokens and
      // bumps token_version.
      let counts = await pool.query(
        'SELECT count(*)::int AS tokens FROM api_tokens WHERE user_id = $1',
        [userId],
      )
      assert.equal(counts.rows[0].tokens, 0, 'API tokens must be deleted by the reset')

      let user = await pool.query(
        'SELECT token_version, password_reset_token FROM users WHERE id = $1',
        [userId],
      )
      assert.equal(user.rows[0].token_version, 2, 'token_version must be bumped')
      assert.equal(user.rows[0].password_reset_token, null)

      let audit = await pool.query(
        "SELECT id FROM audit_logs WHERE action_type = 'password_reset_self' AND target_type = 'user' AND admin_user_id = $1",
        [userId],
      )
      assert.equal(audit.rows.length, 1, 'audit row must be written for the reset')

      await pool.query(`DELETE FROM audit_logs WHERE admin_user_id = $1`, [userId])
      await pool.query(`DELETE FROM users WHERE id = $1`, [userId])
    })

    it('with short password shows validation error', async () => {
      let email = `${TEST_PREFIX}shortpw@example.com`
      let token = 'short-pw-token-' + Date.now()
      let expires = Date.now() + 3600000

      await pool.query(
        `INSERT INTO users (email, password_hash, name, role, email_verified, created_at, password_reset_token, password_reset_expires)
         VALUES ($1, $2, $3, $4, 1, $5, $6, $7)
         ON CONFLICT (email) DO UPDATE SET password_reset_token = $6, password_reset_expires = $7`,
        [
          email,
          'old-hash',
          'Short PW Test User',
          'customer',
          Date.now(),
          hashToken(token),
          expires,
        ],
      )

      let { cookie, csrfToken } = await createCsrfSession(
        `${BASE}${routes.auth.forgottenReset.index.href({ token })}`,
      )

      let response = await router.fetch(
        `${BASE}${routes.auth.forgottenReset.action.href({ token })}`,
        {
          method: 'POST',
          headers: { Cookie: cookie },
          body: new URLSearchParams({
            password: 'short',
            confirmPassword: 'short',
            _csrf: csrfToken,
          }),
          redirect: 'manual',
        },
      )

      assert.equal(response.status, 400)
      let html = await response.text()
      assert.ok(html.includes('mindestens 10'), 'should show password length error')
    })

    it('with mismatched passwords shows error', async () => {
      let email = `${TEST_PREFIX}mismatch@example.com`
      let token = 'mismatch-token-' + Date.now()
      let expires = Date.now() + 3600000

      await pool.query(
        `INSERT INTO users (email, password_hash, name, role, email_verified, created_at, password_reset_token, password_reset_expires)
         VALUES ($1, $2, $3, $4, 1, $5, $6, $7)
         ON CONFLICT (email) DO UPDATE SET password_reset_token = $6, password_reset_expires = $7`,
        [
          email,
          'old-hash',
          'Mismatch Test User',
          'customer',
          Date.now(),
          hashToken(token),
          expires,
        ],
      )

      let { cookie, csrfToken } = await createCsrfSession(
        `${BASE}${routes.auth.forgottenReset.index.href({ token })}`,
      )

      let response = await router.fetch(
        `${BASE}${routes.auth.forgottenReset.action.href({ token })}`,
        {
          method: 'POST',
          headers: { Cookie: cookie },
          body: new URLSearchParams({
            password: 'correctPassword123!',
            confirmPassword: 'differentPassword456!',
            _csrf: csrfToken,
          }),
          redirect: 'manual',
        },
      )

      assert.equal(response.status, 400)
      let html = await response.text()
      assert.ok(html.includes('stimmen nicht überein'), 'should show mismatch error')
    })

    it('with already-used token shows error', async () => {
      let { cookie, csrfToken } = await createCsrfSession(
        `${BASE}${routes.auth.forgotten.index.href()}`,
      )
      let token = 'used-token-' + Date.now()

      let response = await router.fetch(
        `${BASE}${routes.auth.forgottenReset.action.href({ token })}`,
        {
          method: 'POST',
          headers: { Cookie: cookie },
          body: new URLSearchParams({
            password: 'password12345!',
            confirmPassword: 'password12345!',
            _csrf: csrfToken,
          }),
          redirect: 'manual',
        },
      )

      assert.equal(response.status, 400)
      let html = await response.text()
      assert.ok(html.includes('Ungültiger Link zum Zurücksetzen'), 'should show invalid link error')
    })
  })
})
