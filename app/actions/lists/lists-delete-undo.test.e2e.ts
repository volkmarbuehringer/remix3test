import { afterEach, before, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'
import { routes } from '../../routes.ts'
import { initializeAppDatabase } from '../../db.ts'
import { pool } from '../../../test/pool.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'

// End-to-end coverage for the /lists sidebar server-confirmed inline undo flow:
// delete soft-deletes immediately and renders the undo notice; Undo posts to
// the restore route and returns focus to the restored list row; letting the
// notice countdown expire dismisses it and moves focus to the sidebar region.

const PREFIX = `lists-sidebar-undo-${Date.now()}`

async function listDeletedAt(id: number): Promise<number | null> {
  let result = await pool.query('SELECT deleted_at FROM lists WHERE id = $1', [id])
  let value = result.rows[0]?.deleted_at
  return value == null ? null : Number(value)
}

async function revealOverlay(page: { locator: Function; waitForFunction: Function }, id: number) {
  await page.locator(`[data-list-id="${id}"] [data-list-menu-button]`).hover()
  await page.waitForFunction(
    (rowId: number) => {
      let menu = document.querySelector<HTMLElement>(`[data-list-id="${rowId}"] [data-list-menu]`)
      if (!menu) return false
      let style = getComputedStyle(menu)
      return style.opacity === '1' && style.pointerEvents === 'auto'
    },
    id,
    { timeout: 5_000 },
  )
}

describe('lists sidebar: server-confirmed inline undo', () => {
  let adminCookie: string
  let adminUserId: number
  let seededId: number | null = null

  before(async () => {
    await initializeAppDatabase()

    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')
    adminCookie = auth!.cookie

    let userRows = (await pool.query('SELECT id FROM users WHERE email = $1', ['admin@newapp.com']))
      .rows as { id: number }[]
    assert.ok(userRows.length > 0, 'admin user must exist')
    adminUserId = Number(userRows[0]!.id)
  })

  afterEach(async () => {
    if (seededId != null) {
      await pool.query('DELETE FROM lists WHERE id = $1', [seededId])
      seededId = null
    }
    await pool.query('DELETE FROM lists WHERE description LIKE $1', [`${PREFIX}%`])
  })

  it('soft-deletes immediately, restores on undo with focus return, and expires on timeout', async (t) => {
    let description = `${PREFIX}-row`
    let inserted = await pool.query(
      `INSERT INTO lists (user_id, title, description, list, created_at, updated_at)
       VALUES ($1, $2, $3, '[]'::jsonb, $4, $4)
       RETURNING id`,
      [adminUserId, 'Inline Undo Sidebar List', description, Date.now()],
    )
    let listId = Number(inserted.rows[0]!.id)
    seededId = listId

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: adminCookie.slice(8), url: server.baseUrl }])

    let pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))

    let params = new URLSearchParams({
      load: String(listId),
      filter: description,
      size: '15',
    })
    await page.goto(`${routes.lists.index.href()}?${params.toString()}`)
    await page
      .locator('[data-lists-sidebar-undo-ready="true"]')
      .waitFor({ state: 'attached', timeout: 15_000 })

    let row = page.locator(`[data-list-id="${listId}"]`)
    await row.waitFor({ timeout: 15_000 })
    let deleteButton = row.locator('form[data-undo-delete] button[type="submit"]')
    let notice = page.locator('[data-undo-notice]')

    await revealOverlay(page, listId)
    await deleteButton.click()
    await notice.waitFor({ timeout: 5_000 })
    await row.waitFor({ state: 'detached' })
    assert.ok(
      (await notice.textContent())?.includes('Liste „Inline Undo Sidebar List“ entfernt.'),
      'the notice names the removed list',
    )
    assert.notEqual(await listDeletedAt(listId), null, 'the delete is server-confirmed immediately')
    await page.waitForFunction(() => document.activeElement?.matches('[data-undo-action]') === true)
    await page
      .locator('[data-flash-banner]')
      .filter({ hasText: 'Liste gelöscht.' })
      .waitFor({ timeout: 5_000 })

    await notice.locator('[data-undo-action]').click()
    await notice.waitFor({ state: 'detached' })
    await row.waitFor({ state: 'visible' })
    assert.equal(await listDeletedAt(listId), null, 'Undo restores the soft-deleted list')
    await page
      .locator('[data-flash-banner]')
      .filter({ hasText: 'Liste wiederhergestellt.' })
      .waitFor({ timeout: 5_000 })
    await page.waitForFunction(
      (id) => document.activeElement?.matches(`[data-list-id="${id}"] a[href]`) === true,
      listId,
    )

    await revealOverlay(page, listId)
    await deleteButton.click()
    await notice.waitFor({ timeout: 5_000 })
    await row.waitFor({ state: 'detached' })
    // Move the pointer off the notice so the countdown is not paused.
    await page.mouse.move(5, 5)

    await notice.waitFor({ state: 'detached', timeout: 10_000 })
    assert.notEqual(
      await listDeletedAt(listId),
      null,
      'the soft-deleted list stays removed after the undo window expires',
    )
    await page.waitForFunction(
      () => document.activeElement?.matches('[data-undo-focus-region]') === true,
    )
    assert.deepEqual(pageErrors, [])
  })
})
