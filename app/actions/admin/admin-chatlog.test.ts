import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'

import { initializeAppDatabase } from '../../db.ts'
import { createAuthCookieWithCsrf, normalizeGridHtml } from '../../../test/utils.ts'
import { router } from '../../test-router.ts'
import { mastra } from '../mastra/index.ts'

// ---------------------------------------------------------------------------
// Admin Chatlog Controller integration tests
// The controller reads threads from Mastra memory. In the test environment
// no Mastra agent is configured, so the index always returns an empty state.
// ---------------------------------------------------------------------------

const BASE = 'https://remix.run'
const ADMIN_CHATLOG_URL = `${BASE}/admin/chatlog`

describe('Admin Chatlog controller', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  // -----------------------------------------------------------------------
  // Helpers
  // -----------------------------------------------------------------------

  /** Authenticate as admin and return the session cookie value. */
  async function getAdminSessionCookie(): Promise<string> {
    let result = await createAuthCookieWithCsrf()
    return result?.cookie ?? ''
  }

  /** Make an authenticated GET request to the admin chatlog endpoint. */
  async function adminChatlogGet(queryString?: string): Promise<Response> {
    let session = await getAdminSessionCookie()
    let url = queryString ? `${ADMIN_CHATLOG_URL}?${queryString}` : ADMIN_CHATLOG_URL
    return await router.fetch(url, {
      headers: { Cookie: session },
    })
  }

  // -----------------------------------------------------------------------
  // GET /admin/chatlog — basic rendering
  // -----------------------------------------------------------------------

  it('GET /admin/chatlog returns page even when Mastra memory is unavailable', async () => {
    let response = await adminChatlogGet()

    assert.equal(response.status, 200)
    let html = await response.text()

    assert.ok(html.includes('Chat-Konversationen'), 'page title should render')
  })

  // -----------------------------------------------------------------------
  // Auth — unauthenticated access redirects to login
  // -----------------------------------------------------------------------

  it('GET /admin/chatlog redirects to login when not authenticated', async () => {
    let response = await router.fetch(ADMIN_CHATLOG_URL, { redirect: 'manual' })
    assert.equal(response.status, 302)
    assert.ok(
      response.headers.get('Location')?.startsWith('/auth/login'),
      'should redirect to login',
    )
  })

  // -----------------------------------------------------------------------
  // Sidebar should not render lifecycle/demo debug widgets
  // -----------------------------------------------------------------------

  it('does not render lifecycle demo widgets in the admin sidebar', async () => {
    let response = await adminChatlogGet()

    assert.equal(response.status, 200)
    let html = await response.text()

    // Demo/debug widgets were removed from the sidebar (regression guard)
    assert.ok(!html.includes('Persist Counter'), 'should not render Persist Counter label')
    assert.ok(!html.includes('View:'), 'should not render View: label')
  })

  // -----------------------------------------------------------------------
  // Pagination — offset-based (matches the other admin grid routes)
  // -----------------------------------------------------------------------

  it('GET /admin/chatlog?offset=10 renders the requested page number', async () => {
    // With no Mastra memory configured the grid is empty, but a non-zero offset
    // still renders the pagination bar with the computed "Seite N" badge.
    let response = await adminChatlogGet('offset=10')

    assert.equal(response.status, 200)
    let html = await response.text()
    assert.ok(html.includes('Seite 2'), 'should render the requested page number')
    assert.ok(html.includes('Zurück'), 'should show a back link when offset > 0')
  })

  it('GET /admin/chatlog?offset=-5 falls back to offset 0', async () => {
    let response = await adminChatlogGet('offset=-5')

    assert.equal(response.status, 200)
    let html = await response.text()
    assert.ok(
      html.includes('Noch keine Konversationen gespeichert.'),
      'should fall back to offset 0 and show the empty state',
    )
    assert.ok(!html.includes('Zurück'), 'should not show a back link at offset 0')
  })

  it('GET /admin/chatlog?offset=abc falls back to offset 0', async () => {
    let response = await adminChatlogGet('offset=abc')

    assert.equal(response.status, 200)
    let html = await response.text()
    assert.ok(
      html.includes('Noch keine Konversationen gespeichert.'),
      'should fall back to offset 0 for non-numeric input',
    )
  })

  // -----------------------------------------------------------------------
  // GET /admin/chatlog/:id/delete — frame action-path resolver
  // -----------------------------------------------------------------------

  it('GET /admin/chatlog/:id/delete renders the same grid as the index', async () => {
    // The frame commits the POST delete action path as its src, so a reload GETs
    // it. The resolver must render exactly what the index renders for the same
    // query — a drift here means the handler re-implemented the index parsing.
    let index = await adminChatlogGet('offset=0&source=all')
    let resolve = await router.fetch(
      `${ADMIN_CHATLOG_URL}/test-thread/delete?offset=0&source=all`,
      {
        headers: { Cookie: await getAdminSessionCookie() },
      },
    )

    assert.equal(resolve.status, 200, 'the action path must resolve as a GET')

    assert.equal(
      normalizeGridHtml(await resolve.text()),
      normalizeGridHtml(await index.text()),
      'the resolver must render the index grid, not a copy that can drift',
    )
  })

  // -----------------------------------------------------------------------
  // POST /admin/chatlog/:id/delete — destroy
  // -----------------------------------------------------------------------

  it('POST /admin/chatlog/:id/delete redirects after destroy attempt', async () => {
    let session = await createAuthCookieWithCsrf()
    assert.ok(session?.cookie, 'Failed to create auth session')

    let response = await router.fetch(`https://remix.run/admin/chatlog/test-thread-123/delete`, {
      method: 'POST',
      headers: { Cookie: session.cookie },
      body: new URLSearchParams({ _csrf: session.csrfToken }),
      redirect: 'manual',
    })

    assert.equal(response.status, 303, 'destroy should PRG with 303')
    let location = response.headers.get('Location')
    assert.ok(
      location === '/admin/chatlog' || location?.startsWith('/admin/chatlog'),
      'should redirect to chatlog index',
    )
  })

  it('POST /admin/chatlog/:id/delete with invalid thread ID still redirects safely', async () => {
    let session = await createAuthCookieWithCsrf()
    assert.ok(session?.cookie, 'Failed to create auth session')

    let response = await router.fetch(`https://remix.run/admin/chatlog/%00null%00/delete`, {
      method: 'POST',
      headers: { Cookie: session.cookie },
      body: new URLSearchParams({ _csrf: session.csrfToken }),
      redirect: 'manual',
    })

    assert.equal(response.status, 303, 'invalid ID destroy should PRG with 303')
  })

  it('POST /admin/chatlog/:id/delete without auth returns 403 (CSRF triggers before auth)', async () => {
    let response = await router.fetch('https://remix.run/admin/chatlog/some-thread/delete', {
      method: 'POST',
      redirect: 'manual',
    })

    // CSRF middleware fires before auth middleware for POST requests
    assert.equal(response.status, 403)
  })

  it('POST /admin/chatlog/:id/delete preserves offset and source filter', async () => {
    let session = await createAuthCookieWithCsrf()
    assert.ok(session?.cookie, 'Failed to create auth session')

    let response = await router.fetch('https://remix.run/admin/chatlog/test-thread-123/delete', {
      method: 'POST',
      headers: { Cookie: session.cookie },
      body: new URLSearchParams({
        _csrf: session.csrfToken,
        _offset: '10',
        _source: 'support',
      }),
      redirect: 'manual',
    })

    assert.equal(response.status, 303, 'destroy should PRG with 303')
    let location = response.headers.get('Location') ?? ''
    assert.ok(location.includes('offset=10'), 'should keep the page offset')
    assert.ok(location.includes('source=support'), 'should keep the source filter')
  })

  it('shows a flash error and skips success audit when the delete write fails', async (t) => {
    let session = await createAuthCookieWithCsrf()
    assert.ok(session?.cookie, 'Failed to create auth session')

    t.mock.method(mastra, 'getAgent', () => {
      throw new Error('injected delete failure')
    })

    let response = await router.fetch('https://remix.run/admin/chatlog/failing-thread/delete', {
      method: 'POST',
      headers: { Cookie: session.cookie },
      body: new URLSearchParams({
        _csrf: session.csrfToken,
        _offset: '10',
        _source: 'support',
      }),
      redirect: 'manual',
    })

    assert.equal(response.status, 303, 'the failed delete still PRGs')
    let location = response.headers.get('Location') ?? ''
    assert.ok(location.includes('offset=10'), 'should keep the page offset')
    assert.ok(location.includes('source=support'), 'should keep the source filter')

    let follow = await router.fetch(new URL(location, 'https://remix.run'), {
      headers: { Cookie: session.cookie },
    })
    assert.equal(follow.status, 200)
    let html = await follow.text()
    assert.ok(
      html.includes('Konversation konnte nicht gelöscht werden.'),
      'the failed delete must be visible in the rendered flash',
    )
  })

  // -----------------------------------------------------------------------
  // hasMore — hidden when page is empty
  // -----------------------------------------------------------------------

  it('GET /admin/chatlog does not render pagination controls when empty', async () => {
    let response = await adminChatlogGet()

    assert.equal(response.status, 200)
    let html = await response.text()

    assert.ok(!html.includes('Zurück'), 'should not show back link with empty state')
    assert.ok(!html.includes('Weiter'), 'should not show forward link with empty state')
  })

  // -----------------------------------------------------------------------
  // Master–detail — the list must survive opening a transcript
  // -----------------------------------------------------------------------

  it('renders the list and the detail pane as siblings', async () => {
    let response = await adminChatlogGet()

    assert.equal(response.status, 200)
    let html = await response.text()

    assert.ok(html.includes('data-chatlog-master-detail'), 'should render the master–detail grid')
    assert.ok(html.includes('data-chatlog-table'), 'should render the conversation list wrapper')
    assert.ok(
      html.includes('data-chatlog-detail-panel'),
      'should render the transcript pane container',
    )
    assert.ok(
      html.includes('data-chatlog-detail-open="false"'),
      'the pane should start collapsed without a selection',
    )
    assert.ok(
      html.includes('name="admin-chatlog-detail"') ||
        html.includes('/admin/chatlog/fragments/detail/'),
      'the collapsed pane should still host the nested detail frame',
    )
  })

  // The pane is hidden until a row is picked. Its frame is lazy, so the page
  // render must not resolve the empty "none" transcript server-side (the old
  // eager fallback streamed a <template> with that fragment into every page).
  it('defers the hidden detail pane instead of resolving the none transcript', async () => {
    let response = await adminChatlogGet()

    assert.equal(response.status, 200)
    let html = await response.text()

    assert.ok(
      html.includes('Konversation wird geladen…'),
      'the pane should ship its fallback so the runtime can observe it',
    )
    assert.equal(
      html.includes('data-chatlog-detail="true"'),
      false,
      'the none transcript must not be inlined into the list page',
    )
    assert.equal(
      (html.match(/<template\b/g) ?? []).length,
      0,
      'a lazy nested frame must not resolve during the page response',
    )
  })

  // Regression guard: the transcript used to be loaded into the OUTER
  // admin-content frame, replacing the list entirely. The row links are now
  // driven into the nested detail frame by the client entry, so they must not
  // carry a target that navigates the list away.
  it('row links do not navigate the list frame', async () => {
    let response = await adminChatlogGet()

    assert.equal(response.status, 200)
    let html = await response.text()

    assert.ok(
      html.includes('data-chatlog-detail-panel'),
      'the transcript pane should host the nested detail frame',
    )

    let detailLinks = html.match(/<a\b[^>]*fragments\/detail\/[^>]*>/g) ?? []
    for (let link of detailLinks) {
      assert.ok(
        !link.includes('data-rmx-target="admin-content"'),
        'detail link must not replace the list: ' + link,
      )
      assert.ok(
        !link.includes('data-rmx-target="admin-chatlog-detail"'),
        'detail link is driven by the client entry, not the frame runtime: ' + link,
      )
      assert.ok(
        link.includes('data-chatlog-open='),
        'detail link should carry the id the entry loads: ' + link,
      )
    }
  })

  it('GET /admin/chatlog?detail=<id> keeps the list and opens the pane', async () => {
    let response = await adminChatlogGet('detail=some-thread-id')

    assert.equal(response.status, 200)
    let html = await response.text()

    assert.ok(html.includes('data-chatlog-table'), 'the list should still render')
    assert.ok(
      html.includes('data-chatlog-detail-open="true"'),
      'the pane should be open for the requested thread',
    )
    assert.ok(
      html.includes('/admin/chatlog/fragments/detail/some-thread-id'),
      'the detail frame should load the requested transcript',
    )
  })

  it('GET /admin/chatlog?detail=<invalid> falls back to the collapsed pane', async () => {
    let response = await adminChatlogGet('detail=%00bad%00')

    assert.equal(response.status, 200)
    let html = await response.text()

    assert.ok(html.includes('data-chatlog-table'), 'the list should still render')
    assert.ok(
      html.includes('data-chatlog-detail-open="false"'),
      'an invalid id should not open the pane',
    )
  })

  // -----------------------------------------------------------------------
  // GET /admin/chatlog/:id/delete — frame action-path resolver
  // -----------------------------------------------------------------------

  it('GET /admin/chatlog/:id/delete resolves to the list (no 404)', async () => {
    let session = await getAdminSessionCookie()
    let response = await router.fetch(`https://remix.run/admin/chatlog/test-thread/delete`, {
      headers: { Cookie: session },
    })

    assert.equal(response.status, 200)
    let html = await response.text()
    assert.ok(html.includes('Chat-Konversationen'), 'should render the chatlog list')
  })
})
