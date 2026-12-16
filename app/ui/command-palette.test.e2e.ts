import { before, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../test-router.ts'
import { initializeAppDatabase } from '../db.ts'
import { createAuthCookieWithCsrfForUser } from '../../test/utils.ts'
import { routes } from '../routes.ts'

describe('command palette', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('lazy-loads its dialog on first keyboard intent and filters role-visible routes', async (t) => {
    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

    let dialogRequests: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('command-palette-dialog')) dialogRequests.push(request.url())
    })

    await page.goto(routes.home.href())
    await page.locator('[data-command-palette-ready]').waitFor({ state: 'attached' })
    assert.equal(dialogRequests.length, 0, 'the dialog module must not load before intent')

    await page.keyboard.press('Control+K')
    let dialog = page.locator('[data-command-palette-dialog]')
    await dialog.waitFor({ state: 'visible', timeout: 15_000 })
    assert.ok(dialogRequests.length > 0, 'first intent downloads the lazy dialog module')

    let search = dialog.getByRole('combobox', { name: 'Befehl suchen' })
    await search.waitFor({ state: 'visible' })
    assert.equal(await search.evaluate((input) => input === document.activeElement), true)

    await search.fill('dashboard')
    let dashboard = dialog.getByRole('option', { name: /Dashboard/ })
    await dashboard.waitFor()
    assert.ok(
      (await dialog.getByRole('option').count()) >= 1,
      'the admin palette exposes at least the matching route',
    )

    await page.keyboard.press('Escape')
    await page.waitForFunction(() => {
      let surface = document.querySelector<HTMLElement>('[data-command-palette-dialog]')
      return !surface || getComputedStyle(surface).display === 'none'
    })
  })
})
