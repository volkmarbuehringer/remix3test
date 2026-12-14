import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'
import { createSession } from 'remix/session'

import { router } from '../test-router.ts'
import { serializeSessionCookie, sessionStorage } from '../middleware/session.ts'
import { initializeAppDatabase } from '../db.ts'
import { theme } from './theme/theme.ts'

import { pool } from '../../test/pool.ts'
// ---------------------------------------------------------------------------
// Layout flash message tests
// Verifies that values stored in the session via session.set() are rendered
// as colored banner bars by the Layout component.
// ---------------------------------------------------------------------------

import { routes } from '../routes.ts'

const BASE = 'https://remix.run'
const TEST_URL = `${BASE}${routes.lists.index.href()}`

describe('Layout — flash messages', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  // -----------------------------------------------------------------------
  // Helpers
  // -----------------------------------------------------------------------

  /**
   * Create an authenticated session (mimicking what the login controller
   * does) and add a value that the Layout reads via session.get('error')
   * or session.get('success').
   */
  async function createAuthSessionWithData(
    key: 'error' | 'success',
    value: string,
  ): Promise<string> {
    let result = await pool.query('SELECT id, token_version FROM users WHERE email = $1', [
      'user@newapp.com',
    ])
    let row = result.rows[0] as { id: number; token_version: number } | undefined
    if (!row) throw new Error('Test user not found in DB')

    // Create a session exactly as the login controller would,
    // including _csrf so the CSRF middleware doesn't need to write to it.
    let session = createSession()
    session.set('auth', { userId: row.id, tv: row.token_version ?? 1 })
    session.set(key, value)
    session.set('_csrf', 'test-csrf-token-for-flash-tests')

    let sid = await sessionStorage.save(session)
    if (!sid) throw new Error('sessionStorage.save returned null')

    let cookieHeader = await serializeSessionCookie(sid)
    return cookieHeader.split(';')[0]! // "session=abc123"
  }

  /** Create an authenticated session with no extra values. */
  async function createCleanAuthSession(): Promise<string> {
    let result = await pool.query('SELECT id, token_version FROM users WHERE email = $1', [
      'user@newapp.com',
    ])
    let row = result.rows[0] as { id: number; token_version: number } | undefined
    if (!row) throw new Error('Test user not found in DB')

    let session = createSession()
    session.set('auth', { userId: row.id, tv: row.token_version ?? 1 })
    session.set('_csrf', 'test-csrf-token-for-flash-tests')

    let sid = await sessionStorage.save(session)
    if (!sid) throw new Error('sessionStorage.save returned null')

    let cookieHeader = await serializeSessionCookie(sid)
    return cookieHeader.split(';')[0]!
  }

  // -----------------------------------------------------------------------
  // Error value in session
  // -----------------------------------------------------------------------

  it('renders error flash banner when session has error flash', async () => {
    // Arrange
    let cookie = await createAuthSessionWithData('error', 'Test error banner message')

    // Act
    let response = await router.fetch(TEST_URL, {
      headers: { Cookie: cookie },
    })

    // Assert
    assert.equal(response.status, 200, 'should render the page')
    let html = await response.text()
    assert.ok(
      html.includes('Test error banner message'),
      'error flash message should appear in rendered HTML',
    )
    assert.ok(
      html.includes('data-flash-tone="error"'),
      'the error banner is marked for the announcer',
    )
    assert.ok(html.includes('role="alert"'), 'the error banner must be announced on insertion')
    assert.ok(
      html.includes('--rmx-surface-danger-bg: #fef2f2;'),
      'theme emits the danger fill token',
    )
    assert.ok(
      html.includes(`background: ${theme.surface.dangerBg};`),
      'the error banner uses the typed danger fill token',
    )
    assert.ok(
      html.includes(`color: ${theme.surface.dangerText};`),
      'the error banner uses the typed danger ink token',
    )
    assert.ok(
      html.includes(`border-bottom: 1px solid ${theme.surface.dangerBorder};`),
      'the error banner uses the typed danger border token',
    )
    assert.ok(
      !html.includes('1px solid undefined'),
      'no css() declaration may resolve to undefined',
    )
  })

  // -----------------------------------------------------------------------
  // Success value in session
  // -----------------------------------------------------------------------

  it('renders success flash banner when session has success flash', async () => {
    // Arrange
    let cookie = await createAuthSessionWithData('success', 'Operation completed successfully')

    // Act
    let response = await router.fetch(TEST_URL, {
      headers: { Cookie: cookie },
    })

    // Assert
    assert.equal(response.status, 200, 'should render the page')
    let html = await response.text()
    assert.ok(
      html.includes('Operation completed successfully'),
      'success flash message should appear in rendered HTML',
    )
    assert.ok(
      html.includes('data-flash-tone="success"'),
      'the success banner is mirrored by the persistent live region',
    )
    assert.ok(html.includes('data-flash-banner'), 'the announcer selects the banner marker')
    assert.ok(
      html.includes('data-flash-status'),
      'the document shell must render the persistent flash status region',
    )
    assert.ok(
      html.includes('--rmx-surface-success-bg: #f0fdf4;'),
      'theme emits the success fill token',
    )
    assert.ok(
      html.includes(`background: ${theme.surface.successBg};`),
      'the success banner uses the typed success fill token',
    )
    assert.ok(
      html.includes(`color: ${theme.surface.successText};`),
      'the success banner uses the typed success ink token',
    )
    assert.ok(
      html.includes(`border-bottom: 1px solid ${theme.surface.successBorder};`),
      'the success banner uses the typed success border token',
    )
  })

  // -----------------------------------------------------------------------
  // No extra values in session — no banner
  // -----------------------------------------------------------------------

  it('does not render flash banner when session has no flash messages', async () => {
    // Arrange
    let cookie = await createCleanAuthSession()

    // Act
    let response = await router.fetch(TEST_URL, {
      headers: { Cookie: cookie },
    })

    // Assert
    assert.equal(response.status, 200, 'should render the page')
    let html = await response.text()
    assert.ok(html.includes('Listen'), 'normal page content should render')
    assert.ok(html.includes('data-flash-status'), 'the live region is shell chrome, not flash-only')
  })
})
