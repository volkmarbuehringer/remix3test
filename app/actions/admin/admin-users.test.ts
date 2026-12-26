import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'
import type { Database } from 'remix/data-table'

import { router } from '../../test-router.ts'
import { db, initializeAppDatabase } from '../../db.ts'
import { pool } from '../../../test/pool.ts'
import { createAuthCookieWithCsrfForUser, createTestUser } from '../../../test/utils.ts'
import { readSessionId, sessionStorage } from '../../middleware/session.ts'

const BASE = 'https://remix.run'
const USERS_URL = `${BASE}/admin/users`

describe('Admin Users Controller', () => {
  let adminCookie: string
  let adminCsrfToken: string
  let userCookie: string
  let userCsrfToken: string

  before(async () => {
    await initializeAppDatabase()

    // Admin session
    let adminAuth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    if (!adminAuth?.cookie) {
      throw new Error('Failed to create admin session')
    }
    adminCookie = adminAuth.cookie
    adminCsrfToken = adminAuth.csrfToken

    // Non-admin user session
    let userAuth = await createAuthCookieWithCsrfForUser('user@newapp.com')
    if (!userAuth?.cookie) {
      throw new Error('Failed to create user session')
    }
    userCookie = userAuth.cookie
    userCsrfToken = userAuth.csrfToken
  })

  describe('index (GET /admin/users)', () => {
    it('returns 200 for admin users', async () => {
      let response = await router.fetch(USERS_URL, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes('Users') || text.includes('Benutzer'))
    })

    it('returns 403 for non-admin users', async () => {
      let response = await router.fetch(USERS_URL, {
        headers: { Cookie: userCookie },
      })
      assert.equal(response.status, 403)
    })

    it('returns 302 for unauthenticated requests (redirects to login)', async () => {
      let response = await router.fetch(USERS_URL)
      assert.equal(response.status, 302)
    })

    it('supports sorting by name', async () => {
      let response = await router.fetch(`${USERS_URL}?sort=name&order=asc`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
    })

    it('supports sorting by email', async () => {
      let response = await router.fetch(`${USERS_URL}?sort=email&order=desc`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
    })

    it('supports filtering by name', async () => {
      let response = await router.fetch(`${USERS_URL}?filter=Admin`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
    })

    it('supports filtering by email', async () => {
      let response = await router.fetch(`${USERS_URL}?filter=newapp`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
    })

    it('treats LIKE wildcards in the filter as literal characters', async () => {
      let suffix = Date.now()
      let literalEmail = `filter-test_${suffix}@example.com`
      let wildcardEmail = `filter-testX${suffix}@example.com`
      let literalId = await createTestUser(literalEmail)
      let wildcardId = await createTestUser(wildcardEmail)
      assert.ok(literalId && wildcardId, 'wildcard probe users must be created')
      try {
        let response = await router.fetch(
          `${USERS_URL}?filter=${encodeURIComponent(literalEmail)}`,
          { headers: { Cookie: adminCookie } },
        )
        assert.equal(response.status, 200)
        let text = await response.text()
        assert.ok(text.includes(literalEmail), 'the literal email should match itself')
        assert.ok(
          !text.includes(wildcardEmail),
          'an underscore in the filter must not act as a single-character wildcard',
        )
      } finally {
        await pool.query('DELETE FROM users WHERE id = ANY($1)', [[literalId, wildcardId]])
      }
    })

    it('supports pagination', async () => {
      let response = await router.fetch(`${USERS_URL}?offset=0`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
    })

    it('does not expose password_hash in the response', async () => {
      let response = await router.fetch(USERS_URL, {
        headers: { Cookie: adminCookie },
      })
      let text = await response.text()
      assert.ok(!text.includes('password_hash'))
    })

    it('filters by enabled users (?filter=enabled)', async () => {
      let disabledEmail = `test-filter-disabled-${Date.now()}@example.com`
      let disabledId = await createTestUser(disabledEmail)
      assert.ok(disabledId, 'test user for disabled filter must be created')
      await pool.query(`UPDATE users SET disabled_at = $1 WHERE id = $2`, [Date.now(), disabledId])

      let response = await router.fetch(`${USERS_URL}?filter=enabled`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(!text.includes(disabledEmail), 'disabled user should not appear in enabled filter')
    })

    it('filters by disabled users (?filter=disabled)', async () => {
      let disabledEmail = `test-filter-disabled2-${Date.now()}@example.com`
      let disabledId = await createTestUser(disabledEmail)
      assert.ok(disabledId, 'test user for disabled filter must be created')
      await pool.query(`UPDATE users SET disabled_at = $1 WHERE id = $2`, [Date.now(), disabledId])

      let response = await router.fetch(`${USERS_URL}?filter=disabled`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes(disabledEmail), 'disabled user should appear in disabled filter')
    })

    it('filters by numeric ID (?filter=<id>)', async () => {
      let email = `test-filter-id-${Date.now()}@example.com`
      let id = await createTestUser(email)
      assert.ok(id, 'test user for ID filter must be created')

      let response = await router.fetch(`${USERS_URL}?filter=${id}`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes(email), 'user should appear when filtering by their ID')
    })

    it('returns empty result for nonexistent ID (?filter=9999999)', async () => {
      let response = await router.fetch(`${USERS_URL}?filter=9999999`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes('Keine Benutzer'), 'should show empty state for nonexistent ID')
    })

    it('renders visible per-row action buttons', async () => {
      let response = await router.fetch(USERS_URL, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes('Aktionen'), 'should render an actions column')
      assert.ok(
        text.includes('data-toggle-form') && !text.includes('data-toggle-disabled'),
        'should render per-row toggle forms (no JSON fetch button)',
      )
      assert.ok(
        text.includes('name="desired_disabled" value="true"'),
        'an enabled row should submit the disabled desired state, not a blind flip',
      )
      assert.ok(
        text.includes('data-confirm') && text.includes('löschen'),
        'should render confirmed delete forms',
      )
    })

    it('renders a persistent kebab with the row action group', async () => {
      let response = await router.fetch(USERS_URL, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(
        text.includes('data-toggle-form') && text.includes('data-delete-form'),
        'edit/toggle/delete forms must all be rendered in the row',
      )
      assert.ok(
        text.includes('data-row-actions-trigger'),
        'each row should expose a persistent action trigger',
      )
      assert.ok(text.includes('aria-expanded="false"'), 'the action trigger must start collapsed')
      assert.ok(text.includes('data-row-actions'), 'the action overlay cluster must render')
      assert.ok(
        text.includes(' löschen"'),
        'delete button should be visible with a row-specific accessible label',
      )
    })

    it('renders email verification status per row', async () => {
      let verifiedEmail = `test-verified-${Date.now()}@example.com`
      let verifiedId = await createTestUser(verifiedEmail)
      assert.ok(verifiedId, 'verified test user must be created')
      await pool.query(`UPDATE users SET email_verified = 1 WHERE id = $1`, [verifiedId])

      let unverifiedEmail = `test-unverified-${Date.now()}@example.com`
      let unverifiedId = await createTestUser(unverifiedEmail)
      assert.ok(unverifiedId, 'unverified test user must be created')
      // createTestUser seeds email_verified=1; force it back to 0 for this case.
      await pool.query(`UPDATE users SET email_verified = 0 WHERE id = $1`, [unverifiedId])

      let verifiedResponse = await router.fetch(`${USERS_URL}?filter=${verifiedId}`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(verifiedResponse.status, 200)
      let verifiedText = await verifiedResponse.text()
      assert.ok(
        verifiedText.includes('E-Mail-Adresse bestätigt'),
        'verified user should show the verified indicator',
      )

      let unverifiedResponse = await router.fetch(`${USERS_URL}?filter=${unverifiedId}`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(unverifiedResponse.status, 200)
      let unverifiedText = await unverifiedResponse.text()
      assert.ok(
        unverifiedText.includes('E-Mail-Adresse noch nicht bestätigt'),
        'unverified user should show the pending indicator',
      )
    })

    it('resets the page offset when switching status filter tabs', async () => {
      // Switching from page 2 to the Aktiv/Deaktiviert tabs must start at page 1,
      // otherwise the smaller result set can land on an empty page. Status is a
      // separate axis from the text search since the UX pass: tabs use `status`
      // while `filter` carries the search term.
      let response = await router.fetch(`${USERS_URL}?offset=15&sort=name&order=asc`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(
        text.includes('?sort=name&amp;order=asc&amp;status=enabled'),
        'Aktiv tab should reset the offset',
      )
      assert.ok(
        !text.includes('status=enabled&amp;offset'),
        'Aktiv tab must not carry the previous page offset',
      )
    })

    it('combines the text search with the status filter', async () => {
      let email = `test-status-search-${Date.now()}@example.com`
      let id = await createTestUser(email)
      assert.ok(id, 'test user for status+search must be created')
      try {
        await pool.query(`UPDATE users SET disabled_at = $1 WHERE id = $2`, [Date.now(), id])

        // Search by name and status together: previously the two axes shared
        // one param, so typing a name silently dropped "Deaktiviert".
        let response = await router.fetch(
          `${USERS_URL}?filter=${encodeURIComponent('test-status-search')}&status=disabled`,
          { headers: { Cookie: adminCookie } },
        )
        assert.equal(response.status, 200)
        let text = await response.text()
        assert.ok(text.includes(email), 'disabled user should match the combined filter')

        let enabledResponse = await router.fetch(
          `${USERS_URL}?filter=${encodeURIComponent('test-status-search')}&status=enabled`,
          { headers: { Cookie: adminCookie } },
        )
        let enabledText = await enabledResponse.text()
        assert.ok(
          !enabledText.includes(email),
          'enabled + same search must not show the disabled user',
        )
      } finally {
        await pool.query('DELETE FROM users WHERE id = $1', [id])
      }
    })

    it('preserves the status filter in the search form', async () => {
      let response = await router.fetch(`${USERS_URL}?status=disabled`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(
        text.includes('name="status" value="disabled"'),
        'search form should carry the active status filter',
      )
    })

    it('preserves the search term when switching status tabs', async () => {
      let response = await router.fetch(`${USERS_URL}?filter=Admin&sort=name&order=asc`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(
        text.includes('filter=Admin&amp;sort=name&amp;order=asc&amp;status=disabled'),
        'Deaktiviert tab should carry the text search',
      )
      assert.ok(
        text.includes('filter=Admin&amp;sort=name&amp;order=asc'),
        'Alle tab should keep the text search',
      )
    })

    it('disables destructive row actions for the signed-in admin', async () => {
      let adminRow = await pool.query('SELECT id FROM users WHERE email = $1', ['admin@newapp.com'])
      let adminId = Number(adminRow.rows[0]?.id)
      assert.ok(adminId, 'admin user must exist')

      let response = await router.fetch(USERS_URL, { headers: { Cookie: adminCookie } })
      assert.equal(response.status, 200)
      let text = await response.text()
      let selfRow = text.match(/<tr[^>]*data-self="true"[^>]*>[\s\S]*?<\/tr>/)?.[0]
      assert.ok(selfRow, 'own row should be marked as self')
      let blockedButtons = [...selfRow.matchAll(/<button\b[^>]*aria-disabled="true"[^>]*>/g)].map(
        (match) => match[0],
      )
      assert.equal(
        blockedButtons.length,
        2,
        'both blocked own-row actions should be announced as disabled',
      )
      for (let button of blockedButtons) {
        assert.ok(
          button.includes('data-disabled=""'),
          'the button() mixin should mark the disabled state for styling',
        )
        assert.ok(button.includes('type="button"'), 'blocked own-row actions must not submit')
        assert.ok(
          !/\sdisabled(?:[=\s>])/.test(button),
          'blocked own-row actions must stay focusable, not natively disabled',
        )
      }
      assert.ok(
        selfRow.includes('Das eigene Konto kann nicht gelöscht werden'),
        'own delete action should explain why it is unavailable',
      )
    })

    it('preserves the active sort in the search form', async () => {
      let response = await router.fetch(`${USERS_URL}?sort=email&order=desc`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(
        text.includes('name="sort" value="email"'),
        'search form should carry the active sort column',
      )
      assert.ok(
        text.includes('name="order" value="desc"'),
        'search form should carry the active sort direction',
      )
    })

    it('wires the filter bar to local name/email suggestions', async () => {
      let response = await router.fetch(USERS_URL, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      let filterInput = text.match(/<input[^>]*name="filter"[^>]*>/)?.[0] ?? ''

      assert.ok(
        filterInput.includes('role="combobox"'),
        'the filter field must be the autocomplete combobox',
      )
      assert.ok(
        filterInput.includes('aria-autocomplete="list"'),
        'the filter field must announce list-style autocomplete',
      )
      assert.ok(
        text.includes('filter-autocomplete.browser'),
        'the page must hydrate the shared filter autocomplete entry',
      )
      assert.ok(
        /"suggestions":\[[^\]]*"admin@newapp\.com"/.test(text),
        'a visible user email must reach the serialized suggestions',
      )
    })

    it('embedding in an agent panel frame targets the panel for the toggle form', async () => {
      // The activate/deactivate (toggle-disabled) form must target the agent panel
      // frame when the users grid is loaded inside it, so toggling stays put
      // instead of tearing down the host agent page.
      let response = await router.fetch(USERS_URL, {
        headers: { Cookie: adminCookie, 'X-Remix-Target': 'agent-events-panel' },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(
        text.includes('data-rmx-target="agent-events-panel"'),
        'toggle form inside an agent panel should target the panel frame',
      )
      assert.ok(
        !text.includes('data-rmx-target="admin-content"'),
        'toggle form inside an agent panel must not target the outer admin-content frame',
      )
    })

    it('renders the current page and result range', async () => {
      for (let i = 0; i < 16; i++) {
        let id = await createTestUser(`page-indicator-${i}-${Date.now()}@example.com`)
        assert.ok(id, 'test user for page indicator must be created')
      }
      let response = await router.fetch(`${USERS_URL}?offset=15`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes('Seite 2'), 'should show the current page number')
      assert.ok(text.includes('Zeige 16–'), 'should show the visible row range')
      assert.ok(text.includes(' von '), 'should show the total result count')
    })
  })

  describe('show (GET /admin/users/:id)', () => {
    it('resolves a stale PUT/DELETE action path to the edit panel', async () => {
      // The frame commits `/admin/users/:id` as its address after an update or
      // delete; a reload must not 404 on the POST/PUT-only path.
      let response = await router.fetch(`${USERS_URL}/2`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 303)
      assert.equal(response.headers.get('Location'), '/admin/users?editing=2')
    })

    it('resolves an invalid id to the plain grid', async () => {
      let response = await router.fetch(`${USERS_URL}/abc`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 303)
      assert.equal(response.headers.get('Location'), '/admin/users')
    })
  })

  describe('create (POST /admin/users)', () => {
    let testEmail: string

    it('creates a new user with valid data', async () => {
      testEmail = `test-create-${Date.now()}@example.com`
      let body = new URLSearchParams({
        name: 'Test Create User',
        email: testEmail,
        role: 'customer',
        password: 'testpass123!',
        _csrf: adminCsrfToken,
      })
      let response = await router.fetch(USERS_URL, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      })
      // Should redirect to editing mode
      assert.equal(response.status, 303)
      let location = response.headers.get('Location') || ''
      assert.ok(location.startsWith('/admin/users?editing='))
    })

    it('re-renders the create form and preserves values on missing name', async () => {
      let email = `test-noname-${Date.now()}@example.com`
      let body = new URLSearchParams({
        name: '',
        email,
        role: 'customer',
        password: 'testpass123!',
        _csrf: adminCsrfToken,
      })
      let response = await router.fetch(USERS_URL, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      })
      assert.equal(response.status, 400)
      let text = await response.text()
      assert.ok(text.includes('Neuer Benutzer'), 'should re-render the create panel')
      assert.ok(text.includes(email), 'should preserve the submitted email value')
    })

    it('re-renders the create form on invalid email', async () => {
      let body = new URLSearchParams({
        name: 'Test User',
        email: 'not-an-email',
        role: 'customer',
        password: 'testpass123!',
        _csrf: adminCsrfToken,
      })
      let response = await router.fetch(USERS_URL, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      })
      assert.equal(response.status, 400)
      let text = await response.text()
      assert.ok(text.includes('Neuer Benutzer'), 'should re-render the create panel')
      assert.ok(text.includes('not-an-email'), 'should preserve the submitted email value')
    })

    it('keeps the status filter on a create validation error', async () => {
      let body = new URLSearchParams({
        name: 'Test User',
        email: 'not-an-email',
        role: 'customer',
        password: 'testpass123!',
        _csrf: adminCsrfToken,
        _offset: '0',
        _sort: 'name',
        _order: 'asc',
        _filter: '',
        _status: 'disabled',
      })
      let response = await router.fetch(USERS_URL, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      })
      assert.equal(response.status, 400)
      let text = await response.text()
      assert.ok(
        text.includes('name="_status" value="disabled"'),
        'the error re-render should carry the status filter into the panel forms',
      )
    })

    it('re-renders the create form with a password error message', async () => {
      let body = new URLSearchParams({
        name: 'Test User',
        email: `test-shortpwd-${Date.now()}@example.com`,
        role: 'customer',
        password: '12345',
        _csrf: adminCsrfToken,
      })
      let response = await router.fetch(USERS_URL, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      })
      assert.equal(response.status, 400)
      let text = await response.text()
      assert.ok(text.includes('Neuer Benutzer'), 'should re-render the create panel')
      assert.ok(text.includes('Passwort'), 'should show the password complexity error')
    })

    it('re-renders the create form with a duplicate-email error', async () => {
      let body = new URLSearchParams({
        name: 'Duplicate Test',
        email: 'admin@newapp.com', // already exists
        role: 'customer',
        password: 'testpass123!',
        _csrf: adminCsrfToken,
      })
      let response = await router.fetch(USERS_URL, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      })
      assert.equal(response.status, 400)
      let text = await response.text()
      assert.ok(text.includes('Neuer Benutzer'), 'should re-render the create panel')
      assert.ok(text.includes('existiert bereits'), 'should show the duplicate-email error')
    })

    it('creates admin role user when specified', async () => {
      let email = `test-admin-${Date.now()}@example.com`
      let body = new URLSearchParams({
        name: 'Test Admin',
        email,
        role: 'admin',
        password: 'testpass123!',
        _csrf: adminCsrfToken,
      })
      let response = await router.fetch(USERS_URL, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303)
      let location = response.headers.get('Location') || ''
      let match = location.match(/editing=(\d+)/)
      if (match) {
        let id = Number(match[1])
        // Verify role is admin
        let result = await pool.query('SELECT role FROM users WHERE id = $1', [id])
        assert.equal(result.rows[0]?.role, 'admin')
      }
    })
  })

  describe('update (PUT /admin/users/:id)', () => {
    let testUserId: number

    before(async () => {
      let id = await createTestUser(`test-update-${Date.now()}@example.com`)
      if (!id) throw new Error('Failed to create test user for update')
      testUserId = id
    })

    it('updates a user name', async () => {
      let body = new URLSearchParams({
        name: 'Updated Name',
        email: `test-update-${Date.now()}@example.com`,
        role: 'customer',
        _csrf: adminCsrfToken,
        _offset: '',
        _sort: '',
        _order: '',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/${testUserId}`, {
        method: 'PUT',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303)
      assert.ok((response.headers.get('Location') || '').startsWith('/admin/users'))
    })

    it('re-renders the edit form and preserves values on invalid email', async () => {
      let body = new URLSearchParams({
        name: 'Test User',
        email: 'bad-email',
        role: 'customer',
        _csrf: adminCsrfToken,
        _offset: '',
        _sort: '',
        _order: '',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/${testUserId}`, {
        method: 'PUT',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 400)
      let text = await response.text()
      assert.ok(text.includes('Benutzer bearbeiten'), 'should re-render the edit panel')
      assert.ok(text.includes('bad-email'), 'should preserve the submitted email value')
    })

    it('keeps the stored row role and metadata when a partial update fails validation', async () => {
      let email = `partial-meta-${Date.now()}@example.com`
      let id = await createTestUser(email)
      assert.ok(id, 'test user must be created')
      let storedName = `Stored Admin ${Date.now()}`
      await pool.query(`UPDATE users SET role = 'admin', name = $1 WHERE id = $2`, [storedName, id])

      try {
        // No `role` field: the update schema treats role as optional, so the
        // re-render must fall back to the stored admin role and persisted
        // metadata instead of fabricating a customer / unverified / 1970 row.
        let body = new URLSearchParams({
          name: storedName,
          email: 'bad-email',
          _csrf: adminCsrfToken,
          _offset: '',
          _sort: '',
          _order: '',
          _filter: '',
        })
        let response = await router.fetch(`${BASE}/admin/users/${id}`, {
          method: 'PUT',
          headers: {
            Cookie: adminCookie,
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Csrf-Token': adminCsrfToken,
          },
          body: body.toString(),
        })

        assert.equal(response.status, 400)
        let html = await response.text()
        let rolePos = html.indexOf('name="role"')
        assert.ok(rolePos !== -1, 'edit panel should render with the submitted values')
        let panel = html.slice(html.lastIndexOf('<form', rolePos), html.indexOf('</form>', rolePos))
        assert.ok(panel.includes('value="bad-email"'), 'the submitted email is preserved')
        assert.match(panel, /value="admin"[^>]*selected/, 'the stored admin role stays selected')
        assert.ok(
          panel.includes('E-Mail-Adresse bestätigt'),
          'the stored verified state is kept instead of a fabricated badge',
        )
        assert.ok(!panel.includes('unbestätigt'), 'no bogus unverified badge is rendered')
      } finally {
        await pool.query('DELETE FROM users WHERE id = $1', [id])
      }
    })

    it('redacts password_hash from audit log details', async () => {
      let id = await createTestUser(`test-audit-${Date.now()}@example.com`)
      if (!id) throw new Error('Failed to create test user for audit test')

      let body = new URLSearchParams({
        name: 'Audit User',
        email: `test-audit-${Date.now()}@example.com`,
        role: 'customer',
        password: 'auditpass123!',
        _csrf: adminCsrfToken,
        _offset: '',
        _sort: '',
        _order: '',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/${id}`, {
        method: 'PUT',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303, 'update should redirect on success')

      let result = await pool.query(
        `SELECT details, action_type, target_id, target_type FROM audit_logs
         WHERE target_type = 'users'
           AND target_id = $1
           AND action_type = 'update'
         ORDER BY created_at DESC LIMIT 1`,
        [String(id)],
      )

      assert.ok(result.rows.length > 0, `audit log entry must exist for user ${id}`)
      let row = result.rows[0]
      assert.equal(row.action_type, 'update')
      assert.equal(row.target_type, 'users')

      let details = row.details
      if (typeof details === 'string') {
        details = JSON.parse(details)
      }
      assert.ok(details != null, 'details should not be null')
      let changes = (details as unknown as Record<string, unknown>).changes as
        | Record<string, unknown>
        | undefined
      assert.ok(changes != null, 'changes should be present')
      assert.equal(
        changes?.password_hash,
        '***REDACTED***',
        'password_hash must be redacted in audit log',
      )
    })

    it('bumps token_version once when the edit changes password and disabled state together', async () => {
      let email = `test-combined-${Date.now()}@example.com`
      let id = await createTestUser(email)
      assert.ok(id, 'test user must be created')

      let stateBefore = await pool.query('SELECT token_version FROM users WHERE id = $1', [id])
      let beforeVersion = stateBefore.rows[0]?.token_version as number

      let body = new URLSearchParams({
        name: 'Combined Change',
        email,
        role: 'customer',
        password: 'combined-pass-123!',
        disabled: 'true',
        _csrf: adminCsrfToken,
        _offset: '',
        _sort: '',
        _order: '',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/${id}`, {
        method: 'PUT',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303)

      let after = await pool.query('SELECT disabled_at, token_version FROM users WHERE id = $1', [
        id,
      ])
      assert.ok(after.rows[0]?.disabled_at != null, 'the edit must disable the user')
      assert.equal(
        after.rows[0]?.token_version,
        beforeVersion + 1,
        'password + disabled must bump token_version exactly once',
      )

      await pool.query('DELETE FROM users WHERE id = $1', [id])
    })

    it('clears an outstanding password-reset link when an admin changes the password', async () => {
      let email = `test-reset-clear-${Date.now()}@example.com`
      let id = await createTestUser(email)
      assert.ok(id, 'test user must be created')
      await pool.query(
        'UPDATE users SET password_reset_token = $1, password_reset_expires = $2 WHERE id = $3',
        ['admin-reset-token-hash', Date.now() + 3_600_000, id],
      )

      let body = new URLSearchParams({
        name: 'Reset Clear',
        email,
        role: 'customer',
        password: 'reset-clear-pass-123!',
        _csrf: adminCsrfToken,
        _offset: '',
        _sort: '',
        _order: '',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/${id}`, {
        method: 'PUT',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303)

      let after = await pool.query(
        'SELECT password_reset_token, password_reset_expires FROM users WHERE id = $1',
        [id],
      )
      assert.equal(after.rows[0]?.password_reset_token, null, 'the reset token must be cleared')
      assert.equal(after.rows[0]?.password_reset_expires, null, 'the reset expiry must be cleared')

      await pool.query('DELETE FROM users WHERE id = $1', [id])
    })

    it('renders a password reset field in the edit panel', async () => {
      let id = await createTestUser(`test-edit-pwd-${Date.now()}@example.com`)
      assert.ok(id, 'test user for edit password field must be created')

      let response = await router.fetch(`${USERS_URL}?editing=${id}`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes('Neues Passwort'), 'edit panel should offer a password field')
      assert.ok(
        text.includes(`data-rmx-key="admin-user-edit-${id}"`),
        'the edit panel must reset when another user is opened',
      )
      assert.ok(
        text.includes('Unverändert lassen'),
        'edit panel should hint that an empty password keeps the current one',
      )
    })

    it('does not echo the submitted password back into the edit form on error', async () => {
      let id = await createTestUser(`test-no-pwd-echo-${Date.now()}@example.com`)
      assert.ok(id, 'test user for password echo must be created')

      let body = new URLSearchParams({
        name: 'Test User',
        email: 'bad-email',
        role: 'customer',
        password: 'super-secret-pw-123!',
        _csrf: adminCsrfToken,
        _offset: '',
        _sort: '',
        _order: '',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/${id}`, {
        method: 'PUT',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 400, 'invalid email should re-render the edit panel')
      let text = await response.text()
      assert.ok(
        !text.includes('super-secret-pw-123!'),
        'the submitted password must never be echoed into the DOM',
      )
    })

    it('PRGs a native update of a missing row back to the grid with a flash', async () => {
      let fresh = await createAuthCookieWithCsrfForUser('admin@newapp.com')
      assert.ok(fresh?.cookie, 'fresh admin session must be created')

      let body = new URLSearchParams({
        name: 'Ghost',
        email: `ghost-${Date.now()}@example.com`,
        role: 'customer',
        _csrf: fresh.csrfToken,
        _offset: '0',
        _sort: '',
        _order: '',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/9999999`, {
        method: 'PUT',
        headers: {
          Cookie: fresh.cookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': fresh.csrfToken,
          Accept: 'text/html,application/xhtml+xml',
        },
        body: body.toString(),
      })

      assert.equal(response.status, 303, 'a missing row must not look like a successful update')
      assert.ok((response.headers.get('Location') ?? '').startsWith('/admin/users'))
      let rawSid = await readSessionId(fresh.cookie)
      let session = await sessionStorage.read(rawSid)
      assert.match(String(session.get('error') ?? ''), /Benutzer nicht gefunden/)
    })

    it('follows a frame update of a missing row into the grid with the flash', async () => {
      let fresh = await createAuthCookieWithCsrfForUser('admin@newapp.com')
      assert.ok(fresh?.cookie, 'fresh admin session must be created')

      let body = new URLSearchParams({
        name: 'Ghost',
        email: `ghost-frame-${Date.now()}@example.com`,
        role: 'customer',
        _csrf: fresh.csrfToken,
        _offset: '0',
        _sort: '',
        _order: '',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/9999999`, {
        method: 'PUT',
        headers: {
          Cookie: fresh.cookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': fresh.csrfToken,
          'X-Remix-Frame': 'true',
          'X-Remix-Target': 'admin-content',
          Accept: 'text/html',
        },
        body: body.toString(),
      })

      assert.equal(response.status, 200, 'the in-frame PRG follow renders the grid')
      let redirectTo = response.headers.get('X-Remix-Redirect-To') ?? ''
      assert.ok(
        redirectTo.includes('/admin/users'),
        'the client must reconcile the frame src to the grid',
      )
      let html = await response.text()
      assert.ok(html.includes('Benutzer nicht gefunden.'), 'the frame shows the localized flash')
      assert.ok(!html.includes('<html'), 'a frame response must stay a fragment')
    })

    it('rejects disabling your own account (403)', async () => {
      let adminRow = await pool.query('SELECT id FROM users WHERE email = $1', ['admin@newapp.com'])
      let adminId = adminRow.rows[0]?.id
      assert.ok(adminId, 'admin user must exist')

      let body = new URLSearchParams({
        name: 'Admin User1',
        email: 'admin@newapp.com',
        role: 'admin',
        disabled: 'true',
        _csrf: adminCsrfToken,
        _offset: '',
        _sort: '',
        _order: '',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/${adminId}`, {
        method: 'PUT',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 403)
      let json = await response.json()
      assert.equal(json.ok, false)
      assert.match(json.error, /eigene Konto/)

      let result = await pool.query('SELECT disabled_at FROM users WHERE id = $1', [adminId])
      assert.equal(result.rows[0]?.disabled_at, null, 'admin should remain enabled')
    })

    it('rejects demoting the signed-in admin to customer (403)', async () => {
      let adminRow = await pool.query('SELECT id FROM users WHERE email = $1', ['admin@newapp.com'])
      let adminId = adminRow.rows[0]?.id
      assert.ok(adminId, 'admin user must exist')

      let body = new URLSearchParams({
        name: 'Admin User',
        email: 'admin@newapp.com',
        role: 'customer',
        _csrf: adminCsrfToken,
        _offset: '',
        _sort: '',
        _order: '',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/${adminId}`, {
        method: 'PUT',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 403)
      let json = await response.json()
      assert.equal(json.ok, false)
      assert.match(json.error, /herabgestuft/)

      let result = await pool.query('SELECT role FROM users WHERE id = $1', [adminId])
      assert.equal(result.rows[0]?.role, 'admin', 'admin role must be preserved')
    })

    it('renders a localized 403 document when an admin disables their own account', async () => {
      let adminRow = await pool.query('SELECT id FROM users WHERE email = $1', ['admin@newapp.com'])
      let adminId = adminRow.rows[0]?.id
      assert.ok(adminId, 'admin user must exist')

      let body = new URLSearchParams({
        name: 'Admin User1',
        email: 'admin@newapp.com',
        role: 'admin',
        disabled: 'true',
        _csrf: adminCsrfToken,
        _offset: '',
        _sort: '',
        _order: '',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/${adminId}`, {
        method: 'PUT',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
          Accept: 'text/html,application/xhtml+xml',
        },
        body: body.toString(),
      })

      assert.equal(response.status, 403, 'a native form request must render the guard error')
      assert.match(response.headers.get('Content-Type') ?? '', /text\/html/)
      let html = await response.text()
      assert.ok(html.includes('Das eigene Konto kann nicht deaktiviert werden.'))
      assert.ok(html.includes('data-users-table'), 'the grid is re-rendered around the error')
      assert.ok(!html.trimStart().startsWith('{'), 'the document request must not receive JSON')

      let result = await pool.query('SELECT disabled_at FROM users WHERE id = $1', [adminId])
      assert.equal(result.rows[0]?.disabled_at, null, 'admin should remain enabled')
    })

    it('renders a framed self-disable guard failure as an HTML fragment', async () => {
      let adminRow = await pool.query('SELECT id FROM users WHERE email = $1', ['admin@newapp.com'])
      let adminId = adminRow.rows[0]?.id
      assert.ok(adminId, 'admin user must exist')

      let body = new URLSearchParams({
        name: 'Admin User1',
        email: 'admin@newapp.com',
        role: 'admin',
        disabled: 'true',
        _csrf: adminCsrfToken,
        _offset: '',
        _sort: '',
        _order: '',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/${adminId}`, {
        method: 'PUT',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
          Accept: 'text/html,application/xhtml+xml',
          'X-Remix-Frame': 'true',
          'X-Remix-Target': 'admin-content',
        },
        body: body.toString(),
      })

      // A JSON 403 is a non-HTML 4xx, which the frame resolver replaces with
      // the generic recovery card; a frame form needs the grid fragment.
      assert.equal(response.status, 403)
      assert.match(response.headers.get('Content-Type') ?? '', /text\/html/)
      let html = await response.text()
      assert.ok(html.includes('Das eigene Konto kann nicht deaktiviert werden.'))
      assert.ok(html.includes('data-users-table'), 'the grid fragment is re-rendered')
      assert.ok(!html.includes('<html'), 'a frame response must stay a fragment')
    })

    it('renders a localized 403 document for the last-admin disable guard', async (t) => {
      let email = `test-last-admin-disable-${Date.now()}@example.com`
      let id = await createTestUser(email)
      assert.ok(id, 'target admin must be created')
      await pool.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [id])

      try {
        t.mock.method(db, 'count', async () => 1)

        let body = new URLSearchParams({
          name: 'Last Admin',
          email,
          role: 'admin',
          disabled: 'true',
          _csrf: adminCsrfToken,
          _offset: '',
          _sort: '',
          _order: '',
          _filter: '',
        })
        let response = await router.fetch(`${BASE}/admin/users/${id}`, {
          method: 'PUT',
          headers: {
            Cookie: adminCookie,
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Csrf-Token': adminCsrfToken,
            Accept: 'text/html,application/xhtml+xml',
          },
          body: body.toString(),
        })

        assert.equal(response.status, 403)
        let html = await response.text()
        assert.ok(html.includes('Das letzte Admin-Konto kann nicht deaktiviert werden.'))
        assert.ok(html.includes('data-users-table'), 'the grid is re-rendered around the error')

        let result = await pool.query('SELECT disabled_at FROM users WHERE id = $1', [id])
        assert.equal(result.rows[0]?.disabled_at, null, 'the target admin stays enabled')
      } finally {
        await pool.query('DELETE FROM users WHERE id = $1', [id])
      }
    })
  })

  describe('toggle-disabled (POST /admin/users/:id/toggle-disabled)', () => {
    it('disables an active user and redirects (PRG)', async () => {
      let email = `test-toggle-off-${Date.now()}@example.com`
      let id = await createTestUser(email)
      assert.ok(id, 'test user must be created')

      let body = new URLSearchParams({
        _csrf: adminCsrfToken,
        _offset: '0',
        _sort: 'name',
        _order: 'asc',
        _filter: '',
        desired_disabled: 'true',
      })
      let response = await router.fetch(`${BASE}/admin/users/${id}/toggle-disabled`, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303, 'toggle should redirect (PRG), not return JSON')
      let location = response.headers.get('Location') || ''
      assert.ok(location.startsWith('/admin/users'), 'should redirect to the grid list')
      assert.ok(location.includes('sort=name'), 'should carry grid-state params')

      let result = await pool.query('SELECT disabled_at FROM users WHERE id = $1', [id])
      assert.ok(result.rows[0]?.disabled_at != null, 'disabled_at should be set')
    })

    it('bumps updated_at and writes a strict audit row on toggle', async () => {
      let email = `test-toggle-timestamp-${Date.now()}@example.com`
      let id = await createTestUser(email)
      assert.ok(id, 'test user must be created')
      await pool.query('UPDATE users SET updated_at = $1 WHERE id = $2', [11_111, id])

      let body = new URLSearchParams({
        _csrf: adminCsrfToken,
        _offset: '0',
        _sort: 'name',
        _order: 'asc',
        _filter: '',
        desired_disabled: 'true',
      })
      let response = await router.fetch(`${BASE}/admin/users/${id}/toggle-disabled`, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303)

      let result = await pool.query('SELECT disabled_at, updated_at FROM users WHERE id = $1', [id])
      assert.ok(result.rows[0]?.disabled_at != null, 'disabled_at should be set')
      assert.ok(
        Number(result.rows[0]?.updated_at) > 11_111,
        'the toggle must bump updated_at like every other user-state writer',
      )

      let audit = await pool.query(
        `SELECT details FROM audit_logs
         WHERE target_type = 'users' AND target_id = $1
         ORDER BY id DESC LIMIT 1`,
        [id],
      )
      assert.equal(audit.rows.length, 1, 'the toggle must write an audit row')
      assert.equal(audit.rows[0]?.details?.disabled_at, 'set', 'audit must record the new state')
    })

    it('applies the desired disabled state idempotently', async () => {
      let email = `test-toggle-idempotent-${Date.now()}@example.com`
      let id = await createTestUser(email)
      assert.ok(id, 'test user must be created')

      let body = new URLSearchParams({
        _csrf: adminCsrfToken,
        _offset: '0',
        _sort: 'name',
        _order: 'asc',
        _filter: '',
        desired_disabled: 'true',
      })
      let headers = {
        Cookie: adminCookie,
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Csrf-Token': adminCsrfToken,
      }

      let first = await router.fetch(`${BASE}/admin/users/${id}/toggle-disabled`, {
        method: 'POST',
        headers,
        body: body.toString(),
      })
      assert.equal(first.status, 303, 'first desired-state POST should redirect')
      let afterFirst = await pool.query(
        'SELECT disabled_at, token_version FROM users WHERE id = $1',
        [id],
      )
      assert.ok(afterFirst.rows[0]?.disabled_at != null, 'disabled_at should be set')
      let firstVersion = afterFirst.rows[0]?.token_version

      let second = await router.fetch(`${BASE}/admin/users/${id}/toggle-disabled`, {
        method: 'POST',
        headers,
        body: body.toString(),
      })
      assert.equal(second.status, 303, 'retried desired-state POST should redirect')
      let afterSecond = await pool.query(
        'SELECT disabled_at, token_version FROM users WHERE id = $1',
        [id],
      )
      assert.ok(
        afterSecond.rows[0]?.disabled_at != null,
        'a retried POST must keep the user disabled',
      )
      assert.equal(
        afterSecond.rows[0]?.token_version,
        firstVersion,
        'a no-op retry must not bump token_version',
      )
    })

    it('moves updated_at, bumps token_version and writes one strict audit row', async () => {
      let email = `test-toggle-parity-${Date.now()}@example.com`
      let id = await createTestUser(email)
      assert.ok(id, 'test user must be created')
      await pool.query('UPDATE users SET updated_at = $1 WHERE id = $2', [11_111, id])

      let stateBefore = await pool.query(
        'SELECT token_version, updated_at FROM users WHERE id = $1',
        [id],
      )
      let beforeVersion = stateBefore.rows[0]?.token_version as number
      assert.equal(Number(stateBefore.rows[0]?.updated_at), 11_111)

      let body = new URLSearchParams({
        _csrf: adminCsrfToken,
        _offset: '0',
        _sort: 'name',
        _order: 'asc',
        _filter: '',
        desired_disabled: 'true',
      })
      let response = await router.fetch(`${BASE}/admin/users/${id}/toggle-disabled`, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303)

      let after = await pool.query(
        'SELECT disabled_at, updated_at, token_version FROM users WHERE id = $1',
        [id],
      )
      assert.ok(after.rows[0]?.disabled_at != null)
      assert.ok(Number(after.rows[0]?.updated_at) > 11_111, 'updated_at must move')
      assert.equal(after.rows[0]?.token_version, beforeVersion + 1)

      let audit = await pool.query(
        `SELECT action_type, target_type FROM audit_logs
         WHERE target_id = $1 AND action_type = 'update' AND target_type = 'users'`,
        [String(id)],
      )
      assert.equal(audit.rows.length, 1, 'a real transition writes exactly one audit row')
    })

    it('rolls the toggle back when the audit row cannot be written', async (t) => {
      let email = `test-toggle-audit-fail-${Date.now()}@example.com`
      let id = await createTestUser(email)
      assert.ok(id, 'test user must be created')

      function auditFailingDb(tx: Database): Database {
        return new Proxy(tx, {
          get(target, prop, receiver) {
            if (prop === 'exec') {
              return async (statement: unknown, values?: unknown[]) => {
                if (String(statement).includes('INSERT INTO audit_logs')) {
                  throw new Error('audit unavailable')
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
      t.mock.method(db, 'transaction', (async (callback: (tx: Database) => Promise<boolean>) =>
        realTransaction(async (tx) => callback(auditFailingDb(tx)))) as typeof db.transaction)

      let body = new URLSearchParams({
        _csrf: adminCsrfToken,
        _offset: '0',
        _sort: 'name',
        _order: 'asc',
        _filter: '',
        desired_disabled: 'true',
      })

      let status: number | undefined
      let failure: unknown
      try {
        let response = await router.fetch(`${BASE}/admin/users/${id}/toggle-disabled`, {
          method: 'POST',
          headers: {
            Cookie: adminCookie,
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Csrf-Token': adminCsrfToken,
          },
          body: body.toString(),
        })
        status = response.status
      } catch (error) {
        failure = error
      }
      assert.ok(
        failure != null || status === 500,
        'the audit failure must surface through the existing error path',
      )

      let result = await pool.query('SELECT disabled_at, token_version FROM users WHERE id = $1', [
        id,
      ])
      assert.equal(result.rows[0]?.disabled_at, null, 'the disable must roll back')
      assert.equal(result.rows[0]?.token_version, 1, 'the token bump must roll back')

      let audit = await pool.query('SELECT id FROM audit_logs WHERE target_id = $1', [String(id)])
      assert.equal(audit.rows.length, 0, 'no audit row may survive the failed transaction')

      await pool.query('DELETE FROM users WHERE id = $1', [id])
    })

    it('preserves the status filter in the toggle redirect', async () => {
      let email = `test-toggle-status-${Date.now()}@example.com`
      let id = await createTestUser(email)
      assert.ok(id, 'test user must be created')

      let body = new URLSearchParams({
        _csrf: adminCsrfToken,
        _offset: '0',
        _sort: 'name',
        _order: 'asc',
        _filter: '',
        _status: 'disabled',
      })
      let response = await router.fetch(`${BASE}/admin/users/${id}/toggle-disabled`, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303)
      let location = response.headers.get('Location') || ''
      assert.ok(
        location.includes('status=disabled'),
        'PRG should return to the disabled tab, got: ' + location,
      )
      let result = await pool.query('SELECT disabled_at FROM users WHERE id = $1', [id])
      assert.ok(
        result.rows[0]?.disabled_at != null,
        'a form without desired_disabled should still toggle',
      )
    })

    it('enables a disabled user', async () => {
      let email = `test-toggle-on-${Date.now()}@example.com`
      let id = await createTestUser(email)
      assert.ok(id, 'test user must be created')
      await pool.query(`UPDATE users SET disabled_at = $1 WHERE id = $2`, [Date.now(), id])

      let body = new URLSearchParams({
        _csrf: adminCsrfToken,
        _offset: '0',
        _sort: 'name',
        _order: 'asc',
        _filter: '',
        desired_disabled: 'false',
      })
      let response = await router.fetch(`${BASE}/admin/users/${id}/toggle-disabled`, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303)

      let result = await pool.query('SELECT disabled_at FROM users WHERE id = $1', [id])
      assert.equal(result.rows[0]?.disabled_at, null, 'disabled_at should be null')
    })

    it('redirects with a flash error for a non-existent user', async () => {
      let fresh = await createAuthCookieWithCsrfForUser('admin@newapp.com')
      assert.ok(fresh?.cookie, 'fresh admin session must be created')

      let body = new URLSearchParams({
        _csrf: fresh.csrfToken,
        _offset: '0',
        _sort: 'name',
        _order: 'asc',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/9999999/toggle-disabled`, {
        method: 'POST',
        headers: {
          Cookie: fresh.cookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': fresh.csrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303, 'no JSON 404 — PRG back to the grid')

      let location = response.headers.get('Location') || ''
      assert.ok(location.startsWith('/admin/users'), 'should redirect to the grid list')

      // The flash must be written to the session (consumed on the next render).
      let rawSid = await readSessionId(fresh.cookie)
      let session = await sessionStorage.read(rawSid)
      let err = session.get('error') as string | undefined
      assert.ok(err?.includes('Benutzer nicht gefunden'), 'flash error should be set')
    })

    it('redirects with a flash error when an admin disables their own account', async () => {
      let adminRow = await pool.query('SELECT id FROM users WHERE email = $1', ['admin@newapp.com'])
      let adminId = adminRow.rows[0]?.id
      assert.ok(adminId, 'admin user must exist')

      let fresh = await createAuthCookieWithCsrfForUser('admin@newapp.com')
      assert.ok(fresh?.cookie, 'fresh admin session must be created')

      let body = new URLSearchParams({
        _csrf: fresh.csrfToken,
        _offset: '0',
        _sort: 'name',
        _order: 'asc',
        _filter: '',
        desired_disabled: 'true',
      })
      let response = await router.fetch(`${BASE}/admin/users/${adminId}/toggle-disabled`, {
        method: 'POST',
        headers: {
          Cookie: fresh.cookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': fresh.csrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303)

      let location = response.headers.get('Location') || ''
      assert.ok(location.startsWith('/admin/users'), 'should redirect to the grid list')

      let rawSid = await readSessionId(fresh.cookie)
      let session = await sessionStorage.read(rawSid)
      let err = session.get('error') as string | undefined
      assert.ok(err?.includes('eigene Konto'), 'flash error should mention own account')

      let result = await pool.query('SELECT disabled_at FROM users WHERE id = $1', [adminId])
      assert.equal(result.rows[0]?.disabled_at, null, 'admin should remain enabled')
    })

    it('follows the PRG redirect in-frame for an agent panel target', async () => {
      // The activate/deactivate form inside an agent panel (X-Remix-Target:
      // agent-events-panel) must NOT return a bare 302 — the frameRedirects
      // middleware re-fetches the destination as a GET fragment so the toggle
      // stays in the panel instead of bailing to a top-level navigation that
      // tears down the host agent page.
      let email = `test-toggle-frame-${Date.now()}@example.com`
      let id = await createTestUser(email)
      assert.ok(id, 'test user must be created')

      let body = new URLSearchParams({
        _csrf: adminCsrfToken,
        _offset: '0',
        _sort: 'name',
        _order: 'asc',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/${id}/toggle-disabled`, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
          'X-Remix-Frame': 'true',
          'X-Remix-Target': 'agent-events-panel',
        },
        body: body.toString(),
      })
      assert.equal(response.status, 200, 'in-frame follow should return the grid fragment')
      let text = await response.text()
      assert.ok(
        text.includes('data-rmx-target="agent-events-panel"'),
        'toggle form inside an agent panel should target the panel frame',
      )
      assert.ok(
        !text.includes('data-rmx-target="admin-content"'),
        'toggle form inside an agent panel must not target the outer admin-content frame',
      )
      // The middleware must report where the frame landed so the client can
      // reconcile a stale frame src (which would otherwise GET a 404 later).
      let redirectTo = response.headers.get('X-Remix-Redirect-To')
      assert.ok(redirectTo?.includes('/admin/users'), 'should report the grid destination')
      assert.ok(
        redirectTo?.includes('sort=name'),
        'should keep grid-state params in the destination',
      )

      let result = await pool.query('SELECT disabled_at FROM users WHERE id = $1', [id])
      assert.ok(result.rows[0]?.disabled_at != null, 'disabled_at should be set')
    })

    it('resolves a stale GET of the toggle action path to the grid (no 405)', async () => {
      // The frame commits the POST action path as its src; a later reload (the
      // agent-events workflow-finish) GETs that path. It must render the grid
      // fragment instead of a 405 so the host panel keeps the users grid.
      let id = await createTestUser(`test-toggle-resolve-${Date.now()}@example.com`)
      assert.ok(id, 'test user must be created')

      let response = await router.fetch(`${BASE}/admin/users/${id}/toggle-disabled`, {
        headers: {
          Cookie: adminCookie,
          'X-Remix-Frame': 'true',
          'X-Remix-Target': 'agent-events-panel',
        },
      })
      assert.equal(response.status, 200, 'stale GET should render the grid, not 405')
      let text = await response.text()
      assert.ok(text.includes('data-toggle-form'), 'should render the users grid with toggle forms')
    })
  })

  describe('destroy (DELETE /admin/users/:id)', () => {
    it('deletes an existing user', async () => {
      let id = await createTestUser(`test-delete-${Date.now()}@example.com`)
      if (!id) throw new Error('Failed to create test user for delete')

      let body = new URLSearchParams({
        _csrf: adminCsrfToken,
        _offset: '',
        _sort: '',
        _order: '',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/${id}`, {
        method: 'DELETE',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303)
    })

    it('returns 404 for non-existent user', async () => {
      let body = new URLSearchParams({
        _csrf: adminCsrfToken,
        _offset: '',
        _sort: '',
        _order: '',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/9999999`, {
        method: 'DELETE',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 404)
    })

    it('PRGs a native delete of a missing row back to the grid with a flash', async () => {
      let fresh = await createAuthCookieWithCsrfForUser('admin@newapp.com')
      assert.ok(fresh?.cookie, 'fresh admin session must be created')

      let body = new URLSearchParams({
        _csrf: fresh.csrfToken,
        _offset: '0',
        _sort: 'name',
        _order: 'asc',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/9999999`, {
        method: 'DELETE',
        headers: {
          Cookie: fresh.cookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': fresh.csrfToken,
          Accept: 'text/html,application/xhtml+xml',
        },
        body: body.toString(),
      })

      assert.equal(response.status, 303, 'a native form must not receive a JSON 404')
      let location = response.headers.get('Location') ?? ''
      assert.ok(location.startsWith('/admin/users'))
      assert.ok(location.includes('sort=name'), 'the grid state is preserved')
      let rawSid = await readSessionId(fresh.cookie)
      let session = await sessionStorage.read(rawSid)
      assert.match(String(session.get('error') ?? ''), /Benutzer nicht gefunden/)
    })

    it('follows a frame delete of a missing row into the grid with the flash', async () => {
      let fresh = await createAuthCookieWithCsrfForUser('admin@newapp.com')
      assert.ok(fresh?.cookie, 'fresh admin session must be created')

      let body = new URLSearchParams({
        _csrf: fresh.csrfToken,
        _offset: '0',
        _sort: '',
        _order: '',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/9999999`, {
        method: 'DELETE',
        headers: {
          Cookie: fresh.cookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': fresh.csrfToken,
          'X-Remix-Frame': 'true',
          'X-Remix-Target': 'admin-content',
          Accept: 'text/html',
        },
        body: body.toString(),
      })

      assert.equal(response.status, 200)
      let html = await response.text()
      assert.ok(html.includes('Benutzer nicht gefunden.'), 'the frame shows the localized flash')
      assert.ok(!html.includes('<html'), 'a frame response must stay a fragment')
    })

    it('preserves filter=disabled after delete', async () => {
      let email = `test-del-filter-${Date.now()}@example.com`
      let id = await createTestUser(email)
      assert.ok(id, 'test user must be created')
      await pool.query(`UPDATE users SET disabled_at = $1 WHERE id = $2`, [Date.now(), id])

      let body = new URLSearchParams({
        _csrf: adminCsrfToken,
        _offset: '',
        _sort: 'name',
        _order: 'asc',
        _filter: 'disabled',
      })
      let response = await router.fetch(`${BASE}/admin/users/${id}`, {
        method: 'DELETE',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303)
      let location = response.headers.get('Location') || ''
      assert.ok(
        location.includes('filter=disabled'),
        'redirect should preserve filter=disabled, got: ' + location,
      )
    })

    it('denies delete for non-admin users', async () => {
      let body = new URLSearchParams({
        _csrf: userCsrfToken,
      })
      let response = await router.fetch(`${BASE}/admin/users/1`, {
        method: 'DELETE',
        headers: {
          Cookie: userCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': userCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 403)
    })

    it('renders a localized 403 document when an admin deletes their own account', async () => {
      let adminRow = await pool.query('SELECT id FROM users WHERE email = $1', ['admin@newapp.com'])
      let adminId = adminRow.rows[0]?.id
      assert.ok(adminId, 'admin user must exist')

      let body = new URLSearchParams({
        _csrf: adminCsrfToken,
        _offset: '',
        _sort: '',
        _order: '',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/${adminId}`, {
        method: 'DELETE',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
          Accept: 'text/html,application/xhtml+xml',
        },
        body: body.toString(),
      })

      assert.equal(response.status, 403, 'a native form request must render the guard error')
      assert.match(response.headers.get('Content-Type') ?? '', /text\/html/)
      let html = await response.text()
      assert.ok(html.includes('Das eigene Konto kann nicht gelöscht werden.'))
      assert.ok(html.includes('data-users-table'), 'the grid is re-rendered around the error')

      let result = await pool.query('SELECT id FROM users WHERE id = $1', [adminId])
      assert.equal(result.rows.length, 1, 'the signed-in admin must remain in the database')
    })

    it('renders a frame guard failure as an HTML fragment, not JSON', async () => {
      let adminRow = await pool.query('SELECT id FROM users WHERE email = $1', ['admin@newapp.com'])
      let adminId = adminRow.rows[0]?.id
      assert.ok(adminId, 'admin user must exist')

      let body = new URLSearchParams({
        _csrf: adminCsrfToken,
        _offset: '0',
        _sort: 'name',
        _order: 'asc',
        _filter: '',
      })
      let response = await router.fetch(`${BASE}/admin/users/${adminId}`, {
        method: 'DELETE',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
          'X-Remix-Frame': 'true',
          'X-Remix-Target': 'admin-content',
          Accept: 'text/html',
        },
        body: body.toString(),
      })

      // A JSON 403 is a non-HTML 4xx: the frame resolver cannot mount it and
      // shows the generic recovery card instead of the localized guard message.
      assert.equal(response.status, 403)
      assert.match(response.headers.get('Content-Type') ?? '', /text\/html/)
      let html = await response.text()
      assert.ok(html.includes('Das eigene Konto kann nicht gelöscht werden.'))
      assert.ok(html.includes('data-users-table'), 'the grid fragment is re-rendered')
      assert.ok(!html.includes('<html'), 'a frame response must stay a fragment')
    })

    it('renders a localized 403 document for the last-admin delete guard', async (t) => {
      let email = `test-last-admin-delete-${Date.now()}@example.com`
      let id = await createTestUser(email)
      assert.ok(id, 'target admin must be created')
      await pool.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [id])

      try {
        t.mock.method(db, 'transaction', (async (callback: (tx: unknown) => Promise<boolean>) =>
          callback({
            exec: async () => ({ rows: [], affectedRows: 0 }),
            count: async () => 1,
          })) as typeof db.transaction)

        let body = new URLSearchParams({
          _csrf: adminCsrfToken,
          _offset: '',
          _sort: '',
          _order: '',
          _filter: '',
        })
        let response = await router.fetch(`${BASE}/admin/users/${id}`, {
          method: 'DELETE',
          headers: {
            Cookie: adminCookie,
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Csrf-Token': adminCsrfToken,
            Accept: 'text/html,application/xhtml+xml',
          },
          body: body.toString(),
        })

        assert.equal(response.status, 403)
        let html = await response.text()
        assert.ok(html.includes('Das letzte Admin-Konto kann nicht gelöscht werden.'))
        assert.ok(html.includes('data-users-table'), 'the grid is re-rendered around the error')

        let result = await pool.query('SELECT id FROM users WHERE id = $1', [id])
        assert.equal(result.rows.length, 1, 'the target admin must not be deleted')
      } finally {
        await pool.query('DELETE FROM users WHERE id = $1', [id])
      }
    })
  })
})
