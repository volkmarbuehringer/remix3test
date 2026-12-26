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

describe('admin clients: shared edit/create form hydration', () => {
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

  it('validates via form.Context after the create panel hydrates', async (t) => {
    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

    let pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))

    await page.goto(`${routes.admin.clients.index.href()}?creating=true`)
    await page
      .locator('[data-client-create-form-ready]')
      .waitFor({ state: 'attached', timeout: 15_000 })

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

  it('resets the edit form when switching to another client with the panel open', async (t) => {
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
    await page
      .locator('[data-client-edit-form-ready]')
      .waitFor({ state: 'attached', timeout: 15_000 })

    let name = page.locator('input[name="name"]')
    await name.fill('Unsaved Client Draft')

    let otherRow = page.locator('[data-clients-table] tbody tr[data-row-id]').nth(1)
    let otherId = await otherRow.getAttribute('data-row-id')
    assert.ok(otherId, 'a second client row must exist')
    let expectedName = (await otherRow.locator('td[data-label="Name"]').textContent())?.trim()
    assert.ok(expectedName, 'the other row must expose its name')
    await otherRow
      .locator(`a[href*="editing=${otherId}"]`)
      .first()
      .evaluate((link: HTMLAnchorElement) => link.click())
    await page.waitForURL((url) => url.searchParams.get('editing') === otherId, {
      timeout: 15_000,
    })
    await page.waitForFunction(
      (expected) =>
        document.querySelector<HTMLInputElement>('input[name="name"]')?.value === expected,
      expectedName,
      { timeout: 15_000 },
    )

    assert.equal(
      await name.inputValue(),
      expectedName,
      'the opened client must not inherit the previous client draft',
    )
    assert.deepEqual(pageErrors, [])
  })

  it('keeps the focused client grid inside its column and stacks the panel first on phones', async (t) => {
    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.goto(routes.admin.clients.index.href())
    let firstRow = page.locator('[data-clients-table] tbody tr').first()
    await firstRow.waitFor({ timeout: 15_000 })
    let rowId = await firstRow.getAttribute('data-row-id')
    assert.ok(rowId, 'the seeded client row must have an id')

    await page.goto(`${routes.admin.clients.index.href()}?editing=${rowId}`)
    await page
      .locator('[data-client-edit-form-ready]')
      .waitFor({ state: 'attached', timeout: 15_000 })

    let desktop = await page.evaluate(() => {
      let wrap = document.querySelector<HTMLElement>('[data-clients-table]')!
      let table = wrap.querySelector('table') as HTMLElement
      let labels = [...table.querySelectorAll('tbody tr:first-child td')].map((cell) =>
        cell.getAttribute('data-label'),
      )
      let headers = [...table.querySelectorAll('thead th')]
      let actionsHeader = headers[headers.length - 1]!.getBoundingClientRect()
      let wrapRect = wrap.getBoundingClientRect()
      return {
        overflow: wrap.scrollWidth - wrap.clientWidth,
        labels,
        minWidth: getComputedStyle(table).minWidth,
        actionsInside:
          actionsHeader.width > 0 &&
          actionsHeader.left >= wrapRect.left - 1 &&
          actionsHeader.right <= wrapRect.right + 1,
      }
    })

    assert.ok(
      desktop.overflow <= 1,
      `the focused grid must not scroll horizontally, got ${desktop.overflow}px`,
    )
    assert.deepEqual(desktop.labels, ['Name', 'E-Mail', 'Rolle', 'Status', 'Aktionen'])
    assert.equal(desktop.minWidth, '480px', 'the focused table uses the compact floor')
    assert.ok(desktop.actionsInside, 'the row-action header must stay inside the focused grid')

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`${routes.admin.clients.index.href()}?creating=true`)
    await page.getByText('Neuer Kunde', { exact: true }).waitFor({ timeout: 15_000 })

    let stacked = await page.evaluate(() => {
      let grid = document.querySelector<HTMLElement>('[data-clients-table]')!
      let heading = [...document.querySelectorAll<HTMLElement>('span, div')].find(
        (element) => element.children.length === 0 && element.textContent?.trim() === 'Neuer Kunde',
      )
      let panel = heading?.closest('form')
      return {
        panelTop: panel?.getBoundingClientRect().top ?? null,
        gridTop: grid.getBoundingClientRect().top,
      }
    })

    assert.ok(stacked.panelTop != null, 'the create panel must render')
    assert.ok(
      stacked.panelTop < stacked.gridTop,
      `the opened panel must come before the stacked grid, got ${stacked.panelTop}px vs ${stacked.gridTop}px`,
    )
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
