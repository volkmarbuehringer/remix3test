import { afterEach, before, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'
import { routes } from '../../routes.ts'
import { initializeAppDatabase } from '../../db.ts'
import { pool } from '../../../test/pool.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'

// End-to-end coverage for the /admin/clients server-confirmed inline undo
// flow: delete soft-deletes immediately and renders the undo notice; Undo
// posts to the restore route and returns focus to the restored row; letting
// the notice countdown expire dismisses it and moves focus to the grid region.

const PREFIX = `client-undo-${Date.now()}`

async function clientDeletedAt(id: number): Promise<number | null> {
  let result = await pool.query('SELECT deleted_at FROM clients WHERE id = $1', [id])
  let value = result.rows[0]?.deleted_at
  return value == null ? null : Number(value)
}

describe('admin clients: server-confirmed inline undo', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  afterEach(async () => {
    await pool.query('DELETE FROM clients WHERE email LIKE $1', [`${PREFIX}%`])
  })

  it('soft-deletes immediately, restores on undo with focus return, and expires on timeout', async (t) => {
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
    await notice.waitFor({ timeout: 5_000 })
    await row.waitFor({ state: 'detached' })
    assert.ok(
      (await notice.textContent())?.includes('Kunde „Inline Undo Client“ entfernt.'),
      'the notice names the removed client',
    )
    assert.notEqual(
      await clientDeletedAt(clientId),
      null,
      'the delete is server-confirmed immediately',
    )
    await page.waitForFunction(() => document.activeElement?.matches('[data-undo-action]') === true)
    await page
      .locator('[data-flash-banner]')
      .filter({ hasText: 'Kunde gelöscht.' })
      .waitFor({ timeout: 5_000 })

    await notice.locator('[data-undo-action]').click()
    await notice.waitFor({ state: 'detached' })
    await row.waitFor({ state: 'visible' })
    assert.equal(await clientDeletedAt(clientId), null, 'Undo restores the soft-deleted row')
    await page
      .locator('[data-flash-banner]')
      .filter({ hasText: 'Kunde wiederhergestellt.' })
      .waitFor({ timeout: 5_000 })
    await page.waitForFunction(
      (id) =>
        document.activeElement?.matches(
          `tr[data-row-id="${id}"] form[data-undo-delete] button[type="submit"]`,
        ) === true,
      clientId,
    )

    await rowTrigger.hover()
    await deleteButton.click()
    await notice.waitFor({ timeout: 5_000 })
    await row.waitFor({ state: 'detached' })
    // Move the pointer off the notice row so the countdown is not paused.
    await page.mouse.move(5, 5)

    await notice.waitFor({ state: 'detached', timeout: 10_000 })
    assert.notEqual(
      await clientDeletedAt(clientId),
      null,
      'the soft-deleted row stays removed after the undo window expires',
    )
    await page.waitForFunction(
      () => document.activeElement?.matches('[data-undo-focus-region]') === true,
    )
    assert.deepEqual(pageErrors, [])
  })
})
