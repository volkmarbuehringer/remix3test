import { afterEach, before, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../../test-router.ts'
import { routes } from '../../../routes.ts'
import { initializeAppDatabase } from '../../../db.ts'
import { pool } from '../../../../test/pool.ts'
import { createAuthCookieWithCsrfForUser } from '../../../../test/utils.ts'

// End-to-end coverage for the /admin/messages server-confirmed inline undo
// flow: delete soft-deletes immediately and renders the undo notice; Undo
// posts to the restore route and returns focus to the restored row; letting
// the notice countdown expire dismisses it and moves focus to the grid region.

const PREFIX = `messages-undo-${Date.now()}`

async function messageDeletedAt(id: number): Promise<number | null> {
  let result = await pool.query('SELECT deleted_at FROM messages WHERE id = $1', [id])
  let value = result.rows[0]?.deleted_at
  return value == null ? null : Number(value)
}

describe('admin messages: server-confirmed inline undo', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  afterEach(async () => {
    await pool.query(
      `DELETE FROM audit_logs
        WHERE target_type = 'messages'
          AND target_id IN (SELECT id::text FROM messages WHERE content LIKE $1)`,
      [`${PREFIX}%`],
    )
    await pool.query('DELETE FROM messages WHERE content LIKE $1', [`${PREFIX}%`])
  })

  it('soft-deletes immediately, restores on undo with focus return, and expires on timeout', async (t) => {
    let content = `${PREFIX}-row`
    let inserted = await pool.query(
      `INSERT INTO messages (sender_id, content, created_at)
       VALUES ((SELECT id FROM users WHERE email = 'admin@newapp.com'), $1, $2)
       RETURNING id`,
      [content, Date.now()],
    )
    let messageId = Number(inserted.rows[0]!.id)

    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

    let pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))

    await page.goto(`${routes.admin.messages.index.href()}?filter=${encodeURIComponent(content)}`)
    await page
      .locator('[data-row-delete-undo-ready="true"]')
      .waitFor({ state: 'attached', timeout: 15_000 })

    let row = page.locator(`[data-messages-table] tbody tr[data-row-id="${messageId}"]`)
    await row.waitFor({ timeout: 15_000 })
    let rowTrigger = row.locator('[data-row-actions-trigger]')
    let deleteButton = row.locator('form[data-undo-delete] button[type="submit"]')
    let notice = page.locator('tr[data-undo-notice]')

    await rowTrigger.hover()
    await deleteButton.click()
    await notice.waitFor({ timeout: 5_000 })
    await row.waitFor({ state: 'detached' })
    assert.ok(
      (await notice.textContent())?.includes(`Nachricht „${content}“ von Admin User entfernt.`),
      'the notice names the removed message and sender',
    )
    assert.notEqual(
      await messageDeletedAt(messageId),
      null,
      'the delete is server-confirmed immediately',
    )
    await page.waitForFunction(() => document.activeElement?.matches('[data-undo-action]') === true)
    await page
      .locator('[data-flash-banner]')
      .filter({ hasText: 'Nachricht gelöscht.' })
      .waitFor({ timeout: 5_000 })

    await notice.locator('[data-undo-action]').click()
    await notice.waitFor({ state: 'detached' })
    await row.waitFor({ state: 'visible' })
    assert.equal(await messageDeletedAt(messageId), null, 'Undo restores the soft-deleted row')
    await page
      .locator('[data-flash-banner]')
      .filter({ hasText: 'Nachricht wiederhergestellt.' })
      .waitFor({ timeout: 5_000 })
    await page.waitForFunction(
      (id) =>
        document.activeElement?.matches(
          `tr[data-row-id="${id}"] form[data-undo-delete] button[type="submit"]`,
        ) === true,
      messageId,
    )

    await rowTrigger.hover()
    await deleteButton.click()
    await notice.waitFor({ timeout: 5_000 })
    await row.waitFor({ state: 'detached' })
    // Move the pointer off the notice row so the countdown is not paused.
    await page.mouse.move(5, 5)

    await notice.waitFor({ state: 'detached', timeout: 10_000 })
    assert.notEqual(
      await messageDeletedAt(messageId),
      null,
      'the soft-deleted row stays removed after the undo window expires',
    )
    await page.waitForFunction(
      () => document.activeElement?.matches('[data-undo-focus-region]') === true,
    )
    assert.deepEqual(pageErrors, [])
  })
})
