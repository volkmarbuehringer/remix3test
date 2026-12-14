import { describe, it, before, afterEach, type TestContext } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'
import { routes } from '../../routes.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'
import { initializeAppDatabase } from '../../db.ts'
import { pool } from '../../../test/pool.ts'

// ---------------------------------------------------------------------------
// /verwaltung/offerings filter autocomplete.
//
// Offerings has no live-search entry: selecting a suggestion is the only submit.
// The GET must keep status, period and sort in the URL and hidden inputs, and
// Escape with the popup open must only dismiss the popup.
// ---------------------------------------------------------------------------

const TOKEN_PREFIX = 'test-ux-offerings-autocomplete-'

describe('verwaltung offerings: filter autocomplete', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  afterEach(async () => {
    await pool.query(
      `DELETE FROM appointoffering WHERE resource_id IN
         (SELECT id FROM resources WHERE name LIKE $1)`,
      [`${TOKEN_PREFIX}%`],
    )
    await pool.query('DELETE FROM resources WHERE name LIKE $1', [`${TOKEN_PREFIX}%`])
  })

  async function seedOffering(name: string, description: string): Promise<number> {
    let now = Date.now()
    let resource = await pool.query(
      `INSERT INTO resources (name, description, capabilities, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $4) RETURNING id`,
      [name, description, '', now],
    )
    let resourceId = Number(resource.rows[0]!.id as number)
    let today = new Date()
    let todayUtcMidnight = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())
    let offering = await pool.query(
      `INSERT INTO appointoffering (day, resource_id, during, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $4) RETURNING id`,
      [todayUtcMidnight, resourceId, '[480,540)', now],
    )
    return Number(offering.rows[0]!.id as number)
  }

  async function openOfferingsPage(t: TestContext) {
    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

    let hydrated = page.waitForResponse(
      (response) => response.url().includes('/notifications/unread-count'),
      { timeout: 15_000 },
    )
    await page.goto(
      routes.verwaltung.offerings.index.href() +
        '?status=all&period=this-week&sort=ao.day&order=desc',
    )
    await hydrated
    await page.locator('[data-offerings-table]').waitFor({ timeout: 15_000 })
    return page
  }

  it('selects a suggestion once, preserves status/period/sort, and keeps Escape local', async (t) => {
    let token = String(Date.now())
    let chosen = `${TOKEN_PREFIX}${token}`
    await seedOffering(chosen, `Beschreibung ${token}`)
    let page = await openOfferingsPage(t)

    let loads = 0
    page.on('load', () => {
      loads++
    })

    let filteredFrameRequests: string[] = []
    page.on('request', (request) => {
      if (request.headers()['x-remix-frame'] !== 'true') return
      let url = new URL(request.url())
      if (url.pathname !== routes.verwaltung.offerings.index.href()) return
      let filter = url.searchParams.get('filter')
      if (filter !== null) filteredFrameRequests.push(filter)
    })

    let input = page.locator('input[name="filter"][role="combobox"]')
    await input.waitFor({ timeout: 15_000 })
    await input.click()
    await input.fill(token)
    let option = page.getByRole('option', { name: chosen, exact: true })
    await option.waitFor({ timeout: 15_000 })
    assert.equal(
      await input.getAttribute('aria-expanded'),
      'true',
      'the suggestion popup must be open before selection',
    )

    let frameGet = page.waitForResponse(
      (candidate) => {
        if (candidate.request().headers()['x-remix-frame'] !== 'true') return false
        let url = new URL(candidate.url())
        return (
          url.pathname === routes.verwaltung.offerings.index.href() &&
          url.searchParams.get('filter') === chosen
        )
      },
      { timeout: 15_000 },
    )
    await option.click()
    let response = await frameGet
    assert.equal(response.status(), 200, 'the filtered offerings grid must answer with HTML')

    await page.waitForURL((url) => url.searchParams.get('filter') === chosen, {
      timeout: 15_000,
    })
    await page.waitForTimeout(500)

    assert.deepEqual(
      filteredFrameRequests,
      [chosen],
      'selecting a suggestion must trigger exactly one frame GET for the chosen value',
    )
    assert.equal(loads, 0, 'filtering must not perform a document navigation')

    let state = await page.evaluate(() => {
      let form = [...document.querySelectorAll('form')].find(
        (candidate) => candidate.querySelector('input[name="filter"]') !== null,
      )
      let url = new URL(location.href)
      return {
        filter: url.searchParams.get('filter'),
        sort: url.searchParams.get('sort'),
        order: url.searchParams.get('order'),
        period: url.searchParams.get('period'),
        status: url.searchParams.get('status'),
        hiddenSort: form?.querySelector<HTMLInputElement>('input[name="sort"]')?.value ?? null,
        hiddenOrder: form?.querySelector<HTMLInputElement>('input[name="order"]')?.value ?? null,
        hiddenPeriod: form?.querySelector<HTMLInputElement>('input[name="period"]')?.value ?? null,
        hiddenStatus: form?.querySelector<HTMLInputElement>('input[name="status"]')?.value ?? null,
      }
    })
    assert.deepEqual(state, {
      filter: chosen,
      sort: 'ao.day',
      order: 'desc',
      period: 'this-week',
      status: 'all',
      hiddenSort: 'ao.day',
      hiddenOrder: 'desc',
      hiddenPeriod: 'this-week',
      hiddenStatus: 'all',
    })

    await input.click()
    await input.fill(token)
    await option.waitFor({ timeout: 15_000 })
    assert.equal(
      await input.getAttribute('aria-expanded'),
      'true',
      'the suggestion popup must be open before Escape',
    )
    await page.keyboard.press('Escape')
    assert.equal(
      await input.inputValue(),
      token,
      'Escape with the popup open must preserve the typed text',
    )
    await page.waitForTimeout(400)

    assert.deepEqual(
      filteredFrameRequests,
      [chosen],
      'Escape with the popup open must not clear the field or submit another search',
    )
    assert.equal(
      new URL(page.url()).searchParams.get('filter'),
      chosen,
      'the applied filter must remain unchanged after closing the popup',
    )
  })
})
