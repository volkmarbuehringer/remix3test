import { describe, it, before, afterEach } from 'remix/test'
import * as assert from 'remix/assert'

import { router } from '../../test-router.ts'
import { initializeAppDatabase } from '../../db.ts'
import { pool } from '../../../test/pool.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'
import { readSessionId, sessionStorage } from '../../middleware/session.ts'

const BASE = 'https://remix.run'
const LISTS_URL = BASE + '/admin/lists'

describe('Admin Lists Controller', () => {
  let adminCookie: string
  let adminCsrfToken: string
  let userCookie: string

  before(async () => {
    await initializeAppDatabase()

    let adminAuth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    if (!adminAuth?.cookie) {
      throw new Error('Failed to create admin session')
    }
    adminCookie = adminAuth.cookie
    adminCsrfToken = adminAuth.csrfToken

    let userAuth = await createAuthCookieWithCsrfForUser('user@newapp.com')
    if (!userAuth?.cookie) {
      throw new Error('Failed to create user session')
    }
    userCookie = userAuth.cookie
  })

  afterEach(async () => {
    await pool.query("DELETE FROM lists WHERE description LIKE 'test-admin-%'")
  })

  async function insertList(
    title: string,
    description: string,
    items: Array<{ id: string; label: string }> = [],
    ownerEmail?: string,
  ): Promise<number> {
    let now = Date.now()
    let ownerId: number | null = null
    if (ownerEmail) {
      let owner = await pool.query('SELECT id FROM users WHERE email = $1', [ownerEmail])
      ownerId = (owner.rows[0]?.id as number) ?? null
      assert.ok(ownerId !== null, `seed user ${ownerEmail} must exist`)
    }
    let result = await pool.query(
      'INSERT INTO lists (user_id, title, description, list, created_at, updated_at) VALUES ($1, $2, $3, $4::jsonb, $5, $5) RETURNING id',
      [ownerId, title, description, JSON.stringify(items), now],
    )
    return result.rows[0].id as number
  }

  function gridBody(csrf: string, extra: Record<string, string> = {}): URLSearchParams {
    return new URLSearchParams({
      _csrf: csrf,
      _offset: '',
      _sort: '',
      _order: '',
      _filter: '',
      ...extra,
    })
  }

  async function readFlash(): Promise<string | undefined> {
    let rawSid = await readSessionId(adminCookie)
    let session = await sessionStorage.read(rawSid)
    return session.get('error') as string | undefined
  }

  async function readSuccessFlash(): Promise<string | undefined> {
    let rawSid = await readSessionId(adminCookie)
    let session = await sessionStorage.read(rawSid)
    return session.get('success') as string | undefined
  }

  describe('index (GET /admin/lists)', () => {
    it('returns 200 for admin users', async () => {
      let response = await router.fetch(LISTS_URL, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes('Gespeicherte Listen'))
    })

    it('returns 403 for non-admin users', async () => {
      let response = await router.fetch(LISTS_URL, {
        headers: { Cookie: userCookie },
      })
      assert.equal(response.status, 403)
    })

    it('returns 302 for unauthenticated requests (redirects to login)', async () => {
      let response = await router.fetch(LISTS_URL)
      assert.equal(response.status, 302)
    })

    it('supports sorting by title', async () => {
      let response = await router.fetch(LISTS_URL + '?sort=title&order=asc', {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
    })

    it('filters rows by the filter param', async () => {
      await insertList('Filter Me', 'test-admin-filter-target')
      let response = await router.fetch(LISTS_URL + '?filter=filter-target', {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes('test-admin-filter-target'))
    })

    it('renders the inline edit panel when ?editing is set', async () => {
      let id = await insertList('Edit Row', 'test-admin-edit')
      let response = await router.fetch(LISTS_URL + '?editing=' + id, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes('Liste bearbeiten'))
      assert.ok(
        text.includes(`data-rmx-key="admin-list-edit-${id}"`),
        'the edit panel must reset when another record is opened',
      )
      assert.ok(
        text.includes('data-dirty-form-guard'),
        'edit panel should include the unsaved-changes guard',
      )
      // Guide 11 §"Use other HTTP methods": the browser submits POST and the
      // method override selects the PUT route. Pin the rendered override field.
      assert.ok(
        text.includes('method="POST"') && text.includes('name="_method" value="PUT"'),
        'the edit form must submit POST with the _method override',
      )
      assert.ok(text.includes('name="_csrf"'), 'the edit form must carry the CSRF token')
    })

    it('ignores a non-integer ?editing value instead of failing the query', async () => {
      let response = await router.fetch(LISTS_URL + '?editing=1.5', {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200, 'a fractional id must not reach the int4 comparison')
      let text = await response.text()
      assert.ok(!text.includes('Liste bearbeiten'), 'no edit panel for an invalid id')
    })

    it('defaults to updated_at descending so the active sort matches a visible column', async () => {
      await insertList('Sort Row', 'test-admin-sort')
      let response = await router.fetch(LISTS_URL, { headers: { Cookie: adminCookie } })
      let text = await response.text()
      assert.ok(
        text.includes('aria-sort="descending"'),
        'default sort column should report aria-sort=descending',
      )
      assert.ok(
        text.includes('sort=updated_at'),
        'the visible Aktualisiert column should carry the default sort link',
      )
    })

    it('keeps a desktop column floor while narrow viewports use cards', async () => {
      await insertList('Min Width Row', 'test-admin-minwidth')
      let response = await router.fetch(LISTS_URL, { headers: { Cookie: adminCookie } })
      let text = await response.text()
      assert.ok(
        text.includes('min-width: 880px'),
        'the desktop grid must keep a floor wide enough for its seven columns',
      )
      assert.ok(
        text.includes('data-label="Aktionen"'),
        'the card layout needs labelled cells so actions stay identifiable',
      )
    })

    it('renders the item-count filter tabs and refresh action', async () => {
      let response = await router.fetch(LISTS_URL, { headers: { Cookie: adminCookie } })
      let text = await response.text()
      assert.ok(text.includes('Mit Elementen'), 'items filter tab should render')
      assert.ok(text.includes('Leer'), 'empty filter tab should render')
      assert.ok(text.includes('status=items'), 'tabs should link to the items filter')
      assert.ok(text.includes('status=empty'), 'tabs should link to the empty filter')
      assert.ok(text.includes('Aktualisieren'), 'toolbar should offer a refresh action')
    })

    it('shows the filtered result total and numbered page links', async () => {
      let token = 'test-admin-pages-' + Date.now()
      for (let i = 0; i < 12; i++) {
        await insertList('Page Row ' + i, token + '-' + i)
      }

      let response = await router.fetch(LISTS_URL + '?filter=' + encodeURIComponent(token), {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes('data-pagination-info'), 'footer info should be a live-region source')
      assert.ok(text.includes('von 12 Listen'), 'footer should show the filtered total')
      assert.ok(text.includes('Seite 1 von 2'), 'footer should show the page count')
      assert.ok(text.includes('offset=10'), 'numbered page 2 should link to offset 10')
      assert.ok(text.includes('aria-label="Seite 2"'), 'numbered page links should be labelled')
    })

    it('explains a stale page and links back to the first page', async () => {
      let token = 'test-admin-stale-' + Date.now()
      for (let i = 0; i < 12; i++) {
        await insertList('Stale Row ' + i, token + '-' + i)
      }

      let response = await router.fetch(
        LISTS_URL + '?filter=' + encodeURIComponent(token) + '&offset=99999',
        { headers: { Cookie: adminCookie } },
      )
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(
        text.includes('Keine Listen auf dieser Seite.'),
        'a stale page must not claim the whole collection is empty',
      )
      assert.ok(text.includes('Zur ersten Seite'), 'the empty state should offer a way back')
      assert.ok(text.includes('Seite 2 von 2'), 'the footer should name the last valid page')
    })

    it('counts only the rows matching the active item filter', async () => {
      let token = 'test-admin-count-' + Date.now()
      await insertList('Count Empty', token + '-empty', [])
      await insertList('Count Filled', token + '-filled', [{ id: 'a', label: 'Widget' }])

      let response = await router.fetch(
        LISTS_URL + '?filter=' + encodeURIComponent(token) + '&status=empty',
        { headers: { Cookie: adminCookie } },
      )
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes('von 1 Liste'), 'the total must respect the item-count filter')
      assert.ok(text.includes(token + '-empty'), 'the empty row should be listed')
      assert.ok(!text.includes(token + '-filled'), 'a filled row must not appear in the empty tab')
    })

    it('renders labelled cells for the phone card layout', async () => {
      let token = 'test-admin-cards-' + Date.now()
      await insertList('Card Row', token, [{ id: 'a', label: 'Widget' }])
      let response = await router.fetch(LISTS_URL + '?filter=' + encodeURIComponent(token), {
        headers: { Cookie: adminCookie },
      })
      let text = await response.text()
      for (let label of [
        'ID',
        'Titel',
        'Besitzer',
        'Elemente',
        'Vorschau',
        'Aktualisiert',
        'Aktionen',
      ]) {
        assert.ok(text.includes('data-label="' + label + '"'), label + ' cell should be labelled')
      }
      assert.ok(text.includes('data-mobile-sort'), 'phones need their own sort controls')
    })

    it('wires the filter bar for debounced live search', async () => {
      let response = await router.fetch(LISTS_URL, { headers: { Cookie: adminCookie } })
      let text = await response.text()
      assert.ok(text.includes('data-lists-filter'), 'live search needs a stable form hook')
      assert.ok(
        text.includes('data-rmx-reset-focus="manual"'),
        'a live-search reload must not steal focus from the input',
      )
      assert.ok(text.includes('type="search"'), 'the filter should use a search input')
      assert.ok(text.includes('role="search"'), 'the filter form should expose the search role')
    })

    it('wires the filter to row title, owner email and item label suggestions', async () => {
      let token = 'test-admin-suggestions-' + Date.now()
      let title = 'Suggestion Title ' + token
      let itemLabel = 'Suggestion Item ' + token
      await insertList(
        title,
        token,
        [{ id: 'suggestion-item', label: itemLabel }],
        'user@newapp.com',
      )

      let response = await router.fetch(LISTS_URL, { headers: { Cookie: adminCookie } })
      assert.equal(response.status, 200)
      let text = await response.text()
      let filterInput = text.match(/<input[^>]*name="filter"[^>]*>/)?.[0] ?? ''

      assert.ok(
        filterInput.includes('role="combobox"'),
        'the filter field must be the autocomplete combobox',
      )
      assert.ok(
        filterInput.includes('aria-autocomplete="list"'),
        'the filter field must announce list-style autocomplete',
      )
      assert.ok(
        text.includes('filter-autocomplete.browser'),
        'the page must hydrate the shared filter autocomplete entry',
      )

      let escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      for (let [label, value] of [
        ['title fallback', title],
        ['owner email', 'user@newapp.com'],
        ['item label', itemLabel],
      ] as const) {
        assert.ok(
          new RegExp(`"suggestions":\\[[^\\]]*"${escaped(value)}"`).test(text),
          `${label} must reach the serialized suggestions`,
        )
      }
    })

    it('hides the preview/date columns and offers a close action while editing', async () => {
      let id = await insertList('Compact Row', 'test-admin-compact-' + Date.now(), [
        { id: 'a', label: 'Widget' },
      ])
      let response = await router.fetch(LISTS_URL + '?editing=' + id, {
        headers: { Cookie: adminCookie },
      })
      let text = await response.text()
      assert.ok(
        !text.includes('data-label="Vorschau"'),
        'the focused grid should drop the preview column',
      )
      assert.ok(
        !text.includes('data-label="Aktualisiert"'),
        'the focused grid should drop the date column',
      )
      assert.ok(text.includes('data-label="Aktionen"'), 'row actions must stay in the focused grid')
      assert.ok(text.includes('aria-label="Editor schließen"'), 'the editor needs a close action')
      assert.ok(
        text.includes('data-editor-autofocus-field'),
        'opening the editor should focus its title field',
      )
      assert.ok(text.includes('#' + id), 'the panel should repeat the row ID')
    })

    it('labels a list without a title instead of rendering a blank row', async () => {
      let token = 'test-admin-untitled-' + Date.now()
      await insertList('', token)
      let response = await router.fetch(LISTS_URL + '?filter=' + encodeURIComponent(token), {
        headers: { Cookie: adminCookie },
      })
      let text = await response.text()
      assert.ok(text.includes('Ohne Titel'), 'an empty title should fall back to a readable label')
    })

    it('offers sorting by item count', async () => {
      let token = 'test-admin-item-sort-' + Date.now()
      await insertList('Item Sort Row', token, [{ id: 'a', label: 'Widget' }])
      let response = await router.fetch(
        LISTS_URL + '?filter=' + encodeURIComponent(token) + '&sort=items&order=desc',
        { headers: { Cookie: adminCookie } },
      )
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes('sort=items'), 'the Elemente header should carry the sort link')
      assert.ok(
        text.includes('aria-sort="descending"'),
        'the active item-count sort should report aria-sort',
      )
    })

    it('caps the expanded element list and exposes truncated labels as tooltips', async () => {
      let token = 'test-admin-expand-' + Date.now()
      let longLabel = 'Sehr-langes-Element-' + 'x'.repeat(80)
      await insertList('Expand Row', token, [
        { id: 'a', label: longLabel },
        { id: 'b', label: 'Zweites Element' },
      ])

      let response = await router.fetch(LISTS_URL + '?filter=' + encodeURIComponent(token), {
        headers: { Cookie: adminCookie },
      })
      let text = await response.text()
      assert.ok(
        text.includes('data-lists-items-panel'),
        'the expanded list needs a capped, scrollable panel',
      )
      assert.ok(
        text.includes('data-list-item-label'),
        'expanded item labels need a truncation hook',
      )
      assert.ok(
        text.includes('title="' + longLabel + '"'),
        'the full item label should be exposed as a tooltip',
      )
    })

    it('renders accessible segmented row actions with a persistent trigger', async () => {
      await insertList('Actions Row', 'test-admin-actions', [{ id: 'a', label: 'Widget' }])
      let response = await router.fetch(LISTS_URL, { headers: { Cookie: adminCookie } })
      let text = await response.text()
      assert.ok(text.includes('In Listen öffnen'), 'row should offer an open-in-lists action')
      assert.ok(text.includes('bearbeiten"'), 'edit action should be labelled per row')
      assert.ok(text.includes('löschen"'), 'delete action should be labelled per row')
      assert.ok(text.includes('data-row-actions-trigger'), 'each row needs a persistent trigger')
      assert.ok(text.includes('aria-expanded="false"'), 'the trigger must start collapsed')
    })

    it('marks row delete forms for server-confirmed inline undo', async () => {
      await insertList('Undo Markup Row', 'test-admin-undo-markup')
      let response = await router.fetch(LISTS_URL, { headers: { Cookie: adminCookie } })
      let text = await response.text()
      assert.ok(text.includes('data-undo-delete'), 'each delete form should opt into inline undo')
      assert.ok(
        !text.includes('data-confirm='),
        'undoable deletes must not open the confirm dialog',
      )
      assert.ok(
        text.includes('data-undo-focus-region="true"'),
        'the grid needs a focus target after notice expiry',
      )
    })

    it('keeps the actions column out of the visible header and reveals it from the kebab', async () => {
      await insertList('Hover Row', 'test-admin-hover-' + Date.now())
      let response = await router.fetch(LISTS_URL, { headers: { Cookie: adminCookie } })
      let text = await response.text()
      assert.ok(
        !text.includes('>Aktionen<'),
        'the actions gutter must not paint a visible column header',
      )
      assert.ok(
        text.includes('aria-label="Aktionen"'),
        'the column should still expose an accessible header',
      )
      assert.ok(
        text.includes('data-row-actions'),
        'the row action cluster must remain the hover/focus target',
      )
      assert.ok(
        text.includes('aria-label="Zeilenaktionen"'),
        'the action cluster should be grouped for assistive tech',
      )
    })

    it('filters to empty lists with status=empty', async () => {
      await insertList('Empty Filter Row', 'test-admin-empty-filter', [])
      await insertList('Filled Filter Row', 'test-admin-filled-filter', [
        { id: 'a', label: 'Widget' },
      ])
      let response = await router.fetch(LISTS_URL + '?status=empty', {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes('test-admin-empty-filter'), 'empty list should be listed')
      assert.ok(
        !text.includes('test-admin-filled-filter'),
        'a list with items must not appear in the empty filter',
      )
    })

    it('filters to non-empty lists with status=items', async () => {
      await insertList('Empty Filter Row 2', 'test-admin-empty-filter2', [])
      await insertList('Filled Filter Row 2', 'test-admin-filled-filter2', [
        { id: 'a', label: 'Widget' },
      ])
      let response = await router.fetch(LISTS_URL + '?status=items', {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes('test-admin-filled-filter2'), 'non-empty list should be listed')
      assert.ok(
        !text.includes('test-admin-empty-filter2'),
        'an empty list must not appear in the items filter',
      )
    })

    it('ignores an unknown status value instead of filtering on it', async () => {
      await insertList('Unknown Status Row', 'test-admin-unknown-status', [])
      let response = await router.fetch(LISTS_URL + '?status=../etc/passwd', {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes('test-admin-unknown-status'), 'unknown status should not filter rows')
    })

    it('shows the owner email and marks unowned lists', async () => {
      await insertList('Owned Row', 'test-admin-owner-column', [], 'user@newapp.com')
      await insertList('Unowned Row', 'test-admin-no-owner')
      let response = await router.fetch(LISTS_URL, { headers: { Cookie: adminCookie } })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes('user@newapp.com'), 'an owned list should show its owner email')
      assert.ok(text.includes('Kein Besitzer'), 'an unowned list should be marked as ownerless')
    })

    it('links the owner to the users grid filtered by their email', async () => {
      await insertList('Owner Link Row', 'test-admin-owner-link', [], 'user@newapp.com')
      let response = await router.fetch(LISTS_URL, { headers: { Cookie: adminCookie } })
      let text = await response.text()
      assert.ok(
        text.includes('/admin/users?filter=user%40newapp.com'),
        'the owner cell should link to the users grid filtered by email',
      )
    })

    it('searches lists by owner email', async () => {
      await insertList('Owned By User', 'test-admin-owner-search-owned', [], 'user@newapp.com')
      await insertList('Owned By Admin', 'test-admin-owner-search-other', [], 'admin@newapp.com')
      let response = await router.fetch(
        LISTS_URL + '?filter=' + encodeURIComponent('user@newapp.com'),
        {
          headers: { Cookie: adminCookie },
        },
      )
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(
        text.includes('test-admin-owner-search-owned'),
        'the owner email search should find that owner’s lists',
      )
      assert.ok(
        !text.includes('test-admin-owner-search-other'),
        'the owner email search must not match another owner’s lists',
      )
    })

    it('supports sorting by owner', async () => {
      await insertList('Owner Sort Row', 'test-admin-owner-sort', [], 'admin@newapp.com')
      let response = await router.fetch(LISTS_URL + '?sort=owner&order=asc', {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes('sort=owner'), 'the Besitzer header should carry the owner sort link')
      assert.ok(
        text.includes('aria-sort="ascending"'),
        'the active owner sort should report aria-sort=ascending',
      )
    })

    it('shows the owner in the edit panel', async () => {
      let id = await insertList('Edit Owner Row', 'test-admin-edit-owner', [], 'user@newapp.com')
      let response = await router.fetch(LISTS_URL + '?editing=' + id, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes('user@newapp.com'), 'the edit panel should name the owner')
    })

    it('explains that created lists have no owner', async () => {
      let response = await router.fetch(LISTS_URL + '?creating=true', {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(
        text.includes('ohne Besitzer'),
        'the create panel should state that new lists are ownerless',
      )
    })
  })

  describe('show (GET /admin/lists/:id)', () => {
    it('resolves a stale PUT/DELETE action path to the edit panel', async () => {
      // The frame commits `/admin/lists/:id` as its address after an update or
      // delete; a reload must not 404 on the POST/PUT-only path.
      let response = await router.fetch(`${LISTS_URL}/2`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 303)
      assert.equal(response.headers.get('Location'), '/admin/lists?editing=2')
    })

    it('resolves an invalid id to the plain grid', async () => {
      let response = await router.fetch(`${LISTS_URL}/abc`, {
        headers: { Cookie: adminCookie },
      })
      assert.equal(response.status, 303)
      assert.equal(response.headers.get('Location'), '/admin/lists')
    })
  })

  describe('create (POST /admin/lists)', () => {
    it('re-renders at 400 with inline errors when title is empty', async () => {
      let body = gridBody(adminCsrfToken, { title: '', description: 'test-admin-create' })
      let response = await router.fetch(LISTS_URL, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 400, 'validation failure should re-render at 400')
      let text = await response.text()
      assert.ok(text.includes('Neue Liste'), 'create panel should render on validation error')
      assert.ok(
        /<div\b(?=[^>]*id="al-title-c-error")(?=[^>]*role="alert")[^>]*>/.test(text),
        'the field error must carry role=alert',
      )
    })

    it('creates a list and redirects with grid state and editing', async () => {
      let body = gridBody(adminCsrfToken, {
        title: 'Test List',
        description: 'test-admin-create',
        _offset: '15',
        _sort: 'title',
        _order: 'asc',
        _filter: 'garten',
      })
      let response = await router.fetch(LISTS_URL, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303)
      let location = response.headers.get('Location') || ''
      assert.ok(location.startsWith('/admin/lists'), 'should redirect to the grid list')
      assert.ok(location.includes('editing='), 'create keeps editing=<newId>')
      assert.ok(location.includes('offset=15'), 'grid state offset preserved')
      assert.ok(location.includes('sort=title'), 'grid state sort preserved')
      assert.ok(location.includes('filter=garten'), 'grid state filter preserved')
      let row = await pool.query("SELECT id FROM lists WHERE title = 'Test List'")
      assert.ok(row.rows.length >= 1, 'list row should exist')
      assert.equal(await readSuccessFlash(), 'Liste erstellt.', 'create should flash success')
    })
  })

  describe('update (PUT /admin/lists/:id)', () => {
    it('re-renders at 400 with inline errors when title is empty', async () => {
      let id = await insertList('Before', 'test-admin-update')
      let body = gridBody(adminCsrfToken, { title: '', description: 'x' })
      let response = await router.fetch(LISTS_URL + '/' + id, {
        method: 'PUT',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 400, 'validation failure should re-render at 400')
      let text = await response.text()
      assert.ok(text.includes('Liste bearbeiten'), 'edit panel should render on validation error')
      assert.ok(
        /<div\b(?=[^>]*id="al-title-error")(?=[^>]*role="alert")[^>]*>/.test(text),
        'the edit field error must carry role=alert',
      )
    })

    it('updates only title/description and preserves the items array', async () => {
      let id = await insertList('Before', 'test-admin-update', [{ id: 'a', label: 'Widget' }])
      let body = gridBody(adminCsrfToken, { title: 'After', description: 'test-admin-update2' })
      let response = await router.fetch(LISTS_URL + '/' + id, {
        method: 'PUT',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303)
      let location = response.headers.get('Location') || ''
      assert.ok(location.startsWith('/admin/lists'))
      let row = await pool.query(
        'SELECT title, description, list, user_id FROM lists WHERE id = $1',
        [id],
      )
      assert.equal(row.rows[0].title, 'After')
      assert.equal(row.rows[0].description, 'test-admin-update2')
      let listVal: unknown = row.rows[0].list
      let items = typeof listVal === 'string' ? JSON.parse(listVal) : listVal
      assert.deepEqual(items, [{ id: 'a', label: 'Widget' }], 'items array must be preserved')
      assert.equal(await readSuccessFlash(), 'Liste gespeichert.', 'update should flash success')
    })

    it('redirects with a flash error when updating a not-found row', async () => {
      let body = gridBody(adminCsrfToken, { title: 'Ghost', description: 'test-admin-ghost' })
      let response = await router.fetch(LISTS_URL + '/9999999', {
        method: 'PUT',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303)
      let location = response.headers.get('Location') || ''
      assert.ok(location.startsWith('/admin/lists'), 'not-found update should redirect to the grid')
      let err = await readFlash()
      assert.ok(err?.includes('Liste nicht gefunden'), 'flash error should be set')
    })
  })

  describe('destroy (DELETE /admin/lists/:id)', () => {
    it('soft-deletes a list, redirects to the grid and renders the undo notice', async () => {
      let id = await insertList('Delete Me', 'test-admin-delete')
      let body = gridBody(adminCsrfToken)
      let response = await router.fetch(LISTS_URL + '/' + id, {
        method: 'DELETE',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303)
      let location = response.headers.get('Location') || ''
      assert.ok(location.startsWith('/admin/lists'), 'delete should redirect to the grid')
      let row = await pool.query('SELECT deleted_at FROM lists WHERE id = $1', [id])
      assert.equal(row.rows.length, 1, 'list row stays as a tombstone for undo')
      assert.ok(row.rows[0]?.deleted_at != null, 'the list row should be soft-deleted immediately')
      assert.equal(await readSuccessFlash(), 'Liste gelöscht.', 'delete should flash success')

      let follow = await router.fetch(BASE + location, { headers: { Cookie: adminCookie } })
      let html = await follow.text()
      assert.ok(html.includes('data-undo-notice'), 'the grid redirect renders the undo notice')
      assert.ok(html.includes('Liste „Delete Me“ entfernt.'), 'the notice names the deleted row')
      assert.ok(
        html.includes(`action="/admin/lists/${id}/restore`),
        'the notice posts to the restore route',
      )
      assert.ok(html.includes('Rückgängig'), 'the notice offers an Undo button')
      assert.ok(!html.includes(`data-row-id="${id}"`), 'the deleted row is omitted from the grid')
    })

    it('restores a soft-deleted list idempotently and consumes the undo notice once', async () => {
      let filter = 'test-admin-undo-' + Date.now()
      let id = await insertList('Undo Controller List', filter)
      try {
        let deleted = await router.fetch(`${LISTS_URL}/${id}`, {
          method: 'DELETE',
          headers: {
            Cookie: adminCookie,
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Csrf-Token': adminCsrfToken,
          },
          body: gridBody(adminCsrfToken, {
            _offset: '0',
            _sort: 'title',
            _order: 'asc',
            _filter: filter,
          }).toString(),
        })
        assert.equal(deleted.status, 303)
        let gridLocation = deleted.headers.get('Location') || ''
        assert.ok(gridLocation.startsWith('/admin/lists'), 'delete redirects to the grid')

        let state = await pool.query('SELECT deleted_at FROM lists WHERE id = $1', [id])
        assert.ok(state.rows[0]?.deleted_at != null, 'the row should be soft-deleted immediately')

        let grid = await router.fetch(BASE + gridLocation, { headers: { Cookie: adminCookie } })
        let gridHtml = await grid.text()
        assert.ok(
          gridHtml.includes('data-undo-notice'),
          'the grid redirect renders the undo notice',
        )
        assert.ok(
          gridHtml.includes('Liste „Undo Controller List“ entfernt.'),
          'the notice names the deleted row',
        )
        assert.ok(
          gridHtml.includes(`action="/admin/lists/${id}/restore`),
          'the notice posts to the restore route',
        )
        assert.ok(gridHtml.includes('Rückgängig'), 'the notice offers an Undo button')
        assert.ok(!gridHtml.includes(`data-row-id="${id}"`), 'the deleted row is omitted')

        let secondGrid = await router.fetch(BASE + gridLocation, {
          headers: { Cookie: adminCookie },
        })
        assert.ok(
          !(await secondGrid.text()).includes('data-undo-notice'),
          'the undo notice is one-shot and gone on the next grid render',
        )

        let restored = await router.fetch(`${LISTS_URL}/${id}/restore`, {
          method: 'POST',
          headers: {
            Cookie: adminCookie,
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Csrf-Token': adminCsrfToken,
          },
          body: gridBody(adminCsrfToken, {
            _offset: '0',
            _sort: 'title',
            _order: 'asc',
            _filter: filter,
          }).toString(),
        })
        assert.equal(restored.status, 303)
        let restoredLocation = restored.headers.get('Location') || ''
        assert.ok(restoredLocation.startsWith('/admin/lists'), 'restore redirects to the grid')
        let afterRestore = await router.fetch(BASE + restoredLocation, {
          headers: { Cookie: adminCookie },
        })
        let afterRestoreHtml = await afterRestore.text()
        assert.ok(
          afterRestoreHtml.includes('Liste wiederhergestellt.'),
          'restore surfaces a success flash',
        )
        assert.ok(
          afterRestoreHtml.includes(`data-row-id="${id}"`),
          'the restored row returns to the grid',
        )
        assert.ok(!afterRestoreHtml.includes('data-undo-notice'), 'restore consumes the notice')
        let restoredState = await pool.query('SELECT deleted_at FROM lists WHERE id = $1', [id])
        assert.equal(restoredState.rows[0]?.deleted_at, null, 'the tombstone is cleared')

        let audit = await pool.query(
          `SELECT action_type FROM audit_logs
            WHERE target_type = 'lists' AND target_id = $1
            ORDER BY id`,
          [String(id)],
        )
        assert.deepEqual(
          audit.rows.map((row) => row.action_type),
          ['destroy', 'restore'],
          'soft-delete and restore each write one audit entry',
        )

        // Retrying restore after a lost response is a no-op success, not a
        // second audit write or a missing-row error.
        let retried = await router.fetch(`${LISTS_URL}/${id}/restore`, {
          method: 'POST',
          headers: {
            Cookie: adminCookie,
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Csrf-Token': adminCsrfToken,
          },
          body: gridBody(adminCsrfToken, { _filter: filter }).toString(),
        })
        assert.equal(retried.status, 303)
        let retriedFollow = await router.fetch(BASE + (retried.headers.get('Location') || ''), {
          headers: { Cookie: adminCookie },
        })
        assert.ok(
          (await retriedFollow.text()).includes('Liste wiederhergestellt.'),
          'a retried restore still reports success',
        )
        let retryAudit = await pool.query(
          `SELECT COUNT(*)::int AS total FROM audit_logs
            WHERE target_type = 'lists' AND target_id = $1 AND action_type = 'restore'`,
          [String(id)],
        )
        assert.equal(
          Number(retryAudit.rows[0]?.total),
          1,
          'a retried restore must not write a second audit entry',
        )

        let restoreResolve = await router.fetch(`${LISTS_URL}/${id}/restore`, {
          headers: { Cookie: adminCookie },
        })
        assert.equal(restoreResolve.status, 200, 'GET restore resolves the frame action path')
      } finally {
        await pool.query('DELETE FROM lists WHERE id = $1', [id])
        await pool.query(`DELETE FROM audit_logs WHERE target_type = 'lists' AND target_id = $1`, [
          String(id),
        ])
      }
    })

    it('redirects with a flash error for a non-existent list', async () => {
      let body = gridBody(adminCsrfToken)
      let response = await router.fetch(LISTS_URL + '/9999999', {
        method: 'DELETE',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303)
      let err = await readFlash()
      assert.ok(err?.includes('Liste nicht gefunden'), 'flash error should be set')
    })

    it('redirects with a flash error for an invalid id', async () => {
      let body = gridBody(adminCsrfToken)
      let response = await router.fetch(LISTS_URL + '/abc', {
        method: 'DELETE',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })
      assert.equal(response.status, 303)
      let err = await readFlash()
      assert.ok(err?.includes('Ungültige Listen-ID'), 'flash error should be set')
    })

    it('steps back to the previous page when a delete empties the last page', async () => {
      let token = 'test-admin-delete-page-' + Date.now()
      let ids: number[] = []
      for (let i = 0; i < 11; i++) {
        ids.push(await insertList('Delete Page Row ' + i, token + '-' + i))
      }

      let body = gridBody(adminCsrfToken, { _offset: '10', _filter: token })
      let response = await router.fetch(LISTS_URL + '/' + ids[0], {
        method: 'DELETE',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
      })

      assert.equal(response.status, 303)
      let location = response.headers.get('Location') || ''
      assert.ok(
        location.includes('offset=0'),
        'the redirect should step back to the remaining page',
      )
      assert.ok(location.includes('filter=' + token), 'the active filter should survive the delete')
    })
  })
})
