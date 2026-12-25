import { afterEach, before, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'
import { routes } from '../../routes.ts'
import { initializeAppDatabase } from '../../db.ts'
import { pool } from '../../../test/pool.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'

// End-to-end coverage for the /admin/clients inline undo flow: stage a row
// delete without touching the database, restore it with Undo, and after the
// second delete let the window expire so the frame POST/DELETE commits.

const PREFIX = `client-undo-${Date.now()}`

async function countClient(id: number): Promise<number> {
  let result = await pool.query('SELECT COUNT(*)::int AS total FROM clients WHERE id = $1', [id])
  return Number(result.rows[0]!.total)
}

describe('admin clients: inline delete undo', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  afterEach(async () => {
    await pool.query('DELETE FROM clients WHERE email LIKE $1', [`${PREFIX}%`])
  })

  it('stages, restores on undo, and commits the frame delete after expiry', async (t) => {
    let email = `${PREFIX}@example.com`
    let inserted = await pool.query(
      `INSERT INTO clients (name, email, role, status, registered)
       VALUES ($1, $2, 'Viewer', 'Active', $3)
       RETURNING id`,
      ['Inline Undo Client', email, Date.now()],
    )
    let clientId = Number(inserted.rows[0]!.id)

    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

    let pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))

    await page.goto(`${routes.admin.clients.index.href()}?filter=${encodeURIComponent(email)}`)
    await page
      .locator('[data-row-delete-undo-ready="true"]')
      .waitFor({ state: 'attached', timeout: 15_000 })

    let row = page.locator(`[data-clients-table] tbody tr[data-row-id="${clientId}"]`)
    await row.waitFor({ timeout: 15_000 })
    let rowTrigger = row.locator('[data-row-actions-trigger]')
    let deleteButton = row.locator('button[aria-label="Löschen"]')
    let notice = page.locator('tr[data-undo-notice]')

    await rowTrigger.hover()
    await deleteButton.click()
    await row.waitFor({ state: 'hidden' })
    await notice.waitFor({ timeout: 5_000 })
    assert.ok(
      (await notice.textContent())?.includes('Kunde „Inline Undo Client“ entfernt.'),
      'the notice names the staged client',
    )
    assert.equal(await countClient(clientId), 1, 'the staged delete is not sent yet')

    await notice.locator('[data-undo-action]').click()
    await notice.waitFor({ state: 'detached' })
    assert.ok(await row.isVisible(), 'undo restores the row')
    assert.equal(await countClient(clientId), 1, 'undo never deletes the client')

    await rowTrigger.hover()
    await deleteButton.click()
    // Move the pointer off the notice row that replaces the delete button;
    // hovering it pauses the countdown by design.
    await page.mouse.move(5, 5)

    await page.waitForFunction(
      (id) => !document.querySelector(`[data-clients-table] tbody tr[data-row-id="${id}"]`),
      clientId,
      { timeout: 15_000 },
    )
    assert.equal(await countClient(clientId), 0, 'the frame DELETE commits after expiry')
    await page
      .locator('[data-flash-banner]')
      .filter({ hasText: 'Kunde gelöscht.' })
      .waitFor({ timeout: 5_000 })
    assert.deepEqual(pageErrors, [])
  })
})
