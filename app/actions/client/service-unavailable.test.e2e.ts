import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'
import { routes } from '../../routes.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'
import { initializeAppDatabase } from '../../db.ts'

// ---------------------------------------------------------------------------
// /admin/clients-service — unavailable Go webservice.
//
// Frame navigation must render the page's inline error state directly. A 5xx
// frame response is classified as a generic reload card by the client resolver
// (app/assets/frame-response.browser.tsx), which previously forced a reload
// before the user could see "Der Client-Service ist derzeit nicht erreichbar."
// ---------------------------------------------------------------------------

describe('service-backed clients: unavailable webservice', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('renders the service error inline after a frame navigation without reloading', async (t) => {
    let previousUrl = process.env.CLIENT_SERVICE_URL
    process.env.CLIENT_SERVICE_URL = 'http://127.0.0.1:1'

    try {
      let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
      assert.ok(auth?.cookie, 'admin session must be created')

      let server = await createTestServer((request) => router.fetch(request))
      let page = await t.serve(server)
      await page
        .context()
        .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

      let loads = 0
      let pageErrors: string[] = []
      page.on('load', () => {
        loads++
      })
      page.on('pageerror', (error) => {
        pageErrors.push(error.message)
      })

      let hydrated = page.waitForResponse(
        (response) => response.url().includes('/notifications/unread-count'),
        { timeout: 15_000 },
      )
      await page.goto(routes.admin.index.href())
      await hydrated

      let navLink = page.getByRole('link', { name: 'Client-Test (Service)' }).first()
      await navLink.waitFor({ timeout: 15_000 })

      let frameResponse = page.waitForResponse(
        (response) => {
          let request = response.request()
          let url = new URL(response.url())
          return (
            request.method() === 'GET' &&
            request.headers()['x-remix-frame'] === 'true' &&
            url.pathname === routes.admin.clientsService.index.href()
          )
        },
        { timeout: 15_000 },
      )
      await navLink.click()
      let response = await frameResponse

      assert.equal(response.status(), 200, 'the error state must render as a frame fragment')
      await page.waitForURL((url) => url.pathname === routes.admin.clientsService.index.href(), {
        timeout: 15_000,
      })

      let errorBanner = page.getByRole('alert').filter({
        hasText: 'Der Client-Service ist derzeit nicht erreichbar.',
      })
      await errorBanner.waitFor({ timeout: 15_000 })
      await page.getByRole('heading', { name: 'Client-Test (Service)' }).waitFor()

      assert.equal(
        await page.getByText('Reload required', { exact: true }).count(),
        0,
        'the generic frame crash card must not replace the inline service error',
      )
      assert.equal(loads, 1, 'the navigation must stay inside the admin-content frame')
      assert.deepEqual(pageErrors, [])
    } finally {
      if (previousUrl === undefined) delete process.env.CLIENT_SERVICE_URL
      else process.env.CLIENT_SERVICE_URL = previousUrl
    }
  })
})
