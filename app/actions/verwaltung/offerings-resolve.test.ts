import { describe, it, before, after } from 'remix/test'
import * as assert from 'remix/assert'

import { router } from '../../test-router.ts'
import { frames } from '../../routes.ts'
import { BASE, setupTestEnvironment, teardownTestEnvironment } from './controller.test-utils.ts'

const ADMIN_OFFERINGS_URL = `${BASE}/verwaltung/offerings`
/** `redirect()` emits a relative Location; compare against the path, not the absolute URL. */
const ADMIN_OFFERINGS_PATH = '/verwaltung/offerings'

// The frame runtime commits a frame-targeted form's action path as the frame's
// `src`, so a reload (or the SSE invalidate reload) GETs the mutation path. Each
// mutation therefore has a GET twin — `show` for the PUT/DELETE row actions and
// `configResolve`/`weekResolve` for the two panel POSTs — and a missing twin
// shows up as a 404 here. app/route-contract.test.ts enforces the same
// invariant statically; these tests prove the twins actually resolve and are not
// shadowed by the `/:id` route.
describe('verwaltung offerings frame action-path resolvers', () => {
  let adminCookie: string
  let resourceId: number
  let resource2Id: number

  before(async () => {
    let env = await setupTestEnvironment()
    adminCookie = env.adminCookie
    resourceId = env.resourceId
    resource2Id = env.resource2Id
  })

  after(async () => {
    await teardownTestEnvironment(resourceId, resource2Id, [])
  })

  it('sends GET /:id (the PUT/DELETE action path) to the grid edit panel', async () => {
    let response = await router.fetch(`${ADMIN_OFFERINGS_URL}/${resourceId}`, {
      headers: { Cookie: adminCookie },
    })

    assert.equal(response.status, 303, 'the row-action path must resolve as a GET redirect')
    assert.equal(
      response.headers.get('Location'),
      `${ADMIN_OFFERINGS_PATH}?editing=${resourceId}`,
      'a reload of the row-action path should open that row in the grid',
    )
  })

  it('sends an invalid GET /:id back to the plain grid', async () => {
    let response = await router.fetch(`${ADMIN_OFFERINGS_URL}/not-an-id`, {
      headers: { Cookie: adminCookie },
    })

    assert.equal(response.status, 303)
    assert.equal(response.headers.get('Location'), ADMIN_OFFERINGS_PATH)
  })

  it('follows the resolver redirect for an in-frame reload', async () => {
    // The production path: frameRedirects() re-fetches a same-section redirect as
    // a fragment GET, so the frame receives the grid instead of a bare 303.
    let response = await router.fetch(`${ADMIN_OFFERINGS_URL}/${resourceId}`, {
      headers: {
        Cookie: adminCookie,
        'X-Remix-Frame': 'true',
        'X-Remix-Target': frames.adminContent,
      },
    })

    assert.equal(response.status, 200, 'the frame must receive the followed grid, not a 303')
    let html = await response.text()
    assert.match(html, /Angebote/)
    assert.doesNotMatch(html, /<html[\s>]/i, 'a frame response must not carry the document shell')
  })

  it('renders the grid for GET /config (the configSave action path)', async () => {
    let response = await router.fetch(`${ADMIN_OFFERINGS_URL}/config`, {
      headers: { Cookie: adminCookie },
    })

    assert.equal(response.status, 200, '/config must not 404 or be swallowed by the /:id route')
    let html = await response.text()
    assert.match(html, /Angebote/, 'the resolver renders the offerings grid')
  })

  it('renders the grid for GET /week (the weekGenerate action path)', async () => {
    let response = await router.fetch(`${ADMIN_OFFERINGS_URL}/week`, {
      headers: { Cookie: adminCookie },
    })

    assert.equal(response.status, 200, '/week must not 404 or be swallowed by the /:id route')
    let html = await response.text()
    assert.match(html, /Angebote/, 'the resolver renders the offerings grid')
  })
})
