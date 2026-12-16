import { before, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'
import { initializeAppDatabase } from '../../db.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'
import { routes } from '../../routes.ts'

// The edit panel's shared schema is exercised directly in the browser suite;
// this e2e covers the real clientEntry hydration path and native form controls
// after a frame/document render.

describe('admin clients: shared edit form hydration', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('validates via form.Context after the edit panel hydrates', async (t) => {
    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

    let pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))

    await page.goto(`${routes.admin.clients.index.href()}?editing=1`)
    let ready = page.locator('[data-client-edit-form-ready]')
    await ready.waitFor({ state: 'attached', timeout: 15_000 })

    let name = page.getByRole('textbox', { name: /^Name/ })
    await name.fill('Ed')
    await name.blur()

    await page.waitForFunction(() => {
      let control = document.querySelector<HTMLInputElement>('input[name="name"]')
      return control?.getAttribute('aria-invalid') === 'true'
    })
    await page
      .getByRole('alert')
      .filter({ hasText: 'Der Name muss mindestens 8 Zeichen' })
      .waitFor()
    assert.equal(await name.inputValue(), 'Ed')

    await name.fill('Valid Client Name')
    await page.waitForFunction(() => {
      let control = document.querySelector<HTMLInputElement>('input[name="name"]')
      return control?.getAttribute('aria-invalid') !== 'true'
    })
    assert.deepEqual(pageErrors, [])
  })

  it('adds the per-row View Transition type when opening and closing the panel', async (t) => {
    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

    let pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))

    await page.goto(routes.admin.clients.index.href())
    await page.locator('[data-command-palette-ready]').waitFor({ state: 'attached' })
    await page.locator('[data-clients-table]').waitFor({ timeout: 15_000 })

    await page.evaluate(() => {
      let scope = window as unknown as { __clientEditTypes?: string[] }
      scope.__clientEditTypes = []
      let original = document.startViewTransition?.bind(document)
      if (!original) return
      document.startViewTransition = (update) => {
        let transition = original(update)
        let types = (transition as unknown as { types?: Set<string> }).types
        if (types) {
          let add = types.add.bind(types)
          types.add = (value: string) => {
            scope.__clientEditTypes?.push(value)
            return add(value)
          }
        }
        return transition
      }
    })

    await page
      .locator('a[href*="editing=1"][aria-label="Bearbeiten"]')
      .first()
      .evaluate((link: HTMLAnchorElement) => link.click())
    await page.waitForURL((url) => url.searchParams.get('editing') === '1', { timeout: 15_000 })
    await page.locator('[data-client-edit-form-ready]').waitFor({ state: 'attached' })

    let supportsTypes = await page.evaluate(() =>
      CSS.supports('selector(:active-view-transition-type(client-edit-1))'),
    )
    if (supportsTypes) {
      await page.waitForFunction(() => {
        let scope = window as unknown as { __clientEditTypes?: string[] }
        return scope.__clientEditTypes?.includes('client-edit-1') === true
      })
    }

    await page.getByRole('link', { name: 'Abbrechen' }).click()
    await page.waitForURL((url) => url.searchParams.get('editing') === null, { timeout: 15_000 })
    await page.locator('[data-client-edit-form-ready]').waitFor({ state: 'detached' })

    if (supportsTypes) {
      await page.waitForFunction(() => {
        let scope = window as unknown as { __clientEditTypes?: string[] }
        return (
          (scope.__clientEditTypes?.filter((type) => type === 'client-edit-1').length ?? 0) >= 2
        )
      })
    }
    assert.deepEqual(pageErrors, [])
  })
})
