import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'
import type { Page } from 'playwright'

import { router } from '../../test-router.ts'
import { initializeAppDatabase } from '../../db.ts'
import { pool } from '../../../test/pool.ts'
import { createAuthCookieWithCsrfForUser, isFirefox } from '../../../test/utils.ts'

// ---------------------------------------------------------------------------
// /lists editor behavior (client entry e2e).
//
// Keeps only the flows that a browser component test cannot prove:
//  - creating a list through "+ Liste hinzufügen" (real Frame reload + row),
//  - the unsaved-draft lifecycle across a real Frame navigation,
//  - one representative autosave round trip (hydrated client -> debounced PATCH
//    -> real server -> database row),
//  - the one-shot sort control, whose native <select> change event does not
//    reach the remix handler from a synthetic dispatch, so it needs
//    Playwright's trusted selectOption in a real page.
//
// The remaining DOM behavior lives in the browser suite:
// public/lists-autosave.test.browser.tsx (title/item autosave payloads,
// clear-completed + undo) and public/lists-draft.test.browser.tsx (draft
// restore/discard). The pure transitions are in public/lists-state.test.ts.
//
// Like the sibling e2e files, `fill()` does not fire the remix `on('input')`
// handler, so text is typed with real keystrokes; mutations are driven through
// the always-visible header/toolbar controls (not the hover-reveal action
// cluster), and DB fixtures are seeded and removed by the test itself.
// ---------------------------------------------------------------------------

function itemsJson(rows: Array<{ id: string; label: string; done?: boolean }>): string {
  return JSON.stringify(rows)
}

async function listItems(
  listId: number,
): Promise<Array<{ id: string; label: string; done?: boolean }>> {
  let row = await pool.query('SELECT list FROM lists WHERE id = $1', [listId])
  return row.rows[0]!.list as Array<{ id: string; label: string; done?: boolean }>
}

async function readListTitle(listId: number): Promise<string | null> {
  let row = await pool.query('SELECT title FROM lists WHERE id = $1', [listId])
  return (row.rows[0]?.title as string | undefined) ?? null
}

// Ordered item ids as rendered by the editor (DOM order).
async function readItemIds(page: { evaluate: Function }): Promise<string[]> {
  return (await page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-item-id]')).map((r) =>
      r.getAttribute('data-item-id'),
    ),
  )) as string[]
}

// Use real keystrokes: this exercises the runtime's pre-hydration replay (#12294)
// and marks the editor dirty. The readiness wait below removes the hydration race;
// a typed value that still fails to settle is a real regression, not a flake.
async function typeInto(
  page: Pick<Page, 'locator' | 'waitForFunction'>,
  selector: string,
  value: string,
  opts: { delay?: number; settleMs?: number } = {},
) {
  // Wait for the existing hydrated-editor marker before typing: a keystroke
  // sent into the pre-hydration DOM is replayed by the runtime, but a frame
  // reload mid-replay can drop it (the recorded Chromium `waitForFunction`
  // flake). `data-lists-ready` is on the card root, so it exists for empty and
  // new lists too.
  await page.locator('[data-lists-ready="true"]').waitFor({ state: 'attached', timeout: 15_000 })
  let field = page.locator(selector)
  await field.click()
  await field.press('Control+a')
  await field.pressSequentially(value, { delay: opts.delay ?? 5 })
  await page.waitForFunction(
    ({ selector: wantedSelector, value: wantedValue }: { selector: string; value: string }) =>
      (document.querySelector(wantedSelector) as HTMLInputElement | null)?.value === wantedValue,
    { selector, value },
    { timeout: opts.settleMs ?? 5000 },
  )
}

// ---------------------------------------------------------------------------
// New-list creation through the "+ Liste hinzufügen" button.
// ---------------------------------------------------------------------------

describe('lists new-list creation', () => {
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

  it('creates a titled list via "+ Liste hinzufügen" and navigates to it', async (t) => {
    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: adminCookie.slice(8), url: server.baseUrl }])

    await page.goto('/lists?new=1')
    await page.locator('#lists-title').waitFor({ timeout: 15_000 })

    // A brand-new list must never claim to be saved.
    assert.equal(
      await page.locator('span[role="status"]').innerText(),
      'Nicht gespeichert',
      'an unsaved new list must show the "Nicht gespeichert" pill',
    )

    let title = `Erstellt ${Date.now()}`
    await typeInto(page, '#lists-title', title)

    // The create button is only valid once a name exists; the helper hint
    // flips to the ready state.
    await page.locator('button:has-text("+ Liste hinzufügen")').click()

    // The frame reloads onto /lists?load=<newId>; wait for the new list's title
    // to hydrate and the status pill to flip to saved.
    // The typed title is already in the input before the create POST resolves, so
    // waiting on it alone does not prove the frame reloaded. Wait for the saved
    // pill too, otherwise the assertion races the editor's re-hydration.
    await page.waitForFunction(
      (expected) => {
        let titleInput = document.querySelector('#lists-title') as HTMLInputElement | null
        let pill = document.querySelector('span[role="status"]')
        return titleInput?.value === expected && pill?.textContent?.trim() === 'Gespeichert'
      },
      title,
      { timeout: 15_000 },
    )
    assert.equal(
      await page.locator('span[role="status"]').innerText(),
      'Gespeichert',
      'a created list must show the "Gespeichert" pill',
    )

    // The row must exist in the database and show up in the sidebar.
    let rows = (
      await pool.query('SELECT id FROM lists WHERE user_id = $1 AND title = $2', [
        adminUserId,
        title,
      ])
    ).rows as { id: number }[]
    assert.equal(rows.length, 1, 'exactly one list row must be created')
    let newId = Number(rows[0]!.id)
    try {
      await page.locator(`[data-list-id="${newId}"]`).waitFor({ timeout: 15_000 })
    } finally {
      await pool.query('DELETE FROM lists WHERE id = $1', [newId])
    }
  })

  it('restores an unsaved new-list draft after navigating away and discards it', async (t) => {
    let now = Date.now()
    let seeded = await pool.query(
      'INSERT INTO lists (user_id, title, description, list, created_at, updated_at) VALUES ($1, $2, $3, $4::jsonb, $5, $5) RETURNING id',
      [adminUserId, `Draft target ${now}`, '', '[]', now],
    )
    let targetId = Number(seeded.rows[0]!.id as number)
    try {
      let server = await createTestServer((request) => router.fetch(request))
      let page = await t.serve(server)
      await page
        .context()
        .addCookies([{ name: 'session', value: adminCookie.slice(8), url: server.baseUrl }])

      await page.goto('/lists?new=1')
      await page.locator('#lists-title').waitFor({ timeout: 15_000 })

      let draftTitle = `Entwurf ${Date.now()}`
      await typeInto(page, '#lists-title', draftTitle)

      // Leave the draft behind by opening a real list. Scope to the row's
      // title link: the same row also carries the PDF-export link in its
      // actions menu, so a bare `a` selector is ambiguous in strict mode.
      await page.locator(`[data-list-id="${targetId}"] a[href*="load="]`).click()
      await page.waitForFunction(
        (expected) =>
          (document.querySelector('#lists-title') as HTMLInputElement)?.value === expected,
        `Draft target ${now}`,
        { timeout: 15_000 },
      )

      // Return to a fresh new list: the draft must come back with the banner.
      await page.locator('a[href*="new=1"]').first().click()
      await page.getByText('Ein ungespeicherter Entwurf wurde wiederhergestellt.').waitFor({
        timeout: 15_000,
      })

      // The restored title must be pushed into the uncontrolled title input.
      await page.waitForFunction(
        (expected) =>
          (document.querySelector('#lists-title') as HTMLInputElement)?.value === expected,
        draftTitle,
        { timeout: 15_000 },
      )
      assert.equal(
        await page.inputValue('#lists-title'),
        draftTitle,
        'the unsaved draft title must be restored',
      )

      // Discarding resets the editor to a clean empty new list.
      await page.locator('button:has-text("Entwurf verwerfen")').click()
      assert.equal(await page.inputValue('#lists-title'), '', 'discarding must clear the title')
      assert.equal(
        await page.locator('button:has-text("Entwurf verwerfen")').count(),
        0,
        'the draft banner must disappear after discarding',
      )
      assert.equal(
        await page.locator('span[role="status"]').innerText(),
        'Nicht gespeichert',
        'a discarded draft returns to the clean new-list state',
      )
    } finally {
      await pool.query('DELETE FROM lists WHERE id = $1', [targetId])
    }
  })
})

// ---------------------------------------------------------------------------
// Autosave persistence after the 1.5s debounce.
// ---------------------------------------------------------------------------

describe('lists autosave persistence', () => {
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

  // The single representative round trip: two different client mutations (a
  // title edit and an item added through Enter) ride the same debounced PATCH and
  // must both reach the real server and database. The per-mutation DOM behavior
  // and request payloads are asserted in the browser suite; repeating the
  // server half for every mutation lives here once.
  it('persists client edits to the server after the autosave debounce', async (t) => {
    let now = Date.now()
    let seeded = await pool.query(
      'INSERT INTO lists (user_id, title, description, list, created_at, updated_at) VALUES ($1, $2, $3, $4::jsonb, $5, $5) RETURNING id',
      [adminUserId, `Autosave ${now}`, '', '[]', now],
    )
    let listId = Number(seeded.rows[0]!.id as number)
    try {
      let server = await createTestServer((request) => router.fetch(request))
      let page = await t.serve(server)
      await page
        .context()
        .addCookies([{ name: 'session', value: adminCookie.slice(8), url: server.baseUrl }])

      await page.goto(`/lists?load=${listId}`)
      await page.waitForFunction(
        (expected) =>
          (document.querySelector('#lists-title') as HTMLInputElement)?.value === expected,
        `Autosave ${now}`,
        { timeout: 15_000 },
      )

      let marker = `Autosave ${Date.now()}`
      let label = `autosave item ${Date.now()}`
      let saved = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          new URL(response.url()).pathname === `/lists/${listId}` &&
          (response.request().postData() ?? '').includes(label),
        { timeout: 15_000 },
      )
      await typeInto(page, '#lists-title', marker)

      let newItem = page.locator('textarea[placeholder="Neues Element eingeben…"]')
      await newItem.waitFor({ timeout: 15_000 })
      await newItem.click()
      await newItem.pressSequentially(label, { delay: 10 })
      await newItem.press('Enter')
      await page.locator('[data-item-id]', { hasText: label }).waitFor({ timeout: 15_000 })

      await saved
      assert.equal(
        await readListTitle(listId),
        marker,
        'the typed title must autosave after the debounce',
      )
      let items = await listItems(listId)
      assert.equal(items.length, 1, 'the added item must autosave into the database')
      assert.equal(items[0]!.label, label)
    } finally {
      await pool.query('DELETE FROM lists WHERE id = $1', [listId])
    }
  })
})

// ---------------------------------------------------------------------------
// Inline row editing (double-click opens the edit textarea).
// ---------------------------------------------------------------------------

describe('lists inline row editing', () => {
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

  it('positions the caret with a mouse click after double-clicking a row', async (t) => {
    let now = Date.now()
    let label =
      'Alpha Bravo Charlie Delta Echo Foxtrot Golf Hotel India Juliett Kilo Lima Mike November'
    let seeded = await pool.query(
      'INSERT INTO lists (user_id, title, description, list, created_at, updated_at) VALUES ($1, $2, $3, $4::jsonb, $5, $5) RETURNING id',
      [adminUserId, `Inline edit ${now}`, '', itemsJson([{ id: 'caret-a', label }]), now],
    )
    let listId = Number(seeded.rows[0]!.id as number)
    try {
      let server = await createTestServer((request) => router.fetch(request))
      let page = await t.serve(server)
      await page
        .context()
        .addCookies([{ name: 'session', value: adminCookie.slice(8), url: server.baseUrl }])

      await page.goto(`/lists?load=${listId}`)
      await page
        .locator('[data-lists-ready="true"]')
        .waitFor({ state: 'attached', timeout: 15_000 })
      let labelSpan = page.locator(
        '[data-item-id="caret-a"] span[title="Doppelklick zum Bearbeiten"]',
      )
      await labelSpan.waitFor({ timeout: 15_000 })
      await labelSpan.dblclick()

      let row = page.locator('[data-item-id="caret-a"]')
      let textarea = row.locator('textarea')
      await textarea.waitFor({ timeout: 15_000 })
      // Firefox refuses to place a caret in a text field inside a draggable
      // ancestor; the editing row must relinquish native dragging.
      assert.equal(
        await row.getAttribute('draggable'),
        'false',
        'the row being edited must not be draggable',
      )

      let box = await textarea.boundingBox()
      assert.ok(box, 'the edit textarea must have a layout box')
      await textarea.click({ position: { x: Math.round(box!.width * 0.6), y: 12 } })
      let caret = await page.evaluate(() => {
        let input = document.querySelector<HTMLTextAreaElement>(
          '[data-item-id="caret-a"] textarea',
        )!
        return {
          focused: document.activeElement === input,
          start: input.selectionStart,
          length: input.value.length,
        }
      })
      assert.equal(caret.focused, true, 'clicking the editor must focus it')
      assert.ok(
        caret.start > 0 && caret.start < caret.length,
        `clicking the editor must place the caret at the pointer, got ${caret.start}/${caret.length}`,
      )
    } finally {
      await pool.query('DELETE FROM lists WHERE id = $1', [listId])
    }
  })
})

// ---------------------------------------------------------------------------
// View-only sort control (A–Z). It must never rewrite the persisted order.
// ---------------------------------------------------------------------------

describe('lists sort control', () => {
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

  it('applies A–Z as a view-only sort and leaves the persisted order untouched', async (t) => {
    let now = Date.now()
    let seeded = await pool.query(
      'INSERT INTO lists (user_id, title, description, list, created_at, updated_at) VALUES ($1, $2, $3, $4::jsonb, $5, $5) RETURNING id',
      [
        adminUserId,
        `Sort ${now}`,
        '',
        itemsJson([
          { id: 'sort-b', label: 'Bravo' },
          { id: 'sort-a', label: 'Alpha' },
          { id: 'sort-c', label: 'Charlie' },
        ]),
        now,
      ],
    )
    let listId = Number(seeded.rows[0]!.id as number)
    try {
      let server = await createTestServer((request) => router.fetch(request))
      let page = await t.serve(server)
      await page
        .context()
        .addCookies([{ name: 'session', value: adminCookie.slice(8), url: server.baseUrl }])

      await page.goto(`/lists?load=${listId}`)
      await page.waitForFunction(
        () => document.querySelectorAll('[data-item-id]').length === 3,
        undefined,
        { timeout: 15_000 },
      )

      // Seed order is insertion order.
      assert.deepEqual(await readItemIds(page), ['sort-b', 'sort-a', 'sort-c'])

      // Drive the native <select> with Playwright's selectOption. This reaches
      // the remix `on('change')` handler in Chromium, but in Firefox a synthetic
      // change on a native select does not reach the handler (the same family of
      // Playwright synthetic-event unreliability the sibling e2e files document),
      // so this behavior is scoped to Chromium only.
      if (isFirefox(page)) {
        // Firefox smoke check: the sort control still renders; the view-only
        // behavior is covered by the chromium project and the browser suite.
        assert.ok((await page.locator('select[aria-label="Sortieren"]').count()) === 1)
        return
      }
      await page
        .locator('[data-lists-ready="true"]')
        .waitFor({ state: 'attached', timeout: 15_000 })
      await page.selectOption('select[aria-label="Sortieren"]', 'az')

      // The client reorders only the rendered view; wait for the DOM order it
      // produces instead of retrying the interaction.
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll('[data-item-id]')]
            .map((el) => el.getAttribute('data-item-id'))
            .join(',') === 'sort-a,sort-b,sort-c',
        undefined,
        { timeout: 15_000 },
      )
      let domIds = await readItemIds(page)
      assert.deepEqual(domIds, ['sort-a', 'sort-b', 'sort-c'], 'A–Z must reorder the view by label')
      assert.equal(await page.locator('[data-view-only-hint]').count(), 1)
      assert.equal(
        await page.locator('button:has-text("Rückgängig")').count(),
        0,
        'a view-only sort must not offer undo',
      )
      assert.equal(
        await page.locator('[data-save-status]').innerText(),
        'Gespeichert',
        'a view-only sort must not mark the list dirty',
      )

      // Past the autosave debounce: the persisted order must still be the
      // original insertion order.
      await page.waitForTimeout(1800)
      assert.deepEqual(
        (await listItems(listId)).map((item) => item.id),
        ['sort-b', 'sort-a', 'sort-c'],
        'the view-only sort must not PATCH a reordered list',
      )

      // Manual restores the persisted order and removes the view-only marker.
      await page.selectOption('select[aria-label="Sortieren"]', 'manual')
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll('[data-item-id]')]
            .map((el) => el.getAttribute('data-item-id'))
            .join(',') === 'sort-b,sort-a,sort-c',
        undefined,
        { timeout: 5_000 },
      )
      assert.equal(await page.locator('[data-view-only-hint]').count(), 0)
    } finally {
      await pool.query('DELETE FROM lists WHERE id = $1', [listId])
    }
  })
})
