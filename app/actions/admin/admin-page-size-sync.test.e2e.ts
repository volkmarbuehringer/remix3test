import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'
import { routes } from '../../routes.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'
import { initializeAppDatabase } from '../../db.ts'

// ---------------------------------------------------------------------------
// Page-size control: frame PRG and reset sync.
//
// The control's POST now targets the enclosing frame, so a save/reset reloads
// only that frame. The preset `<select>` and custom `<input>` are reused DOM
// nodes whose live values the reconciler keeps, so after a server reset the
// client must re-apply the server's `data-current-page-size` instead of showing
// the previous override.
// ---------------------------------------------------------------------------

describe('admin page-size control: frame PRG sync', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('saves and resets in-frame, syncing the reused select and custom input', async (t) => {
    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

    await page.goto(routes.admin.users.index.href())
    let select = page.locator('#users-page-size')
    await select.waitFor({ timeout: 15_000 })
    await page.locator('#users-page-size[data-page-size-sync-ready="true"]').waitFor({
      timeout: 15_000,
    })

    let form = page.locator('form[data-current-page-size]')
    let initial = await form.getAttribute('data-current-page-size')
    assert.ok(initial, 'the server should render the current page size')

    let loads = 0
    page.on('load', () => loads++)

    await select.selectOption('25')
    await form.locator('button[type="submit"]').first().click()
    await page.waitForFunction(
      () =>
        document
          .querySelector('form[data-current-page-size]')
          ?.getAttribute('data-current-page-size') === '25',
      undefined,
      { timeout: 15_000 },
    )
    await page.waitForFunction(
      () =>
        (document.querySelector('#users-page-size') as HTMLSelectElement | null)?.value === '25',
      undefined,
      { timeout: 15_000 },
    )

    let reset = form.getByRole('button', { name: 'Standard' })
    await reset.click()
    await page.waitForFunction(
      (expected) =>
        document
          .querySelector('form[data-current-page-size]')
          ?.getAttribute('data-current-page-size') === expected,
      initial,
      { timeout: 15_000 },
    )
    await page.waitForFunction(
      (expected) => {
        let selectElement = document.querySelector<HTMLSelectElement>('#users-page-size')
        let customElement = document.querySelector<HTMLInputElement>('[data-page-size-custom]')
        return selectElement?.value === expected && customElement?.value === ''
      },
      initial,
      { timeout: 15_000 },
    )

    assert.equal(await select.inputValue(), initial, 'the select must show the server default')
    assert.equal(
      await page.locator('[data-page-size-custom]').inputValue(),
      '',
      'a stale custom value must not override the reset preset on the next save',
    )
    assert.equal(loads, 0, 'saving and resetting must stay inside the admin-content frame')
  })
})
