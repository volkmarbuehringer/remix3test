import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'
import { initializeAppDatabase } from '../../db.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'
import { routes } from '../../routes.ts'

// ---------------------------------------------------------------------------
// Admin users filter autocomplete — frame-targeted GET end-to-end.
//
// The field is still a plain GET form control: picking a suggestion fills
// `name="filter"` and submits the form once. The users grid lives inside the
// admin-content frame, so the resulting navigation must be a frame GET (not a
// document load), and the URL/search state must update like a typed search.
// ---------------------------------------------------------------------------

describe('admin users: filter autocomplete', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('selecting a suggestion submits the frame GET once with filter=<value>', async (t) => {
    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

    await page.goto(routes.admin.users.index.href())
    let input = page.locator('input[name="filter"][role="combobox"]')
    await input.waitFor({ timeout: 15_000 })

    await input.click()
    await input.fill('admin')

    let emailOption = page.getByRole('option', { name: 'admin@newapp.com', exact: true })
    await emailOption.waitFor({ timeout: 15_000 })

    let frameRequest = page.waitForResponse((response) => {
      let url = new URL(response.url())
      return (
        response.request().headers()['x-remix-frame'] === 'true' &&
        url.pathname === routes.admin.users.index.href() &&
        url.searchParams.get('filter') === 'admin@newapp.com'
      )
    })
    await emailOption.click()
    let response = await frameRequest
    assert.equal(response.status(), 200, 'the filtered users grid must answer HTML')

    await page.waitForURL((url) => url.searchParams.get('filter') === 'admin@newapp.com', {
      timeout: 15_000,
    })
    let reloaded = page.locator('input[name="filter"][role="combobox"]')
    await reloaded.waitFor({ timeout: 15_000 })
    assert.equal(
      await reloaded.inputValue(),
      'admin@newapp.com',
      'the surviving filter field must show the chosen suggestion',
    )
  })
})
