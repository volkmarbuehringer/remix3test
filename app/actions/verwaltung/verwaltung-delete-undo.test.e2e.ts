import { afterEach, before, describe, it, type TestContext } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'
import { routes } from '../../routes.ts'
import { initializeAppDatabase } from '../../db.ts'
import { pool } from '../../../test/pool.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'

// End-to-end coverage for the /verwaltung server-confirmed inline undo flows:
// offering-configs, offerings, and appointments all soft-delete immediately,
// render the undo notice, restore on Undo with focus return, and expire on
// timeout.

const PREFIX = `verwaltung-undo-${Date.now()}`

async function openAdminPage(t: TestContext, path: string) {
  let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
  assert.ok(auth?.cookie, 'admin session must be created')

  let server = await createTestServer((request) => router.fetch(request))
  let page = await t.serve(server)
  await page
    .context()
    .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

  let pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.goto(path)
  await page
    .locator('[data-row-delete-undo-ready="true"]')
    .waitFor({ state: 'attached', timeout: 15_000 })
  return { page, pageErrors }
}

async function seedResource(name: string): Promise<number> {
  let now = Date.now()
  let result = await pool.query(
    'INSERT INTO resources (name, description, created_at, updated_at) VALUES ($1, $2, $3, $4) RETURNING id',
    [name, `${name} Beschreibung`, now, now],
  )
  return result.rows[0].id as number
}

describe('verwaltung grids: server-confirmed inline undo', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  afterEach(async () => {
    await pool.query('DELETE FROM appointments WHERE title LIKE $1', [`${PREFIX}%`])
    await pool.query(
      'DELETE FROM appointoffering WHERE resource_id IN (SELECT id FROM resources WHERE name LIKE $1)',
      [`${PREFIX}%`],
    )
    await pool.query(
      'DELETE FROM offering_configs WHERE resource_id IN (SELECT id FROM resources WHERE name LIKE $1)',
      [`${PREFIX}%`],
    )
    await pool.query('DELETE FROM resources WHERE name LIKE $1', [`${PREFIX}%`])
  })

  it('offering configs: delete, undo, and focus return', async (t) => {
    let label = `${PREFIX}-config`
    let resourceId = await seedResource(label)
    let now = Date.now()
    let inserted = await pool.query(
      `INSERT INTO offering_configs (resource_id, rules, created_at, updated_at)
       VALUES ($1, $2::jsonb, $3, $3) RETURNING id`,
      [resourceId, JSON.stringify({ monday: [480, 1020] }), now],
    )
    let configId = Number(inserted.rows[0]!.id)

    let { page, pageErrors } = await openAdminPage(
      t,
      `${routes.verwaltung.offeringConfigs.index.href()}?filter=${encodeURIComponent(label)}`,
    )

    let row = page.locator(`[data-offering-configs-table] tbody tr[data-row-id="${configId}"]`)
    await row.waitFor({ timeout: 15_000 })
    let rowTrigger = row.locator('[data-row-actions-trigger]')
    let deleteButton = row.locator('form[data-undo-delete] button[type="submit"]')
    let notice = page.locator('tr[data-undo-notice]')

    await rowTrigger.hover()
    await deleteButton.click()
    await notice.waitFor({ timeout: 5_000 })
    await row.waitFor({ state: 'detached' })
    assert.ok(
      (await notice.textContent())?.includes(`Konfiguration für „${label}“ entfernt.`),
      'the notice names the removed configuration',
    )
    let stored = await pool.query('SELECT deleted_at FROM offering_configs WHERE id = $1', [
      configId,
    ])
    assert.notEqual(stored.rows[0]?.deleted_at, null, 'the delete is server-confirmed immediately')
    await page.waitForFunction(() => document.activeElement?.matches('[data-undo-action]') === true)
    await page
      .locator('[data-flash-banner]')
      .filter({ hasText: 'Konfiguration gelöscht.' })
      .waitFor({ timeout: 5_000 })

    await notice.locator('[data-undo-action]').click()
    await notice.waitFor({ state: 'detached' })
    await row.waitFor({ state: 'visible' })
    stored = await pool.query('SELECT deleted_at FROM offering_configs WHERE id = $1', [configId])
    assert.equal(stored.rows[0]?.deleted_at, null, 'Undo restores the soft-deleted row')
    await page
      .locator('[data-flash-banner]')
      .filter({ hasText: 'Konfiguration wiederhergestellt.' })
      .waitFor({ timeout: 5_000 })
    await page.waitForFunction(
      (id) =>
        document.activeElement?.matches(
          `tr[data-row-id="${id}"] form[data-undo-delete] button[type="submit"]`,
        ) === true,
      configId,
    )
    assert.deepEqual(pageErrors, [])
  })

  it('offerings: delete, undo, then expire the notice on timeout', async (t) => {
    let label = `${PREFIX}-offering`
    let resourceId = await seedResource(label)
    let dayMs = Date.now() + 365 * 86_400_000
    let now = Date.now()
    let inserted = await pool.query(
      `INSERT INTO appointoffering (day, resource_id, during, created_at, updated_at)
       VALUES ($1::bigint, $2, '[480,540)', $3, $3) RETURNING id`,
      [dayMs, resourceId, now],
    )
    let offeringId = Number(inserted.rows[0]!.id)

    let { page, pageErrors } = await openAdminPage(
      t,
      `${routes.verwaltung.offerings.index.href()}?status=all&filter=${encodeURIComponent(label)}`,
    )

    let row = page.locator(`[data-offerings-table] tbody tr[data-row-id="${offeringId}"]`)
    await row.waitFor({ timeout: 15_000 })
    let rowTrigger = row.locator('[data-row-actions-trigger]')
    let deleteButton = row.locator('form[data-undo-delete] button[type="submit"]')
    let notice = page.locator('tr[data-undo-notice]')

    await rowTrigger.hover()
    await deleteButton.click()
    await notice.waitFor({ timeout: 5_000 })
    await row.waitFor({ state: 'detached' })
    assert.ok(
      (await notice.textContent())?.includes(`Angebot „${label} am`) &&
        (await notice.textContent())?.includes('entfernt.'),
      'the notice names the removed offering',
    )
    let stored = await pool.query('SELECT deleted_at FROM appointoffering WHERE id = $1', [
      offeringId,
    ])
    assert.notEqual(stored.rows[0]?.deleted_at, null, 'the delete is server-confirmed immediately')
    await page.waitForFunction(() => document.activeElement?.matches('[data-undo-action]') === true)

    await notice.locator('[data-undo-action]').click()
    await notice.waitFor({ state: 'detached' })
    await row.waitFor({ state: 'visible' })
    stored = await pool.query('SELECT deleted_at FROM appointoffering WHERE id = $1', [offeringId])
    assert.equal(stored.rows[0]?.deleted_at, null, 'Undo restores the soft-deleted offering')
    await page.waitForFunction(
      (id) =>
        document.activeElement?.matches(
          `tr[data-row-id="${id}"] form[data-undo-delete] button[type="submit"]`,
        ) === true,
      offeringId,
    )

    await rowTrigger.hover()
    await deleteButton.click()
    await notice.waitFor({ timeout: 5_000 })
    await row.waitFor({ state: 'detached' })
    // Move the pointer off the notice row so the countdown is not paused.
    await page.mouse.move(5, 5)

    await notice.waitFor({ state: 'detached', timeout: 10_000 })
    stored = await pool.query('SELECT deleted_at FROM appointoffering WHERE id = $1', [offeringId])
    assert.notEqual(
      stored.rows[0]?.deleted_at,
      null,
      'the soft-deleted offering stays removed after the undo window expires',
    )
    await page.waitForFunction(
      () => document.activeElement?.matches('[data-undo-focus-region]') === true,
    )
    assert.deepEqual(pageErrors, [])
  })

  it('appointments: delete, undo, and focus return', async (t) => {
    let label = `${PREFIX}-appointment`
    let resourceId = await seedResource(label)
    let title = `${label} Titel`
    let userResult = await pool.query('SELECT id FROM users WHERE email = $1', ['admin@newapp.com'])
    let userId = userResult.rows[0]!.id as number
    let dayMs = Date.now() + 365 * 86_400_000
    let now = Date.now()
    let inserted = await pool.query(
      `INSERT INTO appointments (user_id, resource_id, title, date, during, created_at, updated_at)
       VALUES ($1, $2, $3, $4::bigint, '[480,540)', $5, $5) RETURNING id`,
      [userId, resourceId, title, dayMs, now],
    )
    let appointmentId = Number(inserted.rows[0]!.id)

    let { page, pageErrors } = await openAdminPage(
      t,
      `${routes.verwaltung.appointments.index.href()}?status=all&filter=${encodeURIComponent(title)}`,
    )

    let row = page.locator(`[data-appointments-table] tbody tr[data-row-id="${appointmentId}"]`)
    await row.waitFor({ timeout: 15_000 })
    let rowTrigger = row.locator('[data-row-actions-trigger]')
    let deleteButton = row.locator('form[data-undo-delete] button[type="submit"]')
    let notice = page.locator('tr[data-undo-notice]')

    await rowTrigger.hover()
    await deleteButton.click()
    await notice.waitFor({ timeout: 5_000 })
    await row.waitFor({ state: 'detached' })
    assert.ok(
      (await notice.textContent())?.includes(`Termin „${title}“ entfernt.`),
      'the notice names the removed appointment',
    )
    let stored = await pool.query('SELECT deleted_at FROM appointments WHERE id = $1', [
      appointmentId,
    ])
    assert.notEqual(stored.rows[0]?.deleted_at, null, 'the delete is server-confirmed immediately')
    await page.waitForFunction(() => document.activeElement?.matches('[data-undo-action]') === true)
    await page
      .locator('[data-flash-banner]')
      .filter({ hasText: 'Termin gelöscht.' })
      .waitFor({ timeout: 5_000 })

    await notice.locator('[data-undo-action]').click()
    await notice.waitFor({ state: 'detached' })
    await row.waitFor({ state: 'visible' })
    stored = await pool.query('SELECT deleted_at FROM appointments WHERE id = $1', [appointmentId])
    assert.equal(stored.rows[0]?.deleted_at, null, 'Undo restores the soft-deleted appointment')
    await page
      .locator('[data-flash-banner]')
      .filter({ hasText: 'Termin wiederhergestellt.' })
      .waitFor({ timeout: 5_000 })
    await page.waitForFunction(
      (id) =>
        document.activeElement?.matches(
          `tr[data-row-id="${id}"] form[data-undo-delete] button[type="submit"]`,
        ) === true,
      appointmentId,
    )
    assert.deepEqual(pageErrors, [])
  })
})
