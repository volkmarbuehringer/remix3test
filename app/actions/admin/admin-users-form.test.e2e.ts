import { before, describe, it, type TestContext } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'
import { initializeAppDatabase } from '../../db.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'
import { routes } from '../../routes.ts'

// Admin Users create/edit panel shared schema coverage: live browser
// validation after real clientEntry hydration, plus the no-JS-equivalent
// server 400 re-render restoring values/errors without echoing the password.

async function openUsersPage(t: TestContext, url: string) {
  let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
  assert.ok(auth?.cookie, 'admin session must be created')

  let server = await createTestServer((request) => router.fetch(request))
  let page = await t.serve(server)
  await page
    .context()
    .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

  let pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))

  await page.goto(url)
  return { page, pageErrors }
}

describe('admin users: shared create/edit form hydration', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('validates via form.Context after the edit panel hydrates', async (t) => {
    let { page, pageErrors } = await openUsersPage(
      t,
      `${routes.admin.users.index.href()}?editing=1`,
    )
    await page
      .locator('[data-admin-user-form-ready]')
      .waitFor({ state: 'attached', timeout: 15_000 })

    let email = page.locator('input[name="email"]')
    await email.fill('not-an-email')
    await email.blur()

    await page.waitForFunction(() => {
      let control = document.querySelector('input[name="email"]')
      return control?.getAttribute('aria-invalid') === 'true'
    })
    await page
      .getByRole('alert')
      .filter({ hasText: 'Bitte eine gültige E-Mail-Adresse eingeben.' })
      .waitFor()
    assert.equal(await email.inputValue(), 'not-an-email')

    await email.fill('admin@newapp.com')
    await page.waitForFunction(() => {
      let control = document.querySelector('input[name="email"]')
      return control?.getAttribute('aria-invalid') !== 'true'
    })
    assert.deepEqual(pageErrors, [])
  })

  it('resets the edit form when switching to another user with the panel open', async (t) => {
    let { page, pageErrors } = await openUsersPage(
      t,
      `${routes.admin.users.index.href()}?editing=1`,
    )
    await page
      .locator('[data-admin-user-form-ready]')
      .waitFor({ state: 'attached', timeout: 15_000 })

    let name = page.locator('input[name="name"]')
    let email = page.locator('input[name="email"]')
    await name.fill('Unsaved Draft Name')
    await email.fill('not-an-email')
    await email.blur()
    await page.waitForFunction(
      () => document.querySelector('input[name="email"]')?.getAttribute('aria-invalid') === 'true',
    )

    await page
      .locator('[data-users-table] a[href*="editing=2"]')
      .first()
      .evaluate((link: HTMLAnchorElement) => link.click())
    await page.getByRole('button', { name: 'Verwerfen' }).click()
    await page.waitForURL((url) => url.searchParams.get('editing') === '2', { timeout: 15_000 })
    await page.waitForFunction(
      () => {
        let control = document.querySelector<HTMLInputElement>('input[name="name"]')
        return control?.value === 'John Doe'
      },
      undefined,
      { timeout: 15_000 },
    )

    assert.equal(
      await name.inputValue(),
      'John Doe',
      'the opened record must not inherit the previous record draft',
    )
    assert.equal(await email.inputValue(), 'user@newapp.com')
    assert.equal(await email.getAttribute('aria-invalid'), null, 'validation state must reset')
    assert.deepEqual(pageErrors, [])
  })

  it('re-renders the create panel after server validation without echoing the password', async (t) => {
    let { page, pageErrors } = await openUsersPage(
      t,
      `${routes.admin.users.index.href()}?creating=true`,
    )
    await page
      .locator('[data-admin-user-form-ready]')
      .waitFor({ state: 'attached', timeout: 15_000 })

    await page.locator('input[name="name"]').fill('E2E Duplicate User')
    await page.locator('input[name="email"]').fill('admin@newapp.com')
    await page.locator('input[name="password"]').fill('testpass123!')
    await page.getByRole('button', { name: 'Anlegen' }).click()

    await page
      .getByRole('alert')
      .filter({ hasText: 'E-Mail existiert bereits.' })
      .waitFor({ timeout: 15_000 })
    await page
      .locator('[data-admin-user-form-ready]')
      .waitFor({ state: 'attached', timeout: 15_000 })

    let name = page.locator('input[name="name"]')
    let email = page.locator('input[name="email"]')
    let password = page.locator('input[name="password"]')
    assert.equal(await name.inputValue(), 'E2E Duplicate User')
    assert.equal(await email.inputValue(), 'admin@newapp.com')
    assert.equal(await password.inputValue(), '', 'the submitted password must not be restored')
    assert.ok(!(await page.content()).includes('testpass123!'))
    assert.equal(await email.getAttribute('aria-invalid'), 'true')

    let errorId = (await email.getAttribute('aria-describedby'))?.split(' ').at(-1)
    assert.ok(errorId, 'the invalid email should reference its error element')
    assert.equal(await page.locator(`#${errorId}`).textContent(), 'E-Mail existiert bereits.')

    await page.getByText('Neuer Benutzer', { exact: true }).waitFor()
    await page.waitForFunction(
      () => document.activeElement?.matches('input[name="email"]'),
      undefined,
      {
        timeout: 15_000,
      },
    )
    assert.deepEqual(pageErrors, [])
  })
})
