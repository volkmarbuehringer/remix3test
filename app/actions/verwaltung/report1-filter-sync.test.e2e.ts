import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'
import { routes } from '../../routes.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'
import { initializeAppDatabase } from '../../db.ts'

// ---------------------------------------------------------------------------
// /verwaltung/report1 filter controls after a frame/document navigation.
//
// The filter bar's selects/input are plain server-rendered controls. A frame
// reconciliation reuses those nodes and preserves their live values, so a
// link-driven URL change (for example "Zurücksetzen") must re-apply the
// server's filter state instead of leaving the old filter visible.
// ---------------------------------------------------------------------------

describe('verwaltung report1: filter control sync', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('resets the reused filter controls after the reset link navigates', async (t) => {
    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

    await page.goto(routes.verwaltung.report1.index.href() + '?year=2024&month=1&filter=Admin')
    let form = page.locator('form[data-report1-filters]')
    await form.waitFor({ timeout: 15_000 })
    await page.waitForFunction(
      () => document.querySelector('form[data-report1-filters] input[name="filter"]') !== null,
      undefined,
      { timeout: 15_000 },
    )

    let filterInput = form.locator('input[name="filter"]')
    let yearSelect = form.locator('select[name="year"]')
    let monthSelect = form.locator('select[name="month"]')
    assert.equal(await filterInput.inputValue(), 'Admin')
    assert.equal(await yearSelect.inputValue(), '2024')
    assert.equal(await monthSelect.inputValue(), '1')

    await page.getByRole('link', { name: 'Zurücksetzen', exact: true }).click()
    await page.waitForFunction(
      () =>
        !new URL(location.href).searchParams.get('filter') &&
        !new URL(location.href).searchParams.get('year') &&
        !new URL(location.href).searchParams.get('month'),
      undefined,
      { timeout: 15_000 },
    )

    let expectedYear = String(new Date().getUTCFullYear())
    let expectedMonth = String(new Date().getUTCMonth() + 1)
    await page.waitForFunction(
      ({ year, month }: { year: string; month: string }) => {
        let formElement = document.querySelector<HTMLFormElement>('form[data-report1-filters]')
        if (!formElement) return false
        let yearSelectElement = formElement.querySelector<HTMLSelectElement>('select[name="year"]')
        let monthSelectElement =
          formElement.querySelector<HTMLSelectElement>('select[name="month"]')
        let filterElement = formElement.querySelector<HTMLInputElement>('input[name="filter"]')
        return (
          filterElement?.value === '' &&
          yearSelectElement?.value === year &&
          monthSelectElement?.value === month
        )
      },
      { year: expectedYear, month: expectedMonth },
      { timeout: 15_000 },
    )

    assert.equal(await filterInput.inputValue(), '', 'the filter must reset to the server value')
    assert.equal(await yearSelect.inputValue(), expectedYear, 'year must reset to the server value')
    assert.equal(
      await monthSelect.inputValue(),
      expectedMonth,
      'month must reset to the server value',
    )
  })
})
