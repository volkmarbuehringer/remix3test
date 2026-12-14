import { describe, it, before, afterEach, type TestContext } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'
import { routes } from '../../routes.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'
import { initializeAppDatabase } from '../../db.ts'
import { pool } from '../../../test/pool.ts'

// ---------------------------------------------------------------------------
// /lists sidebar filter autocomplete.
//
// The sidebar form is a plain GET form targeting lists-content. Selecting a
// list-title suggestion must perform one frame reload with filter=<title>,
// keep focus in the field, and keep the Escape clear-and-search behavior when
// the popup is already closed.
// ---------------------------------------------------------------------------

const TITLE_PREFIX = 'test-ux-sidebar-autocomplete-'

describe('lists sidebar: filter autocomplete', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  afterEach(async () => {
    await pool.query('DELETE FROM lists WHERE title LIKE $1', [`${TITLE_PREFIX}%`])
  })

  async function seedList(title: string): Promise<number> {
    let userRows = (await pool.query('SELECT id FROM users WHERE email = $1', ['admin@newapp.com']))
      .rows as { id: number }[]
    assert.ok(userRows.length > 0, 'admin user must exist')
    let now = Date.now()
    let result = await pool.query(
      `INSERT INTO lists (user_id, title, description, list, created_at, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, $5, $5)
       RETURNING id`,
      [
        Number(userRows[0]!.id),
        title,
        'seeded for sidebar autocomplete e2e',
        JSON.stringify([{ id: 'sidebar-autocomplete-item', label: 'Does not suggest me' }]),
        now,
      ],
    )
    return Number(result.rows[0]!.id as number)
  }

  async function openListsPage(t: TestContext, id: number) {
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
    await page.goto(routes.lists.index.href() + '?load=' + id)
    await hydrated
    await page.locator('#lists-sidebar-search[role="combobox"]').waitFor({ timeout: 15_000 })
    await page.locator('[data-lists-search-ready="true"]').waitFor({ timeout: 15_000 })
    return page
  }

  it('selects a title suggestion once, keeps focus, then Escape clears the search', async (t) => {
    let token = String(Date.now())
    let title = TITLE_PREFIX + token
    let id = await seedList(title)
    let page = await openListsPage(t, id)

    let filteredFrameRequests: string[] = []
    page.on('request', (request) => {
      if (request.headers()['x-remix-frame'] !== 'true') return
      let url = new URL(request.url())
      if (url.pathname !== routes.lists.index.href()) return
      let filter = url.searchParams.get('filter')
      if (filter !== null) filteredFrameRequests.push(filter)
    })

    let input = page.locator('#lists-sidebar-search')
    await input.click()
    await input.fill(token)
    let option = page.getByRole('option', { name: title, exact: true })
    await option.waitFor({ timeout: 15_000 })
    await page.waitForFunction(
      () =>
        document.getElementById('lists-sidebar-search')?.getAttribute('aria-expanded') === 'true',
      undefined,
      { timeout: 15_000 },
    )

    let frameGet = page.waitForResponse(
      (candidate) => {
        if (candidate.request().headers()['x-remix-frame'] !== 'true') return false
        let url = new URL(candidate.url())
        return (
          url.pathname === routes.lists.index.href() && url.searchParams.get('filter') === title
        )
      },
      { timeout: 15_000 },
    )
    await option.click()
    let response = await frameGet
    assert.equal(response.status(), 200, 'the filtered lists fragment must answer with HTML')

    await page.waitForURL((url) => url.searchParams.get('filter') === title, {
      timeout: 15_000,
    })
    await page.waitForFunction(
      () => document.activeElement?.id === 'lists-sidebar-search',
      undefined,
      { timeout: 15_000 },
    )
    await page.waitForFunction(
      () =>
        document.querySelector('[data-sidebar-result-count]')?.textContent?.trim() === '1 Treffer',
      undefined,
      { timeout: 15_000 },
    )
    await page.waitForTimeout(500)
    assert.equal(
      filteredFrameRequests.filter((filter) => filter === title).length,
      1,
      'selecting a suggestion must trigger exactly one frame GET for the chosen title',
    )
    assert.equal(
      await input.inputValue(),
      title,
      'the reloaded sidebar field must keep the chosen title',
    )
    assert.equal(
      await page.locator('form[data-lists-search] input[name="load"]').inputValue(),
      String(id),
      'the open list id must remain in the search form',
    )

    // The popup is closed now: Escape keeps its historical clear-and-search
    // behavior and reloads the sidebar without a filter.
    await page
      .locator('[data-lists-search-ready="true"]')
      .waitFor({ state: 'attached', timeout: 15_000 })
    await page.waitForFunction(
      () =>
        document.getElementById('lists-sidebar-search')?.getAttribute('aria-expanded') === 'false',
      undefined,
      { timeout: 15_000 },
    )
    let clearGet = page.waitForResponse(
      (candidate) => {
        if (candidate.request().headers()['x-remix-frame'] !== 'true') return false
        let url = new URL(candidate.url())
        return (
          url.pathname === routes.lists.index.href() &&
          (url.searchParams.get('filter') ?? '') === ''
        )
      },
      { timeout: 15_000 },
    )
    await page.keyboard.press('Escape')
    let clearResponse = await clearGet
    assert.equal(clearResponse.status(), 200, 'the cleared sidebar fragment must answer with HTML')
    await page.waitForFunction(
      () =>
        (document.getElementById('lists-sidebar-search') as HTMLInputElement | null)?.value === '',
      undefined,
      { timeout: 15_000 },
    )
    let finalFilter = await page.evaluate(() => new URL(location.href).searchParams.get('filter'))
    assert.ok(finalFilter === null || finalFilter === '', 'Escape must remove the active filter')
  })
})
