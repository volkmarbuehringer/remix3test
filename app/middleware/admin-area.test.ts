import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { routes } from '../routes.ts'
import { router } from '../test-router.ts'
import {
  CUSTOMER_ACCESS_PREFIXES,
  SELF_AUTHENTICATING_PREFIXES,
  isAdminAreaPath,
  isCustomerAccessPath,
  isSelfAuthenticatingPath,
} from './admin-area.ts'
import { createAuthCookieWithCsrf, createAuthCookieWithCsrfForUser } from '../../test/utils.ts'

const BASE = 'https://remix.run'

type RouteNode = Record<string, unknown>

/**
 * Collect route patterns from a route map. `href()` needs concrete params for
 * dynamic routes, but the pattern source is enough to check the URL prefix.
 */
function collectPatterns(node: RouteNode, out: string[] = []): string[] {
  for (let value of Object.values(node)) {
    if (value == null || typeof value !== 'object') continue
    let pattern = (value as { pattern?: { source?: unknown } }).pattern
    if (typeof pattern?.source === 'string') {
      out.push(pattern.source)
    } else {
      collectPatterns(value as RouteNode, out)
    }
  }
  return out
}

async function get(path: string, cookie?: string): Promise<Response> {
  return router.fetch(`${BASE}${path}`, {
    headers: cookie ? { Cookie: cookie } : {},
  })
}

describe('admin area boundary', () => {
  it('covers every admin and verwaltung route leaf by URL prefix', () => {
    let adminHrefs = collectPatterns(routes.admin as unknown as RouteNode)
    let verwaltungHrefs = collectPatterns(routes.verwaltung as unknown as RouteNode)

    assert.ok(adminHrefs.length > 20, `expected admin leaves, got ${adminHrefs.length}`)
    assert.ok(
      verwaltungHrefs.length > 10,
      `expected verwaltung leaves, got ${verwaltungHrefs.length}`,
    )
    for (let href of adminHrefs) {
      assert.ok(href.startsWith('/admin'), `${href} must stay below /admin to be guarded`)
    }
    for (let href of verwaltungHrefs) {
      assert.ok(href.startsWith('/verwaltung'), `${href} must stay below /verwaltung to be guarded`)
    }
  })

  it('keeps the customer exception narrow and inside the admin prefix', () => {
    assert.deepEqual(CUSTOMER_ACCESS_PREFIXES, [routes.admin.uploads.index.href()])
    for (let prefix of CUSTOMER_ACCESS_PREFIXES) {
      assert.ok(isAdminAreaPath(prefix), `${prefix} must be inside the admin surface`)
      assert.ok(isCustomerAccessPath(prefix), `${prefix} must be recognized as the exception`)
    }
    // The exception is a prefix, not a wildcard: a sibling page is still guarded.
    assert.equal(isCustomerAccessPath('/admin/users'), false)
    assert.equal(isCustomerAccessPath('/admin/uploads-other'), false)
    assert.deepEqual(SELF_AUTHENTICATING_PREFIXES, [
      routes.admin.webhookRequests.events.index.href(),
    ])
    assert.equal(isSelfAuthenticatingPath(routes.admin.webhookRequests.events.index.href()), true)
  })

  it('redirects an unauthenticated request to login', async () => {
    let response = await get('/admin/users')

    assert.equal(response.status, 302)
    assert.match(response.headers.get('Location') ?? '', /^\/auth\/login/)
    assert.match(response.headers.get('Location') ?? '', /returnTo=%2Fadmin%2Fusers/)
  })

  it('returns 403 to an authenticated customer', async () => {
    let auth = await createAuthCookieWithCsrfForUser('user@newapp.com')
    assert.ok(auth, 'the seeded customer must exist')

    let users = await get('/admin/users', auth.cookie)
    assert.equal(users.status, 403)
    let usersHtml = await users.text()
    assert.ok(usersHtml.includes('403'), 'the 403 document renders the forbidden page')
    assert.match(usersHtml, /^<!DOCTYPE html>/i, 'a browser navigation gets a document')
    assert.ok(usersHtml.includes('<html'), 'the forbidden page uses the shared document shell')
    assert.ok(usersHtml.includes('data-rmx-import-map'), 'the document carries its import map')
    assert.ok(usersHtml.includes('data-rmx-theme'), 'the document carries the app theme tokens')
    assert.ok(
      usersHtml.includes('/assets/app/assets/entry.'),
      'the document loads the browser entry',
    )

    let verwaltung = await get('/verwaltung', auth.cookie)
    assert.equal(verwaltung.status, 403)

    let dashboard = await get('/admin', auth.cookie)
    assert.equal(dashboard.status, 403)
  })

  it('keeps the 403 response a fragment for a frame request', async () => {
    let auth = await createAuthCookieWithCsrfForUser('user@newapp.com')
    assert.ok(auth, 'the seeded customer must exist')

    let response = await router.fetch(`${BASE}/admin/users`, {
      headers: {
        Cookie: auth.cookie,
        'X-Remix-Frame': 'true',
        'X-Remix-Target': 'admin-content',
      },
    })
    assert.equal(response.status, 403)
    let html = await response.text()
    assert.ok(html.includes('403'), 'the frame gets the forbidden panel')
    assert.ok(!html.includes('<html'), 'a frame 403 must not receive the document shell')
    assert.ok(!html.includes('data-rmx-import-map'), 'a frame 403 must not carry an import map')
  })

  it('still serves the owner-scoped uploads page to a customer', async () => {
    let auth = await createAuthCookieWithCsrfForUser('user@newapp.com')
    assert.ok(auth, 'the seeded customer must exist')

    let response = await get('/admin/uploads', auth.cookie)

    assert.equal(response.status, 200)
    let html = await response.text()
    assert.match(html, /Uploads/)
  })

  it('requires auth on the customer uploads page', async () => {
    let response = await get('/admin/uploads')

    assert.equal(response.status, 302)
    assert.match(response.headers.get('Location') ?? '', /^\/auth\/login/)
  })

  it('allows an admin through the boundary', async () => {
    let auth = await createAuthCookieWithCsrf()
    assert.ok(auth, 'the seeded admin must exist')

    let users = await get('/admin/users', auth.cookie)
    assert.equal(users.status, 200)

    let verwaltung = await get('/verwaltung', auth.cookie)
    assert.equal(verwaltung.status, 200)
  })
})
