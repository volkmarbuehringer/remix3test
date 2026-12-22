import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'
import type { Locator } from 'playwright'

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
      assert.equal(
        await nestedBlock.locator('[data-nested-item-menu-button]').count(),
        2,
        'each nested row exposes its own ... menu',
      )
      assert.equal(
        await nestedBlock.locator('[data-row-action="edit"]').count(),
        0,
        'nested rows stay non-editable',
      )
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

  it('moves and deletes nested inner items through their ... menu and persists', async (t) => {
    let token = String(Date.now())
    let targetTitle = `${TITLE_PREFIX}menu-${token}`
    let target = await seedList(targetTitle, 'Ziel', [
      { id: 't1', label: 'Bestehend' },
      {
        id: 'n1',
        label: 'Einkaufen',
        kind: 'list',
        items: [
          { id: 'c1', label: 'Milch' },
          { id: 'c2', label: 'Brot' },
          { id: 'c3', label: 'Käse' },
        ],
      },
    ])
    let nestedIds = (block: Locator) =>
      block
        .locator('[data-nested-item]')
        .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-nested-item')))

    try {
      let server = await createTestServer((request) => router.fetch(request))
      let page = await t.serve(server)
      await page
        .context()
        .addCookies([{ name: 'session', value: adminCookie.slice(8), url: server.baseUrl }])

      await page.goto(`/lists?load=${target.id}`)
      await page
        .locator('[data-lists-ready="true"]')
        .waitFor({ state: 'attached', timeout: 15_000 })
      let nested = page.locator('[data-item-id="n1"] [data-nested-list]')
      await nested.locator('[data-nested-item="c2"]').waitFor({ timeout: 15_000 })
      assert.deepEqual(await nestedIds(nested), ['c1', 'c2', 'c3'])

      // Rename Milch through its nested menu.
      await nested.locator('[data-nested-item="c1"] [data-nested-item-menu-button]').click()
      let renameMenu = page.locator('[data-nested-item-menu="c1"]')
      await renameMenu.waitFor({ timeout: 5000 })
      await renameMenu.locator('[data-nested-row-action="edit"]').click()
      let editInput = page.locator('[data-nested-item="c1"] [data-nested-edit-input]')
      await editInput.waitFor({ timeout: 5000 })
      assert.equal(await editInput.inputValue(), 'Milch')
      assert.equal(
        await page.locator('[data-item-id="n1"]').getAttribute('draggable'),
        'false',
        'the draggable row releases the pointer gesture while its nested editor is open',
      )
      // Put the caret at the end, then click inside the field near the start:
      // the mouse click itself must reposition the caret.
      let textLength = (await editInput.inputValue()).length
      await editInput.evaluate((element: HTMLTextAreaElement) => {
        element.focus()
        element.setSelectionRange(element.value.length, element.value.length)
      })
      let editBox = await editInput.boundingBox()
      assert.ok(editBox, 'the nested editor must be laid out')
      await page.mouse.click(editBox!.x + 20, editBox!.y + 12)
      let selection = await editInput.evaluate(
        (element: HTMLTextAreaElement) => element.selectionStart,
      )
      assert.ok(
        selection < textLength,
        `clicking inside the nested edit box positions the caret (got ${selection} of ${textLength})`,
      )
      await editInput.fill('Bio-Milch')
      let renameResponse = page.waitForResponse(
        (response) =>
          response.url().includes(`/lists/${target.id}`) && response.request().method() === 'PATCH',
        { timeout: 15_000 },
      )
      await page.locator('[data-nested-item="c1"] [data-nested-edit-action="save"]').click()
      assert.equal((await renameResponse).status(), 200, 'renaming a nested row must save')
      await page
        .locator('[data-nested-item="c1"]')
        .filter({ hasText: 'Bio-Milch' })
        .waitFor({ timeout: 5000 })

      // Move Brot one step up inside the nested list.
      await nested.locator('[data-nested-item="c2"] [data-nested-item-menu-button]').click()
      let moveMenu = page.locator('[data-nested-item-menu="c2"]')
      await moveMenu.waitFor({ timeout: 5000 })
      let moveResponse = page.waitForResponse(
        (response) =>
          response.url().includes(`/lists/${target.id}`) && response.request().method() === 'PATCH',
        { timeout: 15_000 },
      )
      await moveMenu.locator('[data-nested-row-action="up"]').click()
      assert.equal((await moveResponse).status(), 200, 'moving a nested row must save')
      await page.locator('[data-item-id="n1"] [data-nested-item="c2"]').waitFor({ timeout: 5000 })
      assert.deepEqual(await nestedIds(nested), ['c2', 'c1', 'c3'])

      // Delete Käse through its menu.
      await nested.locator('[data-nested-item="c3"] [data-nested-item-menu-button]').click()
      let deleteMenu = page.locator('[data-nested-item-menu="c3"]')
      await deleteMenu.waitFor({ timeout: 5000 })
      let deleteResponse = page.waitForResponse(
        (response) =>
          response.url().includes(`/lists/${target.id}`) && response.request().method() === 'PATCH',
        { timeout: 15_000 },
      )
      await deleteMenu.locator('[data-nested-row-action="delete"]').click()
      assert.equal((await deleteResponse).status(), 200, 'deleting a nested row must save')
      await nested.locator('[data-nested-item="c3"]').waitFor({ state: 'detached', timeout: 5000 })
      assert.deepEqual(await nestedIds(nested), ['c2', 'c1'])

      // Reload to prove the nested mutations were persisted.
      await page.reload()
      await page.locator('[data-item-id="t1"]').waitFor({ timeout: 15_000 })
      await page
        .locator('[data-lists-ready="true"]')
        .waitFor({ state: 'attached', timeout: 15_000 })
      let reloaded = page.locator('[data-item-id="n1"] [data-nested-list]')
      await reloaded.locator('[data-nested-item="c2"]').waitFor({ timeout: 15_000 })
      assert.deepEqual(await nestedIds(reloaded), ['c2', 'c1'])

      let targetRow = await pool.query('SELECT list FROM lists WHERE id = $1', [target.id])
      let persisted = targetRow.rows[0]!.list as Array<Record<string, unknown>>
      let persistedNested = persisted[1]!.items as Array<Record<string, unknown>>
      assert.deepEqual(
        persistedNested.map((entry) => entry.id),
        ['c2', 'c1'],
      )
      assert.equal(persistedNested[1]!.label, 'Bio-Milch', 'the renamed nested label persists')

      // Add a new element through the nested list composer.
      let composerInput = reloaded.locator('[data-nested-new-item-input="n1"]')
      await composerInput.waitFor({ timeout: 5000 })
      await composerInput.fill('Test')
      assert.equal(
        await page.locator('[data-item-id="n1"]').getAttribute('draggable'),
        'false',
        'focusing the nested composer releases the draggable host row',
      )
      await composerInput.evaluate((element: HTMLTextAreaElement) => {
        element.focus()
        element.setSelectionRange(element.value.length, element.value.length)
      })
      let composerBox = await composerInput.boundingBox()
      assert.ok(composerBox, 'the nested composer must be laid out')
      await page.mouse.click(composerBox!.x + 20, composerBox!.y + 12)
      let composerSelection = await composerInput.evaluate(
        (element: HTMLTextAreaElement) => element.selectionStart,
      )
      assert.ok(
        composerSelection < 4,
        `clicking inside the nested composer positions the caret (got ${composerSelection})`,
      )
      await composerInput.fill('Butter')
      let addResponse = page.waitForResponse(
        (response) =>
          response.url().includes(`/lists/${target.id}`) && response.request().method() === 'PATCH',
        { timeout: 15_000 },
      )
      await reloaded.locator('[data-nested-add-item="n1"]').click()
      assert.equal((await addResponse).status(), 200, 'adding a nested row must save')
      await reloaded
        .locator('[data-nested-item]')
        .filter({ hasText: 'Butter' })
        .waitFor({ timeout: 5000 })
      assert.equal(await composerInput.inputValue(), '', 'the nested composer clears after adding')
      assert.equal(await reloaded.locator('[data-nested-item]').count(), 3)

      // Reload again to prove the appended nested item was persisted.
      await page.reload()
      await page.locator('[data-item-id="t1"]').waitFor({ timeout: 15_000 })
      await page
        .locator('[data-lists-ready="true"]')
        .waitFor({ state: 'attached', timeout: 15_000 })
      let reloadedAgain = page.locator('[data-item-id="n1"] [data-nested-list]')
      await reloadedAgain
        .locator('[data-nested-item]')
        .filter({ hasText: 'Butter' })
        .waitFor({ timeout: 15_000 })
      assert.equal(await reloadedAgain.locator('[data-nested-item]').count(), 3)

      let targetRowAfterAdd = await pool.query('SELECT list FROM lists WHERE id = $1', [target.id])
      let persistedAfterAdd = targetRowAfterAdd.rows[0]!.list as Array<Record<string, unknown>>
      let persistedNestedAfterAdd = persistedAfterAdd[1]!.items as Array<Record<string, unknown>>
      assert.equal(persistedNestedAfterAdd.length, 3)
      assert.equal(persistedNestedAfterAdd[2]!.label, 'Butter')
      assert.ok(typeof persistedNestedAfterAdd[2]!.id === 'string')
      assert.notEqual(persistedNestedAfterAdd[2]!.id, persistedNested[0]!.id)
      assert.notEqual(persistedNestedAfterAdd[2]!.id, persistedNested[1]!.id)
    } finally {
      await pool.query('DELETE FROM lists WHERE id = $1', [target.id])
    }
  })
})
