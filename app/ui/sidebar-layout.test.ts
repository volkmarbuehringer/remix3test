import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'
import { createSession } from 'remix/session'

import { createSidebarLayout } from './sidebar-layout.tsx'
import { renderAdminPage, AdminLayout } from './admin-layout.tsx'
import { router } from '../test-router.ts'
import { createAuthCookieWithCsrfForUser } from '../../test/utils.ts'
import { serializeSessionCookie, sessionStorage } from '../middleware/session.ts'
import { initializeAppDatabase } from '../db.ts'
import { pool } from '../../test/pool.ts'
import { routes } from '../routes.ts'

// ---------------------------------------------------------------------------
// Factory contract tests
// Verifies that createSidebarLayout returns the expected shape.
// ---------------------------------------------------------------------------

describe('createSidebarLayout', () => {
  it('returns renderPage, Layout, and isFrameRequest', () => {
    let result = createSidebarLayout({
      frameTarget: 'test-content',
      navGroups: [],
      navIcon: () => null,
      headerIcon: null,
      headerLabel: 'Test',
    })

    assert.equal(typeof result.renderPage, 'function')
    assert.ok(result.Layout, 'Layout should be defined')
    assert.equal(typeof result.isFrameRequest, 'function')
  })

  it('uses headerLabel in config', () => {
    let result = createSidebarLayout({
      frameTarget: 'section-content',
      navGroups: [],
      navIcon: () => null,
      headerIcon: null,
      headerLabel: 'Custom Label',
    })

    // The headerLabel is used internally by the Layout component
    // Verify the factory doesn't throw and returns the expected shape
    assert.equal(typeof result.renderPage, 'function')
  })

  it('accepts nav groups with items', () => {
    type TestId = 'item1' | 'item2'

    let result = createSidebarLayout<TestId>({
      frameTarget: 'test-content',
      navGroups: [
        {
          items: [
            { id: 'item1', label: 'Item 1', href: '/item1' },
            { id: 'item2', label: 'Item 2', href: '/item2' },
          ],
        },
      ],
      navIcon: () => null,
      headerIcon: null,
      headerLabel: 'Test',
    })

    assert.equal(typeof result.renderPage, 'function')
    assert.ok(result.Layout)
  })

  it('accepts nav groups with mixed iframeNav settings', () => {
    type TestId = 'frame' | 'document'

    let result = createSidebarLayout<TestId>({
      frameTarget: 'test-content',
      navGroups: [
        {
          items: [
            { id: 'frame', label: 'Frame Nav', href: '/frame' },
            { id: 'document', label: 'Document Nav', href: '/doc', iframeNav: false },
          ],
        },
      ],
      navIcon: () => null,
      headerIcon: null,
      headerLabel: 'Test',
    })

    assert.equal(typeof result.renderPage, 'function')
  })

  it('accepts sidebarExtras', () => {
    let result = createSidebarLayout({
      frameTarget: 'test-content',
      navGroups: [],
      navIcon: () => null,
      headerIcon: null,
      headerLabel: 'Test',
      sidebarExtras: null,
    })

    assert.equal(typeof result.renderPage, 'function')
    assert.ok(result.Layout)
  })
})

// ---------------------------------------------------------------------------
// Admin layout export consistency
// Verifies that admin-layout.tsx still exports the expected API.
// ---------------------------------------------------------------------------

describe('Admin layout exports', () => {
  it('exports renderAdminPage as a function', () => {
    assert.equal(typeof renderAdminPage, 'function')
  })

  it('exports AdminLayout component', () => {
    assert.ok(AdminLayout, 'AdminLayout should be defined')
  })
})

// ---------------------------------------------------------------------------
// Admin sidebar shell flash banner
// Admin pages render as frame fragments through the sidebar shell (not the
// top-level Layout), so PRG flash messages must render here.
// ---------------------------------------------------------------------------

const ADMIN_USERS_URL = 'https://remix.run' + routes.admin.users.index.href()

describe('Admin sidebar shell — flash messages', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  async function createAdminSessionWith(key: 'error' | 'success', value: string): Promise<string> {
    let result = await pool.query('SELECT id, token_version FROM users WHERE email = $1', [
      'admin@newapp.com',
    ])
    let row = result.rows[0] as { id: number; token_version: number } | undefined
    if (!row) throw new Error('Admin user not found in DB')

    let session = createSession()
    session.set('auth', { userId: row.id, tv: row.token_version ?? 1 })
    session.flash(key, value)
    session.set('_csrf', 'test-csrf-token-for-shell-flash')

    let sid = await sessionStorage.save(session)
    if (!sid) throw new Error('sessionStorage.save returned null')
    let cookieHeader = await serializeSessionCookie(sid)
    return cookieHeader.split(';')[0]!
  }

  it('renders error flash banner in the admin sidebar shell', async () => {
    let cookie = await createAdminSessionWith('error', 'Shell error banner message')

    let response = await router.fetch(ADMIN_USERS_URL, {
      headers: { Cookie: cookie, 'X-Remix-Target': 'admin-content' },
    })

    assert.equal(response.status, 200, 'should render the admin fragment')
    let html = await response.text()
    assert.ok(
      html.includes('Shell error banner message'),
      'error flash should render in the admin sidebar shell',
    )
  })

  it('renders success flash banner in the admin sidebar shell', async () => {
    let cookie = await createAdminSessionWith('success', 'Shell success banner message')

    let response = await router.fetch(ADMIN_USERS_URL, {
      headers: { Cookie: cookie, 'X-Remix-Target': 'admin-content' },
    })

    assert.equal(response.status, 200, 'should render the admin fragment')
    let html = await response.text()
    assert.ok(
      html.includes('Shell success banner message'),
      'success flash should render in the admin sidebar shell',
    )
  })

  it('renders a full-document flash exactly once with the blocking shell', async () => {
    let cookie = await createAdminSessionWith('success', 'Full document flash message')

    let response = await router.fetch(ADMIN_USERS_URL, { headers: { Cookie: cookie } })
    assert.equal(response.status, 200, 'full-document GET should render')
    let html = await response.text()
    let occurrences = html.split('Full document flash message').length - 1
    assert.equal(
      occurrences,
      1,
      'the document Layout and the inlined shell fragment must not both render the flash',
    )
  })

  it('does not repeat the document flash in the fragment the renderer inlines', async () => {
    let cookie = await createAdminSessionWith('success', 'Inlined fragment flash message')

    // The exact header set the renderer adds to the internal subrequest it
    // makes for a blocking <Frame> (see @remix-run/render-middleware). The
    // inlined HTML becomes part of the document, whose Layout surfaces the
    // flash, so the fragment must not render it a second time.
    let response = await router.fetch(ADMIN_USERS_URL, {
      headers: {
        Cookie: cookie,
        'X-Remix-Frame': 'true',
        'X-Remix-Target': 'admin-content',
        'X-Remix-Top-Frame-Src': ADMIN_USERS_URL,
      },
    })
    assert.equal(response.status, 200, 'the internal frame subrequest should render')
    let html = await response.text()
    assert.ok(
      !html.includes('Inlined fragment flash message'),
      'an inlined fragment belongs to the enclosing document and must not repeat its flash',
    )
  })

  it('renders the flash exactly once when a POST re-renders the shell inline', async () => {
    let cookie = await createAdminSessionWith('success', 'POST re-render flash message')

    let body = new URLSearchParams({
      name: '',
      email: `probe-${Date.now()}@example.com`,
      role: 'customer',
      password: 'testpass123!',
      _csrf: 'test-csrf-token-for-shell-flash',
    })
    let response = await router.fetch(ADMIN_USERS_URL, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    })
    assert.equal(response.status, 400, 'the validation error should re-render the page')
    let html = await response.text()
    let occurrences = html.split('POST re-render flash message').length - 1
    assert.equal(
      occurrences,
      1,
      'a POST that renders the document inline must not also let the shell render the flash',
    )
  })

  it('opts full-document navigations into View Transitions and names persistent chrome', async () => {
    let cookie = await createAdminSessionWith('success', 'View transition probe')

    let response = await router.fetch(ADMIN_USERS_URL, { headers: { Cookie: cookie } })
    assert.equal(response.status, 200, 'full-document GET should render')
    let html = await response.text()

    assert.ok(
      /@media \(prefers-reduced-motion: no-preference\)\s*{\s*@view-transition\s*{\s*navigation:\s*auto;?\s*}/.test(
        html,
      ),
      'the shell must opt in to cross-document transitions only without reduced motion',
    )
    assert.ok(
      /view-transition-name:\s*app-header/.test(html),
      'the header must keep a stable view-transition-name across documents',
    )
    assert.ok(
      /view-transition-name:\s*app-sidebar/.test(html),
      'the sidebar must keep a stable view-transition-name across documents',
    )
    assert.ok(
      /html\[data-frame-transition\]::view-transition-old\(root\)/.test(html) &&
        /html\[data-frame-transition\]::view-transition-new\(root\)/.test(html),
      'the scoped frame transition must hide the root snapshots only while its gate is set',
    )
    assert.ok(
      html.includes('data-frame-transition-page="content"'),
      'the admin page content section must be nameable for page-level transitions',
    )
    assert.ok(
      /@keyframes app-frame-page-fade-out/.test(html) &&
        /@keyframes app-frame-page-fade-in/.test(html) &&
        /::view-transition-old\(app-page-content\)/.test(html) &&
        /::view-transition-new\(app-page-content\)/.test(html),
      'the page-level frame transition must use the sequential fade keyframes',
    )
  })
})

// ---------------------------------------------------------------------------
// Admin sidebar shell — phone layout
// The shell collapses to a single column at <=768px and exposes a drawer toggle
// instead of letting the fixed sidebar squeeze the page content.
// ---------------------------------------------------------------------------

describe('Admin sidebar shell — responsive layout', () => {
  let cookie: string

  before(async () => {
    await initializeAppDatabase()
    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    if (!auth?.cookie) throw new Error('Failed to create admin session')
    cookie = auth.cookie
  })

  it('renders a phone-only sidebar toggle that controls the sidebar', async () => {
    let response = await router.fetch(ADMIN_USERS_URL, {
      headers: { Cookie: cookie, 'X-Remix-Target': 'admin-content' },
    })

    assert.equal(response.status, 200, 'should render the admin fragment')
    let html = await response.text()
    assert.ok(html.includes('id="sidebar-shell-nav"'), 'sidebar should have a stable id')
    assert.ok(html.includes('id="sidebar-shell-toggle"'), 'phone toggle should render')
    assert.ok(
      html.includes('aria-controls="sidebar-shell-nav"'),
      'toggle should control the sidebar',
    )
    assert.ok(html.includes('Bereiche'), 'toggle should be labelled')
    assert.ok(html.includes('is-open'), 'sidebar drawer open rule should be in the stylesheet')
  })
})
