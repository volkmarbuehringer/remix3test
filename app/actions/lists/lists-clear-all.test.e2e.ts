import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'
import { initializeAppDatabase } from '../../db.ts'
import { pool } from '../../../test/pool.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'

describe('clear all confirm dialog e2e', () => {
  let adminCookie: string
  let adminUserId: number

  before(async () => {
    await initializeAppDatabase()
    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')
    adminCookie = auth!.cookie
    let userRows = (await pool.query('SELECT id FROM users WHERE email = $1', ['admin@newapp.com']))
      .rows as { id: number }[]
    adminUserId = Number(userRows[0]!.id)
  })

  async function seedList() {
    let now = Date.now()
    let items = JSON.stringify([
      { id: 'cd-1', label: 'Eins' },
      { id: 'cd-2', label: 'Zwei' },
    ])
    let result = await pool.query(
      'INSERT INTO lists (user_id, title, description, list, created_at, updated_at) VALUES ($1, $2, $3, $4::jsonb, $5, $5) RETURNING id',
      [adminUserId, 'clear all confirm', 'seeded', items, now],
    )
    return Number(result.rows[0]!.id as number)
  }

  it('opens the confirm dialog and deletes all items on accept', async (t) => {
    let listId = await seedList()
    try {
      let server = await createTestServer((request) => router.fetch(request))
      let page = await t.serve(server)
      await page
        .context()
        .addCookies([{ name: 'session', value: adminCookie.slice(8), url: server.baseUrl }])

      await page.goto(`/lists?load=${listId}`)
      await page.locator('[data-item-id="cd-1"]').waitFor({ timeout: 15_000 })
      await page
        .locator('[data-lists-ready="true"]')
        .waitFor({ state: 'attached', timeout: 15_000 })

      let trigger = page.getByRole('button', { name: 'Weitere Aktionen', exact: true })
      await trigger.click()
      await page.getByRole('menuitem', { name: /Alle löschen/ }).click()

      await page.locator('[data-confirm-dialog]').waitFor({ timeout: 5000 })
      let dialogText = await page.locator('[data-confirm-dialog]').innerText()
      assert.ok(dialogText.includes('Alle löschen bestätigen'), dialogText)
      assert.ok(dialogText.includes('Alle 2 Einträge dieser Liste wirklich löschen?'), dialogText)

      // Cancel keeps everything.
      await page.locator('[data-confirm-cancel]').click()
      await page.locator('[data-confirm-dialog]').waitFor({ state: 'detached', timeout: 5000 })
      assert.equal(await page.locator('[data-item-id]').count(), 2)

      // Accept deletes immediately and persists through autosave.
      await trigger.click()
      await page.getByRole('menuitem', { name: /Alle löschen/ }).click()
      await page.locator('[data-confirm-dialog]').waitFor({ timeout: 5000 })
      let saved = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' && response.url().includes(`/lists/${listId}`),
        { timeout: 8000 },
      )
      await page.locator('[data-confirm-accept]').click()
      await page.locator('[data-confirm-dialog]').waitFor({ state: 'detached', timeout: 5000 })
      await page.waitForFunction(
        () => document.querySelectorAll('[data-item-id]').length === 0,
        undefined,
        { timeout: 5000 },
      )
      let saveResponse = await saved
      assert.equal(saveResponse.status(), 200, 'the clear-all autosave must succeed')
      let row = await pool.query('SELECT list FROM lists WHERE id = $1', [listId])
      let persisted = row.rows[0]!.list as unknown[]
      assert.equal(persisted.length, 0, 'items should be deleted in DB')
    } finally {
      await pool.query('DELETE FROM lists WHERE id = $1', [listId])
    }
  })
})
