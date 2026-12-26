import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'
import { SetCookie } from 'remix/headers'
import type { Database } from 'remix/data-table'

import { router } from '../../test-router.ts'
import { createAuthCookieWithCsrfForUser, extractCookie } from '../../../test/utils.ts'
import { routes } from '../../routes.ts'
import { db, initializeAppDatabase } from '../../db.ts'
import { pool } from '../../../test/pool.ts'
import { hashPassword } from '../../utils/password-hash.ts'
import { hashToken } from '../../utils/api-token.ts'
import { readSessionId, sessionStorage } from '../../middleware/session.ts'

const BASE = 'https://remix.run'

const TEST_PREFIX = `sett-${Date.now()}-`
const INITIAL_PASSWORD = 'password123'
const NEW_PASSWORD = 'NewSecure1!pass'

/**
 * Test users are created with a stable known password. The first action test
 * changes the password to NEW_PASSWORD. Subsequent tests that need a valid
 * current password use the `currentPassword` variable, which is updated after
 * the change. The ordering is enforced by the test file position.
 */
let currentPassword = INITIAL_PASSWORD

describe('Settings controller', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  describe('GET /settings (index)', () => {
    it('returns the settings page for authenticated user', async () => {
      let session = await createAuthCookieWithCsrfForUser('user@newapp.com')
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(`${BASE}${routes.settings.index.href()}`, {
        headers: { Cookie: session.cookie },
      })

      assert.equal(response.status, 200)
      let html = await response.text()
      assert.ok(html.includes('Einstellungen'), 'page should contain Einstellungen heading')
      let h1Count = (html.match(/<h1[\s>]/g) ?? []).length
      assert.equal(h1Count, 1, 'should render exactly one visible page h1')
      assert.ok(html.includes('aria-label="Bereiche der Einstellungen"'), 'tab nav present')
      assert.ok(html.includes('data-rmx-target="settings-panel"'), 'tabs target the settings frame')
      assert.ok(html.includes('href="/settings?tab=profile"'), 'profile is the default tab')
      assert.ok(html.includes('id="settings-profile"'), 'profile panel is rendered by default')
      assert.ok(!html.includes('id="settings-password"'), 'inactive panels are not rendered')
    })

    it('renders the profile summary with role and membership date', async () => {
      let session = await createAuthCookieWithCsrfForUser('user@newapp.com')
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(`${BASE}${routes.settings.index.href()}`, {
        headers: { Cookie: session.cookie },
      })

      assert.equal(response.status, 200)
      let html = await response.text()
      assert.ok(html.includes('data-settings-role="customer"'), 'should show the account role')
      assert.ok(html.includes('Mitglied seit'), 'should label the membership date')
      assert.ok(html.includes('data-settings-member-since'), 'should render the membership date')
    })

    it('renders one tab link per settings section and only the active panel', async () => {
      let session = await createAuthCookieWithCsrfForUser('user@newapp.com')
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(BASE + routes.settings.index.href(), {
        headers: { Cookie: session.cookie },
      })

      assert.equal(response.status, 200)
      let html = await response.text()
      for (let section of ['profile', 'display', 'password', 'account']) {
        assert.ok(
          html.includes('href="/settings?tab=' + section + '"'),
          'should link to the ' + section + ' section',
        )
        assert.ok(
          html.includes('id="settings-' + section + '-tab"'),
          'should render the ' + section + ' tab',
        )
      }
      assert.ok(
        html.includes('href="/settings?tab=profile" aria-current="page"'),
        'the profile section is current',
      )
      assert.ok(
        !html.includes('href="/settings?tab=password" aria-current="page"'),
        'inactive sections are not current',
      )
      assert.ok(html.includes('id="settings-profile"'), 'the active panel is rendered')
      assert.equal(
        (html.match(/id="settings-(profile|display|password|account)"/g) ?? []).length,
        1,
        'only one panel is rendered',
      )
    })

    it('renders the panel for the tab named in the URL query', async () => {
      let session = await createAuthCookieWithCsrfForUser('user@newapp.com')
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(BASE + routes.settings.index.href() + '?tab=password', {
        headers: { Cookie: session.cookie },
      })

      assert.equal(response.status, 200)
      let html = await response.text()
      assert.ok(html.includes('id="settings-password"'), 'password panel is rendered')
      assert.ok(!html.includes('id="settings-profile"'), 'profile panel is not rendered')
      assert.ok(html.includes('name="currentPassword"'), 'should have current password input')
      assert.ok(html.includes('name="newPassword"'), 'should have new password input')
      assert.ok(html.includes('name="confirmPassword"'), 'should have confirm password input')
      assert.ok(html.includes('name="_csrf"'), 'form should include CSRF token input')
      assert.ok(html.includes('href="/settings?tab=password"'), 'password tab link present')
      assert.ok(
        html.includes('href="/settings?tab=password" aria-current="page"'),
        'the password section is current',
      )
    })

    it('returns only the section fragment for a settings frame request', async () => {
      let session = await createAuthCookieWithCsrfForUser('user@newapp.com')
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(BASE + routes.settings.index.href() + '?tab=display', {
        headers: { Cookie: session.cookie, 'X-Remix-Target': 'settings-panel' },
      })

      assert.equal(response.status, 200)
      let html = await response.text()
      assert.ok(!html.includes('<html'), 'frame fragment must not contain the document shell')
      assert.ok(html.includes('id="settings-display"'), 'renders the requested panel')
      assert.ok(!html.includes('id="settings-profile"'), 'renders no other panel')
    })

    it('shows the administrator badge for admin accounts', async () => {
      let session = await createAuthCookieWithCsrfForUser('admin@newapp.com')
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(`${BASE}${routes.settings.index.href()}`, {
        headers: { Cookie: session.cookie },
      })

      assert.equal(response.status, 200)
      let html = await response.text()
      assert.ok(html.includes('data-settings-role="admin"'), 'should label the admin role')
      assert.ok(html.includes('Administrator'), 'should render the admin role label')
    })

    it('redirects unauthenticated user to login page', async () => {
      let response = await router.fetch(`${BASE}${routes.settings.index.href()}`, {
        redirect: 'manual',
      })

      assert.equal(response.status, 302)
      let location = response.headers.get('Location')
      assert.ok(location?.startsWith(routes.auth.login.index.href()), 'should redirect to login')
    })
  })

  describe('POST /settings (action)', () => {
    let testUserEmail: string

    before(async () => {
      testUserEmail = `${TEST_PREFIX}settings-test@example.com`
      await pool.query(
        `INSERT INTO users (email, password_hash, name, role, email_verified, created_at)
         VALUES ($1, $2, $3, $4, 1, $5)`,
        [
          testUserEmail,
          await hashPassword(INITIAL_PASSWORD),
          'Settings Test User',
          'customer',
          Date.now(),
        ],
      )
    })

    it('successfully changes password with valid current password', async () => {
      let session = await createAuthCookieWithCsrfForUser(testUserEmail)
      if (!session) throw new Error('Could not create auth session')

      currentPassword = INITIAL_PASSWORD
      let response = await router.fetch(`${BASE}${routes.settings.action.href()}`, {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: new URLSearchParams({
          currentPassword,
          newPassword: NEW_PASSWORD,
          confirmPassword: NEW_PASSWORD,
          _csrf: session.csrfToken,
        }),
        redirect: 'manual',
      })

      assert.equal(response.status, 303, 'password change must PRG')
      let location = response.headers.get('Location')!
      assert.equal(location, routes.settings.index.href() + '?tab=password')

      // The success message is a one-shot flash, rendered by the GET destination.
      let setCookie = SetCookie.from(response.headers.get('Set-Cookie'))
      let followCookie = setCookie.name
        ? `${setCookie.name}=${setCookie.value ?? ''}`
        : session.cookie
      let follow = await router.fetch(BASE + location, { headers: { Cookie: followCookie } })
      assert.equal(follow.status, 200)
      let html = await follow.text()
      assert.ok(html.includes('Passwort erfolgreich aktualisiert'), 'should show success message')

      currentPassword = NEW_PASSWORD
    })

    it('rejects wrong current password', async () => {
      let session = await createAuthCookieWithCsrfForUser(testUserEmail)
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(`${BASE}${routes.settings.action.href()}`, {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: new URLSearchParams({
          currentPassword: 'wrong-password',
          newPassword: 'Another1!valid',
          confirmPassword: 'Another1!valid',
          _csrf: session.csrfToken,
        }),
        redirect: 'manual',
      })

      assert.equal(response.status, 400)
      let html = await response.text()
      assert.ok(html.includes('Aktuelles Passwort ist falsch'), 'should show error')
      assert.ok(html.includes('id="settings-password"'), 'password panel is rendered')
      assert.ok(!html.includes('id="settings-profile"'), 'other panels are not rendered')
      assert.ok(html.includes('href="/settings?tab=password"'), 'password tab link present')
    })

    it('rejects password that is too short', async () => {
      let session = await createAuthCookieWithCsrfForUser(testUserEmail)
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(`${BASE}${routes.settings.action.href()}`, {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: new URLSearchParams({
          currentPassword,
          newPassword: 'Ab1!def',
          confirmPassword: 'Ab1!def',
          _csrf: session.csrfToken,
        }),
        redirect: 'manual',
      })

      assert.equal(response.status, 400)
      let html = await response.text()
      assert.ok(html.includes('10 Zeichen'), 'should show length error')
    })

    it('rejects password missing a digit', async () => {
      let session = await createAuthCookieWithCsrfForUser(testUserEmail)
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(`${BASE}${routes.settings.action.href()}`, {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: new URLSearchParams({
          currentPassword,
          newPassword: 'abcdefghij!',
          confirmPassword: 'abcdefghij!',
          _csrf: session.csrfToken,
        }),
        redirect: 'manual',
      })

      assert.equal(response.status, 400)
      let html = await response.text()
      assert.ok(html.includes('Zahl'), 'should show digit error')
    })

    it('rejects password missing a special character', async () => {
      let session = await createAuthCookieWithCsrfForUser(testUserEmail)
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(`${BASE}${routes.settings.action.href()}`, {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: new URLSearchParams({
          currentPassword,
          newPassword: 'abcdefghij1',
          confirmPassword: 'abcdefghij1',
          _csrf: session.csrfToken,
        }),
        redirect: 'manual',
      })

      assert.equal(response.status, 400)
      let html = await response.text()
      assert.ok(html.includes('Sonderzeichen'), 'should show special char error')
    })

    it('rejects mismatched passwords', async () => {
      let session = await createAuthCookieWithCsrfForUser(testUserEmail)
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(`${BASE}${routes.settings.action.href()}`, {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: new URLSearchParams({
          currentPassword,
          newPassword: NEW_PASSWORD,
          confirmPassword: 'Different1!pass',
          _csrf: session.csrfToken,
        }),
        redirect: 'manual',
      })

      assert.equal(response.status, 400)
      let html = await response.text()
      assert.ok(html.includes('Passwörter stimmen nicht überein'), 'should show mismatch error')
    })

    it('redirects back to the display tab after saving the page size', async () => {
      let session = await createAuthCookieWithCsrfForUser(testUserEmail)
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(`${BASE}${routes.settings.action.href()}`, {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: new URLSearchParams({
          _action: 'set-page-size',
          pageSize: '25',
          _csrf: session.csrfToken,
        }),
        redirect: 'manual',
      })

      assert.equal(response.status, 303)
      let location = response.headers.get('Location')
      assert.ok(
        location === routes.settings.index.href() + '?tab=display',
        'should keep the display tab active after saving',
      )
    })

    it('reports an invalid page size instead of silently ignoring it', async () => {
      let session = await createAuthCookieWithCsrfForUser(testUserEmail)
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(`${BASE}${routes.settings.action.href()}`, {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: new URLSearchParams({
          _action: 'set-page-size',
          pageSize: '999',
          _csrf: session.csrfToken,
        }),
        redirect: 'manual',
      })

      assert.equal(response.status, 303)
      let rawSid = await readSessionId(session.cookie)
      let stored = await sessionStorage.read(rawSid)
      let err = stored?.get('error') as string | undefined
      assert.ok(err?.includes('Ganze Zahl zwischen'), 'the schema message must be flashed')
    })

    it('saves a custom page size from the free-form input', async () => {
      let session = await createAuthCookieWithCsrfForUser(testUserEmail)
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(`${BASE}${routes.settings.action.href()}`, {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: new URLSearchParams({
          _action: 'set-page-size',
          pageSize: '25',
          pageSizeCustom: '37',
          _csrf: session.csrfToken,
        }),
        redirect: 'manual',
      })

      assert.equal(response.status, 303)

      let page = await router.fetch(`${BASE}${routes.settings.index.href()}?tab=display`, {
        headers: { Cookie: session.cookie },
      })
      let html = await page.text()
      assert.ok(
        html.includes('<option value="37" selected>'),
        'the custom size must win over the preset select',
      )
    })

    it('renders the page size as a select with a free-form override', async () => {
      let session = await createAuthCookieWithCsrfForUser(testUserEmail)
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(`${BASE}${routes.settings.index.href()}?tab=display`, {
        headers: { Cookie: session.cookie },
      })

      assert.equal(response.status, 200)
      let html = await response.text()
      assert.ok(
        html.includes('data-page-size-select="true"'),
        'page size should render as a select',
      )
      assert.ok(html.includes('name="pageSize"'), 'the select should post pageSize')
      assert.ok(html.includes('<option value="5"'), 'the select should offer the mobile default')
      assert.ok(
        html.includes('<option value="15" selected>'),
        'the select should show the current page size as selected',
      )
      assert.ok(
        html.includes('<option value="100">'),
        'the select should offer the maximum page size',
      )
      assert.ok(
        html.includes('data-page-size-custom="true"'),
        'a free-form custom size input should sit beside the select',
      )
      assert.ok(
        html.includes('name="pageSizeCustom"'),
        'the custom input should post pageSizeCustom',
      )
      assert.ok(!html.includes('type="range"'), 'the range slider must be gone')
    })
  })

  // H2: a self-service password change must revoke every API bearer token,
  // exactly like the password-reset and admin user-update flows. apiTokenAuth()
  // only checks token_hash/revoked_at/expires_at, so leaving the rows behind
  // would keep a leaked token valid after the victim changes their password.
  describe('password change revokes API tokens (H2)', () => {
    let tokenEmail: string
    let userId: number
    let rawToken: string
    let tokenHash: string
    let initialTv: number

    before(async () => {
      tokenEmail = `${TEST_PREFIX}api-token-revoke@example.com`
      let inserted = await pool.query(
        `INSERT INTO users (email, password_hash, name, role, email_verified, created_at)
         VALUES ($1, $2, $3, $4, 1, $5) RETURNING id, token_version`,
        [
          tokenEmail,
          await hashPassword(INITIAL_PASSWORD),
          'Token Revoke User',
          'customer',
          Date.now(),
        ],
      )
      userId = inserted.rows[0].id as number
      initialTv = inserted.rows[0].token_version as number
      await pool.query(
        'UPDATE users SET password_reset_token = $1, password_reset_expires = $2 WHERE id = $3',
        [`sett-reset-${Date.now()}`, Date.now() + 3_600_000, userId],
      )

      let login = await router.fetch(`${BASE}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: tokenEmail, password: INITIAL_PASSWORD }),
      })
      assert.equal(login.status, 200, 'the token must be issued before the password change')
      let body = await login.json()
      rawToken = body.token
      tokenHash = hashToken(rawToken)
    })

    async function listsWithToken(): Promise<number> {
      let response = await router.fetch(`${BASE}${routes.apiLists.index.href()}`, {
        headers: { Authorization: `Bearer ${rawToken}` },
      })
      return response.status
    }

    it('wipes the token rows so the old bearer token stops authenticating', async () => {
      let beforeChange = await pool.query('SELECT token_hash FROM api_tokens WHERE user_id = $1', [
        userId,
      ])
      assert.equal(beforeChange.rows.length, 1, 'the issued token must exist before the change')
      assert.equal(await listsWithToken(), 200, 'the token must authenticate before the change')

      let session = await createAuthCookieWithCsrfForUser(tokenEmail)
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(`${BASE}${routes.settings.action.href()}`, {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: new URLSearchParams({
          currentPassword: INITIAL_PASSWORD,
          newPassword: NEW_PASSWORD,
          confirmPassword: NEW_PASSWORD,
          _csrf: session.csrfToken,
        }),
        redirect: 'manual',
      })
      assert.equal(response.status, 303, 'password change must PRG')

      let afterChange = await pool.query('SELECT token_hash FROM api_tokens WHERE user_id = $1', [
        userId,
      ])
      assert.equal(afterChange.rows.length, 0, 'all bearer tokens must be wiped (H2)')

      let exactToken = await pool.query('SELECT token_hash FROM api_tokens WHERE token_hash = $1', [
        tokenHash,
      ])
      assert.equal(exactToken.rows.length, 0, 'the exact issued token must be gone')
      assert.equal(await listsWithToken(), 401, 'the wiped token must no longer authenticate')

      let userRow = await pool.query(
        `SELECT token_version, password_reset_token, password_reset_expires
         FROM users WHERE id = $1`,
        [userId],
      )
      assert.equal(
        userRow.rows[0].token_version as number,
        initialTv + 1,
        'token_version must invalidate session cookies too',
      )
      assert.equal(
        userRow.rows[0].password_reset_token,
        null,
        'a password change must invalidate an outstanding reset link',
      )
      assert.equal(
        userRow.rows[0].password_reset_expires,
        null,
        'the reset expiry must be cleared with the token',
      )

      // M6: the password change and the token wipe must be audited.
      let events = await pool.query(
        'SELECT event_type FROM security_events WHERE user_id = $1 ORDER BY id',
        [userId],
      )
      let types = events.rows.map((r) => r.event_type as string)
      assert.ok(types.includes('password_changed'), 'the password change must be audited (M6)')
      assert.ok(types.includes('api_tokens_revoked'), 'the token wipe must be audited (M6)')
      await pool.query('DELETE FROM security_events WHERE user_id = $1', [userId])
    })
  })

  describe('POST /settings with a frame target (PRG)', () => {
    it('follows the page-size redirect in-frame and renders the flash', async () => {
      let session = await createAuthCookieWithCsrfForUser('user@newapp.com')
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(BASE + routes.settings.index.href(), {
        method: 'POST',
        headers: {
          Cookie: session.cookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Remix-Frame': 'true',
          'X-Remix-Target': 'settings-panel',
        },
        body: new URLSearchParams({
          _action: 'set-page-size',
          pageSize: '20',
          _csrf: session.csrfToken,
        }),
      })

      assert.equal(response.status, 200, 'the frame follow must return a fragment, not a 302')
      assert.equal(
        response.headers.get('X-Remix-Redirect-To'),
        BASE + routes.settings.index.href() + '?tab=display',
        'the client must learn where the frame landed',
      )
      assert.ok(
        response.headers.get('Set-Cookie')?.includes('session='),
        'the followed frame response must keep the redirect session cookie',
      )
      let html = await response.text()
      assert.ok(!html.includes('<html'), 'the fragment must not include the document shell')
      assert.ok(html.includes('data-rmx-target="settings-panel"'), 'the tabs fragment renders')
      assert.ok(html.includes('Einträge pro Seite gespeichert.'), 'the PRG flash renders in-frame')
      assert.ok(html.includes('settings-display-tab'), 'the redirect destination tab is active')
    })
  })

  describe('DELETE ACCOUNT', () => {
    it('renders delete account section on the account tab', async () => {
      let session = await createAuthCookieWithCsrfForUser('user@newapp.com')
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(BASE + routes.settings.index.href() + '?tab=account', {
        headers: { Cookie: session.cookie },
      })

      assert.equal(response.status, 200)
      let html = await response.text()
      assert.ok(html.includes('Konto löschen'), 'page should contain delete account section')
      assert.ok(html.includes('löscht Ihr Konto'), 'should show warning about permanent deletion')
      assert.ok(
        html.includes('Ich möchte mein Konto dauerhaft löschen'),
        'should show confirmation checkbox',
      )
      assert.ok(html.includes('name="_action"'), 'should have action routing hidden field')
      assert.ok(html.includes('data-confirm='), 'delete form keeps the confirm dialog hook')
    })

    it('rejects delete account for admin users', async () => {
      let session = await createAuthCookieWithCsrfForUser('admin@newapp.com')
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(`${BASE}${routes.settings.action.href()}`, {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: new URLSearchParams({
          _action: 'delete-account',
          currentPassword: INITIAL_PASSWORD,
          confirmDelete: 'on',
          _csrf: session.csrfToken,
        }),
        redirect: 'manual',
      })

      assert.equal(response.status, 403)
      let html = await response.text()
      assert.ok(html.includes('Administratoren'), 'should show admin restriction error')
    })

    it('rejects delete account without the server-side confirmation checkbox', async () => {
      let deleteUserEmail = `${TEST_PREFIX}delete-no-confirm@example.com`
      await pool.query(
        `INSERT INTO users (email, password_hash, name, role, email_verified, created_at)
         VALUES ($1, $2, $3, $4, 1, $5)`,
        [
          deleteUserEmail,
          await hashPassword(INITIAL_PASSWORD),
          'Delete No Confirm',
          'customer',
          Date.now(),
        ],
      )

      let session = await createAuthCookieWithCsrfForUser(deleteUserEmail)
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(`${BASE}${routes.settings.action.href()}`, {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: new URLSearchParams({
          _action: 'delete-account',
          currentPassword: INITIAL_PASSWORD,
          _csrf: session.csrfToken,
        }),
        redirect: 'manual',
      })

      // Guide 11: browser constraint validation is feedback only; the action
      // must re-validate the confirmation before deleting the account.
      assert.equal(response.status, 400)
      let html = await response.text()
      assert.ok(
        html.includes('Bitte bestätigen Sie die Löschung des Kontos.'),
        'the missing confirmation should be reported',
      )
      assert.ok(
        html.includes('aria-describedby="delete-account-error"') &&
          html.includes('id="delete-account-error"'),
        'the password input must be linked to the delete error (guide 11)',
      )
      let missingConfirmInput = html.match(/<input\b[^>]*name="confirmDelete"[^>]*>/)?.[0] ?? ''
      assert.ok(
        !/\schecked(?:[=\s>])/.test(missingConfirmInput),
        'an unsubmitted confirmation checkbox must stay unchecked on re-render',
      )
      let userResult = await pool.query('SELECT id FROM users WHERE email = $1', [deleteUserEmail])
      assert.equal(userResult.rows.length, 1, 'the account must not be deleted')
    })

    it('rejects delete account with incorrect password', async () => {
      let deleteUserEmail = `${TEST_PREFIX}delete-wrong-pw@example.com`
      await pool.query(
        `INSERT INTO users (email, password_hash, name, role, email_verified, created_at)
         VALUES ($1, $2, $3, $4, 1, $5)`,
        [
          deleteUserEmail,
          await hashPassword(INITIAL_PASSWORD),
          'Delete Wrong PW',
          'customer',
          Date.now(),
        ],
      )

      let session = await createAuthCookieWithCsrfForUser(deleteUserEmail)
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(`${BASE}${routes.settings.action.href()}`, {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: new URLSearchParams({
          _action: 'delete-account',
          currentPassword: 'wrong-password',
          confirmDelete: 'on',
          _csrf: session.csrfToken,
        }),
        redirect: 'manual',
      })

      assert.equal(response.status, 400)
      let html = await response.text()
      assert.ok(html.includes('Aktuelles Passwort ist falsch'), 'should show password error')
      assert.ok(html.includes('id="settings-account"'), 'account panel is rendered')
      assert.ok(!html.includes('id="settings-profile"'), 'other panels are not rendered')
      let confirmInput = html.match(/<input\b[^>]*name="confirmDelete"[^>]*>/)?.[0] ?? ''
      assert.ok(
        /\schecked(?:[=\s>])/.test(confirmInput),
        'a checked confirmation checkbox must be restored on re-render',
      )
    })

    it('keeps the account and renders a visible error when the delete write no-ops', async (t) => {
      let deleteUserEmail = `${TEST_PREFIX}delete-write-failure@example.com`
      await pool.query(
        `INSERT INTO users (email, password_hash, name, role, email_verified, created_at)
         VALUES ($1, $2, $3, $4, 1, $5)`,
        [
          deleteUserEmail,
          await hashPassword(INITIAL_PASSWORD),
          'Delete Write Failure',
          'customer',
          Date.now(),
        ],
      )

      let session = await createAuthCookieWithCsrfForUser(deleteUserEmail)
      if (!session) throw new Error('Could not create auth session')

      function noOpDeleteDb(tx: Database): Database {
        return new Proxy(tx, {
          get(target, prop, receiver) {
            if (prop === 'exec') {
              return async (statement: unknown, values?: unknown[]) => {
                let text =
                  typeof statement === 'string'
                    ? statement
                    : statement && typeof statement === 'object' && 'text' in statement
                      ? String((statement as { text: unknown }).text)
                      : ''
                if (text.includes('DELETE FROM users WHERE id = $1')) {
                  return { rows: [], affectedRows: 0 }
                }
                return (target.exec as (s: unknown, v?: unknown[]) => Promise<unknown>)(
                  statement,
                  values,
                )
              }
            }
            let value = Reflect.get(target, prop, receiver)
            return typeof value === 'function' ? value.bind(target) : value
          },
        }) as Database
      }

      let realTransaction = db.transaction.bind(db)
      t.mock.method(db, 'transaction', (async (callback: (tx: Database) => Promise<unknown>) =>
        realTransaction(async (tx) => callback(noOpDeleteDb(tx)))) as typeof db.transaction)

      let response = await router.fetch(`${BASE}${routes.settings.action.href()}`, {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: new URLSearchParams({
          _action: 'delete-account',
          currentPassword: INITIAL_PASSWORD,
          confirmDelete: 'on',
          _csrf: session.csrfToken,
        }),
        redirect: 'manual',
      })

      assert.equal(response.status, 500, 'a delete that removes no row must not look successful')
      let html = await response.text()
      assert.ok(
        html.includes('Konto konnte nicht gelöscht werden. Bitte versuchen Sie es später erneut.'),
        'the failure must stay visible in the account panel',
      )
      assert.ok(
        html.includes('id="delete-account-error"'),
        'the error remains linked to the control',
      )

      let userResult = await pool.query('SELECT id FROM users WHERE email = $1', [deleteUserEmail])
      assert.equal(userResult.rows.length, 1, 'the account must remain when the delete failed')
    })

    it('successfully deletes account and redirects to login', async () => {
      let deleteUserEmail = `${TEST_PREFIX}delete-success@example.com`
      await pool.query(
        `INSERT INTO users (email, password_hash, name, role, email_verified, created_at)
         VALUES ($1, $2, $3, $4, 1, $5)`,
        [
          deleteUserEmail,
          await hashPassword(INITIAL_PASSWORD),
          'Delete Success',
          'customer',
          Date.now(),
        ],
      )

      let session = await createAuthCookieWithCsrfForUser(deleteUserEmail)
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(`${BASE}${routes.settings.action.href()}`, {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: new URLSearchParams({
          _action: 'delete-account',
          currentPassword: INITIAL_PASSWORD,
          confirmDelete: 'on',
          _csrf: session.csrfToken,
        }),
        redirect: 'manual',
      })

      assert.equal(response.status, 303)
      let location = response.headers.get('Location')
      assert.ok(location?.includes(routes.auth.login.index.href()), 'should redirect to login')

      let userResult = await pool.query('SELECT id FROM users WHERE email = $1', [deleteUserEmail])
      assert.equal(userResult.rows.length, 0, 'user should be deleted from database')

      let rotatedId = await readSessionId(extractCookie(response))
      assert.ok(rotatedId, 'deletion must rotate the session cookie')
      let stored = await sessionStorage.read(rotatedId)
      assert.equal(stored.get('auth'), undefined, 'the rotated session must not retain auth')
    })

    it('rate limits excessive delete account attempts', async () => {
      let rateLimitEmail = `${TEST_PREFIX}delete-ratelimit@example.com`
      await pool.query(
        `INSERT INTO users (email, password_hash, name, role, email_verified, created_at)
         VALUES ($1, $2, $3, $4, 1, $5)`,
        [
          rateLimitEmail,
          await hashPassword(INITIAL_PASSWORD),
          'Delete Rate Limit',
          'customer',
          Date.now(),
        ],
      )

      let session = await createAuthCookieWithCsrfForUser(rateLimitEmail)
      if (!session) throw new Error('Could not create auth session')

      for (let i = 0; i < 4; i++) {
        let r = await router.fetch(`${BASE}${routes.settings.action.href()}`, {
          method: 'POST',
          headers: { Cookie: session.cookie },
          body: new URLSearchParams({
            _action: 'delete-account',
            currentPassword: 'wrong-password',
            confirmDelete: 'on',
            _csrf: session.csrfToken,
          }),
          redirect: 'manual',
        })
        if (i < 3) {
          assert.equal(r.status, 400, `attempt ${i + 1} should be 400`)
        } else {
          assert.equal(r.status, 429, `attempt ${i + 1} should be rate-limited`)
        }
      }
    })

    it(
      'cleans up related records on deletion (messages sender_id set to NULL)',
      { todo: true },
      () => {},
    )
  })
})
