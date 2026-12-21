import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'
import { initializeAppDatabase } from '../../db.ts'
import { pool } from '../../../test/pool.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'

// ---------------------------------------------------------------------------
// /lists nested list snapshots (real SSR + client + DB).
//
// "Liste einfügen" copies another list's JSONB item array into the open list as
// one nested element appended at the end. Its inner items can be marked done.
// This test proves the client picker -> POST -> render -> toggle done -> PATCH ->
// reload persistence round trip and that the source list is never mutated.
// ---------------------------------------------------------------------------

const TITLE_PREFIX = 'nested-e2e-'

describe('lists nested snapshot e2e', () => {
  let adminCookie: string
  let adminUserId: number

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

  async function seedList(
    title: string,
    description: string,
    items: Array<Record<string, unknown>>,
  ): Promise<{ id: number; updated_at: number }> {
    let now = Date.now()
    let result = await pool.query(
      `INSERT INTO lists (user_id, title, description, list, created_at, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, $5, $5)
       RETURNING id, updated_at`,
      [adminUserId, title, description, JSON.stringify(items), now],
    )
    return {
      id: Number(result.rows[0]!.id as number),
      updated_at: Number(result.rows[0]!.updated_at as number),
    }
  }

  it('inserts another list at the end, toggles nested done, and persists after reload', async (t) => {
    let token = String(Date.now())
    let sourceTitle = `${TITLE_PREFIX}source-${token}`
    let targetTitle = `${TITLE_PREFIX}target-${token}`
    let sourceItems = [
      { id: 's1', label: 'Milch', done: true, priority: 'high' },
      { id: 's2', label: 'Brot', tags: ['Backwaren'] },
    ]
    let source = await seedList(sourceTitle, 'Quelle', sourceItems)
    let target = await seedList(targetTitle, 'Ziel', [{ id: 't1', label: 'Bestehend' }])

    try {
      let server = await createTestServer((request) => router.fetch(request))
      let page = await t.serve(server)
      await page
        .context()
        .addCookies([{ name: 'session', value: adminCookie.slice(8), url: server.baseUrl }])

      await page.goto(`/lists?load=${target.id}`)
      await page.locator('[data-item-id="t1"]').waitFor({ timeout: 15_000 })
      await page
        .locator('[data-lists-ready="true"]')
        .waitFor({ state: 'attached', timeout: 15_000 })

      await page.locator('[data-insert-list-trigger]').click()
      await page.locator('[data-target-picker-dialog]').waitFor({ timeout: 10_000 })
      let search = page.locator('[data-target-picker-search]')
      await search.fill(sourceTitle)
      let option = page.locator(`[data-target-option="${source.id}"]`)
      await option.waitFor({ timeout: 15_000 })

      let insertResponse = page.waitForResponse(
        (response) =>
          response.url().includes(`/lists/${target.id}/insert-list`) &&
          response.request().method() === 'POST',
        { timeout: 15_000 },
      )
      await option.click()
      let response = await insertResponse
      assert.equal(response.status(), 200, 'the insert request must succeed')

      let nestedRow = page.locator('[data-item-kind="list"]')
      await nestedRow.waitFor({ timeout: 15_000 })
      assert.ok((await nestedRow.innerText()).includes(sourceTitle))
      let nestedBlock = nestedRow.locator('[data-nested-list]')
      let nestedText = await nestedBlock.innerText()
      assert.ok(nestedText.includes('Milch'))
      assert.ok(nestedText.includes('Brot'))
      assert.equal(await nestedBlock.locator('button').count(), 0, 'nested rows have no actions')
      assert.equal(
        await nestedBlock.locator('[data-nested-item] input[type="checkbox"]:disabled').count(),
        0,
        'nested checkboxes can be toggled',
      )
      assert.equal(
        await nestedBlock.locator('[data-nested-item] input[type="checkbox"]').count(),
        2,
      )
      assert.equal(
        await nestedRow.locator('[data-row-action="edit"]').count(),
        0,
        'the nested element has no edit action',
      )
      let rowIds = await page
        .locator('[data-item-id]')
        .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-item-id')))
      assert.equal(rowIds.length, 2)
      assert.equal(rowIds[0], 't1', 'the new element is appended after existing items')
      let nestedId = await nestedRow.getAttribute('data-item-id')
      assert.ok(nestedId && nestedId.length > 0)
      assert.equal(rowIds[1], nestedId)

      // Mark the initially-open inner item (Brot) done; the host list autosaves
      // the changed nested snapshot and the nested progress updates.
      let brotRow = nestedBlock.locator('[data-nested-item]').filter({ hasText: 'Brot' })
      let brotCheckbox = brotRow.locator('input[type="checkbox"]')
      assert.equal(await brotCheckbox.isChecked(), false)
      let saveResponse = page.waitForResponse(
        (candidate) =>
          candidate.url().includes(`/lists/${target.id}`) &&
          candidate.request().method() === 'PATCH',
        { timeout: 15_000 },
      )
      await brotCheckbox.click()
      assert.equal((await saveResponse).status(), 200, 'toggling nested done must save')
      await brotCheckbox.waitFor({ state: 'visible', timeout: 5000 })
      assert.equal(await brotCheckbox.isChecked(), true)
      assert.ok(
        await nestedRow.evaluate((element) => element.textContent?.includes('2 erledigt') ?? false),
        'the nested header shows the done count',
      )

      // Reload from the persisted row: the nested snapshot and its done state
      // must survive SSR serialization and hydration.
      await page.reload()
      await page.locator('[data-item-id="t1"]').waitFor({ timeout: 15_000 })
      await page
        .locator('[data-lists-ready="true"]')
        .waitFor({ state: 'attached', timeout: 15_000 })
      let reloadedRow = page.locator('[data-item-kind="list"]')
      await reloadedRow.waitFor({ timeout: 15_000 })
      let reloadedBlock = reloadedRow.locator('[data-nested-list]')
      assert.ok((await reloadedRow.innerText()).includes(sourceTitle))
      assert.ok((await reloadedBlock.innerText()).includes('Milch'))
      assert.ok((await reloadedBlock.innerText()).includes('Brot'))
      let reloadedBrot = reloadedBlock
        .locator('[data-nested-item]')
        .filter({ hasText: 'Brot' })
        .locator('input[type="checkbox"]')
      assert.equal(await reloadedBrot.isChecked(), true, 'nested done state persists')

      let targetRow = await pool.query('SELECT list FROM lists WHERE id = $1', [target.id])
      let persisted = targetRow.rows[0]!.list as Array<Record<string, unknown>>
      assert.equal(persisted.length, 2)
      assert.equal(persisted[0]!.label, 'Bestehend')
      assert.equal(persisted[1]!.kind, 'list')
      assert.equal(persisted[1]!.label, sourceTitle)
      let copied = persisted[1]!.items as Array<Record<string, unknown>>
      assert.equal(copied.length, 2)
      assert.equal(copied[0]!.label, 'Milch')
      assert.equal(copied[0]!.done, true)
      assert.equal(copied[0]!.priority, 'high')
      assert.notEqual(copied[0]!.id, 's1', 'copied items get fresh ids')
      assert.notEqual(copied[1]!.id, 's2')
      assert.equal(copied[1]!.done, true, 'toggled nested done state is persisted')

      let sourceRow = await pool.query('SELECT list, updated_at FROM lists WHERE id = $1', [
        source.id,
      ])
      assert.deepEqual(sourceRow.rows[0]!.list, sourceItems, 'source list stays untouched')
    } finally {
      await pool.query('DELETE FROM lists WHERE id = ANY($1::int[])', [[source.id, target.id]])
    }
  })
})
