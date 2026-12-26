import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'
import { FastResponse } from 'remix/node-fetch-server'

import { db, initializeAppDatabase } from '../../db.ts'
import { LIST_ITEM_LABEL_MAX_CHARS } from '../../data/lists.ts'
import { lists, users } from '../../data/schema.ts'
import { router } from '../../test-router.ts'
import { createAuthCookieWithCsrfForUser, createTestUser } from '../../../test/utils.ts'
import { routes } from '../../routes.ts'

// ---------------------------------------------------------------------------
// Lists Controller integration tests
// Requires a running PostgreSQL database seeded with demo users.
//
// Covers the public /lists endpoints and the admin /admin/lists page.
// ---------------------------------------------------------------------------

const BASE = 'https://remix.run'
const LISTS_URL = `${BASE}/lists`
const ADMIN_LISTS_URL = `${BASE}/admin/lists`

describe('Lists controller', () => {
  let userCookie: string
  let userCsrfToken: string
  let adminCookie: string
  let adminCsrfToken: string
  let nonAdminCookie: string

  before(async () => {
    await initializeAppDatabase()

    let user = await createAuthCookieWithCsrfForUser('user@newapp.com')
    if (!user?.cookie)
      throw new Error('Failed to create user session — check user@newapp.com exists')
    userCookie = user.cookie
    userCsrfToken = user.csrfToken

    let admin = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    if (!admin?.cookie)
      throw new Error('Failed to create admin session — check admin@newapp.com exists')
    adminCookie = admin.cookie
    adminCsrfToken = admin.csrfToken

    let nonAdmin = await createAuthCookieWithCsrfForUser('user@newapp.com')
    if (!nonAdmin?.cookie)
      throw new Error('Failed to create non-admin session — check user@newapp.com exists')
    nonAdminCookie = nonAdmin.cookie
  })

  // -----------------------------------------------------------------------
  // GET /lists — page rendering (public, but auth-gated)
  // -----------------------------------------------------------------------

  it('GET /lists redirects to login when not authenticated', async () => {
    let response = await router.fetch(LISTS_URL)
    assert.equal(response.status, 302)
    let location = response.headers.get('Location')
    assert.ok(location?.startsWith(routes.auth.login.index.href()), 'should redirect to login')
    assert.ok(location?.includes('returnTo='), 'should include returnTo with original path')
  })

  it('GET /lists returns 200 when authenticated', async () => {
    let response = await router.fetch(LISTS_URL, {
      headers: { Cookie: userCookie },
    })
    assert.equal(response.status, 200)
    let text = await response.text()
    assert.ok(
      text.includes('Add') || text.includes('list') || text.includes('description'),
      'response should contain list-related content',
    )
  })

  it('GET /lists renders the sidebar layout with the Neue Liste entry', async () => {
    let response = await router.fetch(LISTS_URL, {
      headers: { Cookie: userCookie },
    })
    let text = await response.text()
    assert.ok(text.includes('Neue Liste'), 'should render "Neue Liste" sidebar entry')
    assert.ok(
      text.includes('aria-label="Listen und Einträge suchen"'),
      'should render the sidebar search input (labeled for lists and items)',
    )
    assert.ok(text.includes('name="sort"'), 'should render the sidebar sort select')
    assert.ok(text.includes('name="size"'), 'should render the sidebar page-size select')
    assert.ok(text.includes('data-sidebar-result-count'), 'should render the result count')
  })

  it('GET /lists wires the sidebar filter to list-title suggestions', async () => {
    let title = 'Sidebar suggestion title ' + Date.now()
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({ title, description: '', items: [{ label: 'Not a title' }] }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()

    try {
      let response = await router.fetch(LISTS_URL, {
        headers: { Cookie: userCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      let filterInput = text.match(/<input[^>]*id="lists-sidebar-search"[^>]*>/)?.[0] ?? ''

      assert.ok(
        filterInput.includes('role="combobox"'),
        'the sidebar filter must be the autocomplete combobox',
      )
      assert.ok(
        filterInput.includes('aria-autocomplete="list"'),
        'the sidebar filter must announce list-style autocomplete',
      )
      assert.ok(
        text.includes('filter-autocomplete.browser'),
        'the sidebar must hydrate the shared filter autocomplete entry',
      )
      let escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      assert.ok(
        new RegExp(`"suggestions":\\[[^\\]]*"${escaped}"`).test(text),
        'a visible sidebar list title must reach the serialized suggestions',
      )
      assert.ok(
        !/"suggestions":\[[^\]]*"Not a title"/.test(text),
        'the sidebar must not invent item-label suggestions from its titles-only data',
      )
    } finally {
      await db.delete(lists, { id })
    }
  })

  it('GET /lists?filter= searches item labels and reports the result count', async () => {
    let marker = 'itemsearch-' + Date.now()
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'Item search list ' + marker,
        items: [{ label: marker + ' Eintrag' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()

    let response = await router.fetch(LISTS_URL + '?filter=' + marker + '%20Eintrag', {
      headers: { Cookie: userCookie },
    })
    let text = await response.text()
    assert.ok(
      text.includes('Item search list ' + marker),
      'item text must match the sidebar search',
    )
    assert.ok(text.includes('1 Treffer'), 'the sidebar should report the filtered result count')
    await db.delete(lists, { id })
  })

  it('GET /lists?filter= offers a clear-search control that keeps the open list', async () => {
    let marker = 'clearsearch-' + Date.now()
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({ description: marker, items: [{ label: 'Eintrag' }] }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()
    try {
      let filtered = await router.fetch(LISTS_URL + '?filter=' + marker + '&load=' + id, {
        headers: { Cookie: userCookie },
      })
      let filteredText = await filtered.text()
      // The magnifier submit button is replaced by a clear link while a filter
      // is active. It must keep the currently open list and drop the filter.
      assert.ok(
        filteredText.includes('data-lists-search-clear'),
        'a filtered sidebar must offer a clear-search control',
      )
      assert.ok(
        new RegExp('href="/lists\\?load=' + id + '"[^>]*data-lists-search-clear').test(
          filteredText,
        ),
        'the clear-search link must keep the open list id',
      )

      // A zero-result search must offer the same reset as a visible CTA.
      let empty = await router.fetch(LISTS_URL + '?filter=' + marker + '-nope', {
        headers: { Cookie: userCookie },
      })
      let emptyText = await empty.text()
      assert.ok(
        emptyText.includes('data-lists-empty-state') &&
          emptyText.includes('data-lists-search-reset') &&
          emptyText.includes('Suche zurücksetzen'),
        'an empty search must offer a search-reset CTA',
      )

      // Without a filter the submit button (and no clear link) renders.
      let plain = await router.fetch(LISTS_URL, { headers: { Cookie: userCookie } })
      let plainText = await plain.text()
      assert.ok(
        !plainText.includes('data-lists-search-clear'),
        'an unfiltered sidebar must not render the clear link',
      )
      assert.ok(
        plainText.includes('aria-label="Listen und Einträge suchen"') &&
          plainText.includes('type="submit"'),
        'an unfiltered sidebar keeps the submit search button',
      )
    } finally {
      await db.delete(lists, { id })
    }
  })

  it('GET /lists?sort=name orders lists alphabetically and size=all shows the page', async () => {
    let marker = 'sortname-' + Date.now()
    let ids: number[] = []
    try {
      for (let title of ['Zulu ' + marker, 'Alpha ' + marker]) {
        let saveResponse = await router.fetch(LISTS_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Csrf-Token': userCsrfToken,
            Cookie: userCookie,
          },
          body: JSON.stringify({ title, description: title, items: [] }),
        })
        assert.equal(saveResponse.status, 200)
        ids.push((await saveResponse.json()).id)
      }

      let response = await router.fetch(LISTS_URL + '?sort=name&size=all&filter=' + marker, {
        headers: { Cookie: userCookie },
      })
      let text = await response.text()
      let alpha = text.indexOf('Alpha ' + marker)
      let zulu = text.indexOf('Zulu ' + marker)
      assert.ok(alpha >= 0 && zulu >= 0, 'both lists should render')
      assert.ok(alpha < zulu, 'sort=name must render Alpha before Zulu')
      assert.ok(text.includes('2 Treffer'), 'the result count should include both matches')

      // The count sort orders by the aliased jsonb item count; this also proves
      // the ORDER BY alias is valid SQL on the pinned data-table build.
      let byCount = await router.fetch(LISTS_URL + '?sort=count&size=all&filter=' + marker, {
        headers: { Cookie: userCookie },
      })
      assert.equal(byCount.status, 200)
      assert.ok((await byCount.text()).includes('Alpha ' + marker))
    } finally {
      for (let id of ids) await db.delete(lists, { id })
    }
  })

  it('GET /lists renders copy/delete actions with the current sidebar state', async () => {
    let marker = 'actionstate-' + Date.now()
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({ description: marker, items: [{ label: 'A' }] }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()
    try {
      let response = await router.fetch(LISTS_URL + '?filter=' + marker + '&sort=name&size=30', {
        headers: { Cookie: userCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()

      // POST forms do not inherit the page URL. The action itself must carry the
      // state or the controller redirect resets the sidebar.
      let copyAction = new RegExp(
        'action="/lists/' + id + '/copy\\?[^"]*filter=' + marker + '[^"]*sort=name[^"]*size=30',
      )
      let deleteAction = new RegExp(
        'action="/lists/' + id + '/delete\\?[^"]*filter=' + marker + '[^"]*sort=name[^"]*size=30',
      )
      assert.ok(copyAction.test(text), 'the duplicate form action must carry filter/sort/size')
      assert.ok(deleteAction.test(text), 'the delete form action must carry filter/sort/size')
    } finally {
      await db.delete(lists, { id })
    }
  })

  it('GET /lists/:id/pdf downloads one list and its sidebar action bypasses frames', async () => {
    let marker = 'list-pdf-' + Date.now()
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        title: marker,
        description: 'PDF integration test',
        items: [
          {
            label: 'Open item',
            priority: 'high',
            due: '2026-11-12',
            tags: ['pdf', 'test'],
          },
          { label: 'Done item', done: true },
        ],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()

    try {
      let pageResponse = await router.fetch(`${LISTS_URL}?filter=${marker}&load=${id}`, {
        headers: { Cookie: userCookie },
      })
      assert.equal(pageResponse.status, 200)
      let html = await pageResponse.text()
      let link = new RegExp(`<a[^>]*data-list-pdf="${id}"[^>]*>`).exec(html)
      assert.ok(link, 'the saved list menu should contain a PDF export link')
      assert.ok(link[0].includes(`href="/lists/${id}/pdf"`))
      assert.ok(link[0].includes('data-rmx-document'))

      let viewLink = new RegExp(`<a[^>]*data-list-pdf-view[^>]*>`).exec(html)
      assert.ok(viewLink, 'the open list header should contain a view PDF export link')
      assert.ok(viewLink[0].includes(`href="/lists/${id}/pdf"`), 'default view carries no params')
      assert.ok(viewLink[0].includes('data-rmx-document'))

      let response = await router.fetch(`${LISTS_URL}/${id}/pdf`, {
        headers: { Cookie: userCookie },
      })
      assert.equal(response.status, 200)
      assert.ok(response instanceof FastResponse, 'PDF downloads use the direct-write path')
      assert.ok(response.headers.get('Content-Security-Policy'), 'the direct-write path keeps CSP')
      assert.ok(response.headers.get('X-Request-Id'), 'the direct-write path keeps the request id')
      assert.equal(response.headers.get('Content-Type'), 'application/pdf')
      assert.equal(response.headers.get('Cache-Control'), 'private, no-store, no-transform')
      assert.ok((response.headers.get('Content-Disposition') ?? '').includes(`liste-${id}-`))
      let bytes = new Uint8Array(await response.arrayBuffer())
      assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), '%PDF')
    } finally {
      await db.delete(lists, { id })
    }
  })

  it('GET /lists/:id/pdf terminates a framed direct hit with the full lists page', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({ title: 'Framed PDF fallback', items: [{ label: 'Item' }] }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()
    let siblingId: number | undefined

    try {
      let siblingTitle = 'Framed PDF sibling ' + Date.now()
      let siblingResponse = await router.fetch(LISTS_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Csrf-Token': userCsrfToken,
          Cookie: userCookie,
        },
        body: JSON.stringify({ title: siblingTitle, items: [] }),
      })
      assert.equal(siblingResponse.status, 200)
      siblingId = (await siblingResponse.json()).id

      let pdfUrl = `${LISTS_URL}/${id}/pdf`
      let framed = await router.fetch(pdfUrl, {
        headers: { Cookie: userCookie, 'X-Remix-Frame': 'true' },
      })
      assert.equal(framed.status, 302)
      assert.ok((framed.headers.get('Location') ?? '').includes('frameDownload=1'))

      let fallback = await router.fetch(`${pdfUrl}?frameDownload=1`, {
        headers: { Cookie: userCookie, 'X-Remix-Frame': 'true' },
      })
      assert.equal(fallback.status, 200)
      let html = await fallback.text()
      assert.ok(html.includes('Framed PDF fallback'))
      assert.ok(html.includes(siblingTitle), 'the fallback must render the real sidebar')
      assert.ok(!html.startsWith('%PDF'))
    } finally {
      await db.delete(lists, { id })
      if (siblingId !== undefined) await db.delete(lists, { id: siblingId })
    }
  })

  it('GET /lists/:id/pdf exports only the rows of the requested view', async () => {
    let doneItems = Array.from({ length: 40 }, (_, index) => ({
      label: `Erledigter Eintrag ${index} mit etwas Text`,
      done: true,
    }))
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        title: 'View PDF',
        items: [{ label: 'Offener Eintrag' }, ...doneItems],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()

    try {
      let headers = { Cookie: userCookie }
      let all = await router.fetch(`${LISTS_URL}/${id}/pdf`, { headers })
      assert.equal(all.status, 200)
      let open = await router.fetch(`${LISTS_URL}/${id}/pdf?status=open&sort=az&reverse=1`, {
        headers,
      })
      assert.equal(open.status, 200)
      assert.equal(open.headers.get('Content-Type'), 'application/pdf')
      let openBytes = new Uint8Array(await open.arrayBuffer())
      assert.equal(String.fromCharCode(...openBytes.subarray(0, 4)), '%PDF')

      let allSize = Number(all.headers.get('Content-Length'))
      let openSize = Number(open.headers.get('Content-Length'))
      assert.ok(
        allSize > openSize && openSize > 0,
        'the open-only export must contain fewer rows than the whole list',
      )

      // Hand-edited download URLs still produce a PDF instead of a 400.
      let bogus = await router.fetch(`${LISTS_URL}/${id}/pdf?status=bogus&sort=bogus`, { headers })
      assert.equal(bogus.status, 200)
    } finally {
      await db.delete(lists, { id })
    }
  })

  it("GET /lists/:id/pdf rejects invalid ids and another user's list", async () => {
    let invalid = await router.fetch(`${LISTS_URL}/invalid/pdf`, {
      headers: { Cookie: userCookie },
    })
    assert.equal(invalid.status, 400)

    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': adminCsrfToken,
        Cookie: adminCookie,
      },
      body: JSON.stringify({ title: 'Private admin PDF list', items: [] }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()

    try {
      let response = await router.fetch(`${LISTS_URL}/${id}/pdf`, {
        headers: { Cookie: userCookie },
      })
      assert.equal(response.status, 404)
    } finally {
      await db.delete(lists, { id })
    }
  })

  it('GET /lists renders an empty-state CTA for a user with no lists', async () => {
    let email = `empty-lists-${Date.now()}@example.com`
    let userId = await createTestUser(email)
    assert.ok(userId != null, 'test user should be created')
    try {
      let auth = await createAuthCookieWithCsrfForUser(email)
      assert.ok(auth?.cookie, 'empty user session should be created')
      let response = await router.fetch(LISTS_URL, {
        headers: { Cookie: auth!.cookie },
      })
      let text = await response.text()
      assert.ok(text.includes('Erste Liste erstellen'), 'empty sidebar should offer a create CTA')
      assert.ok(text.includes('0 Listen'), 'empty sidebar should report zero results')
    } finally {
      if (userId != null) await db.delete(users, userId)
    }
  })

  it('GET /lists renders desktop overlay hooks and a touch fallback per sidebar row', async () => {
    // Self-contained: the sidebar is empty until this user owns a list.
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'Sidebar action menu markup list',
        items: [{ label: 'Item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)

    let response = await router.fetch(LISTS_URL, {
      headers: { Cookie: userCookie },
    })
    let text = await response.text()
    let rows = text.match(/data-list-id=/g)?.length ?? 0
    // Match the rendered button attribute, not the selector text in the
    // inline component styles (the hover rule also mentions this attribute).
    let triggers = text.match(/<button[^>]*\bdata-list-menu-button\b/g)?.length ?? 0
    let overlays = text.match(/data-list-actions-overlay/g)?.length ?? 0

    assert.ok(rows > 0, 'the sidebar should render at least one saved list row')
    assert.equal(triggers, rows, 'each saved list row has one touch fallback trigger')
    assert.equal(overlays, rows, 'each saved list row has one desktop action overlay')
    assert.ok(text.includes('role="group"'), 'the row actions must render as a labelled group')
    assert.ok(text.includes('aria-expanded="false"'), 'the fallback trigger must start collapsed')
    for (let hook of [
      'data-list-rename-btn',
      'data-list-copy-here-btn',
      'data-list-copy-btn',
      'data-list-delete-btn',
    ]) {
      assert.ok(text.includes(hook), `the overlay/menu must expose ${hook}`)
    }
  })

  it('GET /lists sidebar scopes lists to current non-admin user', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'Owner scoped list',
        items: [{ label: 'Item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()

    let response = await router.fetch(LISTS_URL, {
      headers: { Cookie: userCookie },
    })
    let text = await response.text()
    assert.ok(text.includes('Owner scoped list'), 'non-admin should see own list in sidebar')
    assert.ok(text.includes('?load=' + id), 'sidebar should link to list with load param')
  })

  it('GET /lists sidebar renders done/total progress badge', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'Progress badge list',
        items: [{ label: 'Done item', done: true }, { label: 'Open item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()

    let response = await router.fetch(`${LISTS_URL}?ids=${id}`, {
      headers: { Cookie: userCookie },
    })
    let text = await response.text()
    assert.ok(text.includes('1 von 2 erledigt'), 'badge should show done/total progress')
  })

  it('GET /lists sidebar shows admin all lists', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'Admin visible list',
        items: [{ label: 'Admin test' }],
      }),
    })
    assert.equal(saveResponse.status, 200)

    let response = await router.fetch(LISTS_URL, {
      headers: { Cookie: adminCookie },
    })
    let text = await response.text()
    assert.ok(text.includes('Admin visible list'), 'admin should see non-admin list in sidebar')
  })

  it('GET /lists with ?load param sets active list in sidebar', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'Active list test',
        items: [{ label: 'Active item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()

    let response = await router.fetch(`${LISTS_URL}?load=${id}`, {
      headers: { Cookie: userCookie },
    })
    let text = await response.text()
    assert.ok(
      text.includes('aria-current="page"'),
      'active list entry should have aria-current="page"',
    )
  })

  it('GET /lists with ?load for non-existent or foreign id defaults to Neue Liste', async () => {
    let response = await router.fetch(`${LISTS_URL}?load=9999999`, {
      headers: { Cookie: userCookie },
    })
    let text = await response.text()
    assert.ok(
      text.includes('aria-current="page"'),
      'sidebar should have an active entry when ?load is invalid',
    )
  })

  it('GET /lists without ?load defaults to Neue Liste as active', async () => {
    let response = await router.fetch(LISTS_URL, {
      headers: { Cookie: userCookie },
    })
    let text = await response.text()
    assert.ok(text.includes('Neue Liste'), '"Neue Liste" should render in sidebar')
  })

  it('GET /lists without ?load hydrates the most recently updated list', async () => {
    let create = async (title: string) => {
      let response = await router.fetch(LISTS_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Csrf-Token': userCsrfToken,
          Cookie: userCookie,
        },
        body: JSON.stringify({ title, description: '', items: [] }),
      })
      assert.equal(response.status, 200)
      return (await response.json()) as { id: number }
    }

    await create('Default open older')
    let newest = await create('Default open newest')

    let response = await router.fetch(LISTS_URL, { headers: { Cookie: userCookie } })
    let text = await response.text()
    assert.ok(
      text.includes(`&quot;id&quot;:${newest.id}`),
      'the most recently updated list should hydrate into the editor',
    )
  })

  it('GET /lists?new=1 keeps the create form when lists exist', async () => {
    let response = await router.fetch(`${LISTS_URL}?new=1`, {
      headers: { Cookie: userCookie },
    })
    let text = await response.text()
    assert.ok(!text.includes('data-state="{'), 'no list should be auto-opened when ?new=1 is set')
  })

  it('GET /lists with X-Remix-Target: lists-content returns fragment (no Layout shell)', async () => {
    let response = await router.fetch(LISTS_URL, {
      headers: {
        Cookie: userCookie,
        'X-Remix-Target': 'lists-content',
      },
    })
    let text = await response.text()
    assert.equal(response.status, 200)
    assert.ok(!text.includes('rmx-frame'), 'fragment should not include an outer rmx-frame element')
    assert.ok(text.includes('Neue Liste'), 'fragment should contain sidebar layout content')
    assert.ok(text.includes('data-lists-search="true"'), 'the sidebar search form is rendered')
    assert.ok(text.includes('name="filter"'), 'the search field is named filter')
    assert.ok(
      text.includes('data-rmx-target="lists-content"'),
      'the search form targets the lists frame',
    )
  })

  it('GET /lists renders the search as a normal GET form', async () => {
    let response = await router.fetch(`${LISTS_URL}?filter=abc`, {
      headers: { Cookie: userCookie, 'X-Remix-Target': 'lists-content' },
    })
    let text = await response.text()
    assert.equal(response.status, 200)
    assert.ok(text.includes('method="get"'), 'search is a normal GET form')
    assert.ok(text.includes('action="/lists"'), 'search posts to /lists')
    assert.ok(text.includes('value="abc"'), 'the active filter is preserved')
  })

  it('GET /lists carries the open list into the search form as hidden load', async () => {
    let create = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({ title: `Search load ${Date.now()}`, description: '', items: [] }),
    })
    let created = (await create.json()) as { id: number }

    let response = await router.fetch(`${LISTS_URL}?load=${created.id}`, {
      headers: { Cookie: userCookie, 'X-Remix-Target': 'lists-content' },
    })
    let text = await response.text()
    assert.equal(response.status, 200)
    assert.ok(
      new RegExp(`name="load" value="${created.id}"`).test(text),
      'the open list id is carried into the search form',
    )
  })

  // -----------------------------------------------------------------------
  // POST /lists — create a new list with description
  // -----------------------------------------------------------------------

  it('POST /lists with description and items returns 200 with id, description, items and updated_at', async () => {
    let response = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'My grocery list',
        items: [{ label: 'Milk' }, { label: 'Eggs' }],
      }),
    })

    assert.equal(response.status, 200)
    let body = await response.json()
    assert.ok(typeof body.id === 'number', 'response should include a numeric id')
    assert.equal(body.description, 'My grocery list', 'response should include the description')
    assert.ok(Array.isArray(body.items), 'response should include items array')
    assert.equal(body.items.length, 2, 'should have 2 items')
    assert.ok(typeof body.updated_at === 'number', 'response should include updated_at')
    assert.ok(body.updated_at > 0, 'updated_at should be a valid timestamp')
  })

  it('POST /lists without description returns 400', async () => {
    let response = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        items: [{ label: 'Item A' }],
      }),
    })

    assert.equal(response.status, 400)
    let body = await response.json()
    assert.ok(body.error, 'response should include an error message')
  })

  it('POST /lists with empty description returns 400', async () => {
    let response = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: '',
        items: [{ label: 'Item A' }],
      }),
    })

    assert.equal(response.status, 400)
    let body = await response.json()
    assert.ok(body.error, 'response should include an error message')
  })

  it('POST /lists with whitespace-only description returns 400', async () => {
    let response = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: '   ',
        items: [{ label: 'Item A' }],
      }),
    })

    assert.equal(response.status, 400)
    let body = await response.json()
    assert.ok(body.error, 'response should include an error message')
  })

  it('POST /lists without items succeeds with an empty items array', async () => {
    let response = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'My list',
      }),
    })

    assert.equal(response.status, 200)
    let body = await response.json()
    assert.ok(typeof body.id === 'number', 'response should include a numeric id')
    assert.equal(body.description, 'My list', 'response should include the description')
    assert.ok(Array.isArray(body.items), 'response should include items array')
    assert.equal(body.items.length, 0, 'items should default to an empty array')
  })

  it('POST /lists with empty items array succeeds', async () => {
    let response = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'My list',
        items: [],
      }),
    })

    assert.equal(response.status, 200)
    let body = await response.json()
    assert.equal(body.description, 'My list')
    assert.ok(Array.isArray(body.items))
    assert.equal(body.items.length, 0)
  })

  it('POST /lists with a title but no description succeeds', async () => {
    let response = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        title: 'Einkauf',
      }),
    })

    assert.equal(response.status, 200)
    let body = await response.json()
    assert.ok(typeof body.id === 'number', 'response should include a numeric id')
    assert.equal(body.title, 'Einkauf')
    assert.equal(body.description, '', 'description should default to empty')
    assert.ok(Array.isArray(body.items))
    assert.equal(body.items.length, 0)
  })

  it('POST /lists with invalid JSON returns 400', async () => {
    let response = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: '{bad json}',
    })

    assert.equal(response.status, 400)
    let body = await response.json()
    assert.equal(body.error, 'Invalid JSON body')
  })

  // -----------------------------------------------------------------------
  // PATCH /lists/:id — partial update with If-Match
  // -----------------------------------------------------------------------

  it('PATCH /lists/:id (partial) description-only updates description', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'Original list',
        items: [{ label: 'Item A' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id, updated_at } = await saveResponse.json()

    let patchResponse = await router.fetch(`${LISTS_URL}/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(updated_at),
      },
      body: JSON.stringify({ description: 'New desc' }),
    })
    assert.equal(patchResponse.status, 200)
    let body = await patchResponse.json()
    assert.equal(body.id, id)
    assert.equal(body.description, 'New desc')
    assert.ok(body.items.length === 1, 'items should be preserved')
    assert.ok(body.updated_at > updated_at, 'updated_at should increase')
  })

  it('PATCH /lists/:id (partial) items-only updates items', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'Items update test',
        items: [{ label: 'Old Item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id, updated_at } = await saveResponse.json()

    let patchResponse = await router.fetch(`${LISTS_URL}/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(updated_at),
      },
      body: JSON.stringify({
        items: [{ label: 'New Item A' }, { label: 'New Item B' }],
      }),
    })
    assert.equal(patchResponse.status, 200)
    let body = await patchResponse.json()
    assert.equal(body.id, id)
    assert.equal(body.description, 'Items update test', 'description should be preserved')
    assert.equal(body.items.length, 2, 'should have 2 items')
    assert.equal(body.items[0].label, 'New Item A')
    assert.equal(body.items[1].label, 'New Item B')
    assert.ok(body.updated_at > updated_at, 'updated_at should increase')
  })

  it('PATCH /lists/invalid returns 400 for invalid ID', async () => {
    let response = await router.fetch(`${LISTS_URL}/invalid`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'Test',
      }),
    })
    assert.equal(response.status, 400)
  })

  it('PATCH /lists/9999999 returns 404 for non-existent list', async () => {
    let response = await router.fetch(`${LISTS_URL}/9999999`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': '0',
      },
      body: JSON.stringify({
        description: 'Test',
        items: [{ label: 'Item' }],
      }),
    })
    assert.equal(response.status, 404)
  })

  it("PATCH /lists/:id (partial) returns 404 for another user's list", async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': adminCsrfToken,
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        description: 'Admin owned list',
        items: [{ label: 'Admin item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id, updated_at } = await saveResponse.json()

    let patchResponse = await router.fetch(`${LISTS_URL}/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(updated_at),
      },
      body: JSON.stringify({ description: 'Hacked' }),
    })
    assert.equal(patchResponse.status, 404)
  })

  it('PATCH /lists/:id (partial) with stale If-Match returns 409', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'Conflict test',
        items: [{ label: 'Item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id, updated_at: origUpdatedAt } = await saveResponse.json()

    // Advance updated_at via a successful patch
    let firstPatch = await router.fetch(`${LISTS_URL}/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(origUpdatedAt),
      },
      body: JSON.stringify({ description: 'First edit' }),
    })
    assert.equal(firstPatch.status, 200)

    // Now try patch with the original stale updated_at
    let conflictResponse = await router.fetch(`${LISTS_URL}/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(origUpdatedAt),
      },
      body: JSON.stringify({ description: 'Stale edit' }),
    })
    assert.equal(conflictResponse.status, 409)
    let conflictBody = await conflictResponse.json()
    assert.ok(conflictBody.updated_at > origUpdatedAt, '409 body should return current updated_at')
    assert.equal(
      conflictBody.description,
      'First edit',
      '409 body should return current description',
    )
  })

  it('PATCH /lists/:id rejects malformed If-Match preconditions with 400', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'Malformed If-Match test',
        items: [{ label: 'Item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()

    for (let bad of ['1.5', '1e30', 'not-a-number', '-1']) {
      let response = await router.fetch(`${LISTS_URL}/${id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-Csrf-Token': userCsrfToken,
          Cookie: userCookie,
          'If-Match': bad,
        },
        body: JSON.stringify({ description: 'Should not apply' }),
      })
      assert.equal(response.status, 400, `If-Match ${bad} must be rejected`)
      assert.match((await response.json()).error, /If-Match/)
    }

    let unchanged = await db.findOne(lists, { where: { id } })
    assert.equal(unchanged?.description, 'Malformed If-Match test')
  })

  it('PATCH /lists/:id (partial) force overwrite after conflict', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'Force overwrite test',
        items: [{ label: 'Item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id, updated_at: origUpdatedAt } = await saveResponse.json()

    // Advance updated_at
    let firstPatch = await router.fetch(`${LISTS_URL}/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(origUpdatedAt),
      },
      body: JSON.stringify({ description: 'First edit' }),
    })
    assert.equal(firstPatch.status, 200)

    // Get conflict with stale If-Match
    let conflictResponse = await router.fetch(`${LISTS_URL}/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(origUpdatedAt),
      },
      body: JSON.stringify({ description: 'Stale edit' }),
    })
    assert.equal(conflictResponse.status, 409)
    let conflictBody = await conflictResponse.json()

    // Retry with the updated_at from the 409 body → should succeed
    let retryResponse = await router.fetch(`${LISTS_URL}/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(conflictBody.updated_at),
      },
      body: JSON.stringify({ description: 'Overwritten' }),
    })
    assert.equal(retryResponse.status, 200)
    let finalBody = await retryResponse.json()
    assert.equal(finalBody.description, 'Overwritten')
    assert.ok(
      finalBody.updated_at >= conflictBody.updated_at,
      'final updated_at should be at least the conflict value',
    )
  })

  it('PATCH /lists/:id (partial) with empty body returns 400', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'Empty body test',
        items: [{ label: 'Item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id, updated_at } = await saveResponse.json()

    let response = await router.fetch(`${LISTS_URL}/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(updated_at),
      },
      body: JSON.stringify({}),
    })
    assert.equal(response.status, 400)
    let body = await response.json()
    assert.ok(body.error, 'response should include an error message')
  })

  it('PATCH /lists/:id (partial) with empty items array clears all items', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'Empty items test',
        items: [{ label: 'Item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id, updated_at } = await saveResponse.json()

    let response = await router.fetch(`${LISTS_URL}/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(updated_at),
      },
      body: JSON.stringify({
        items: [],
      }),
    })
    assert.equal(response.status, 200)
    let body = await response.json()
    assert.ok(Array.isArray(body.items), 'response should include an items array')
    assert.equal(body.items.length, 0, 'all items should be removed')
    assert.equal(body.description, 'Empty items test', 'description should be unchanged')

    // The cleared list must remain writable: adding an item back still succeeds.
    let refill = await router.fetch(`${LISTS_URL}/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(body.updated_at),
      },
      body: JSON.stringify({
        items: [{ label: 'Refilled' }],
      }),
    })
    assert.equal(refill.status, 200)
    let refilled = await refill.json()
    assert.equal(refilled.items.length, 1)
    assert.equal(refilled.items[0].label, 'Refilled')
  })

  // -----------------------------------------------------------------------
  // POST /lists/:id/move — move an item between lists
  // -----------------------------------------------------------------------

  async function createListFor(
    cookie: string,
    csrfToken: string,
    description: string,
    itemLabels: string[],
  ) {
    let response = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': csrfToken,
        Cookie: cookie,
      },
      body: JSON.stringify({
        description,
        items: itemLabels.map((label) => ({ label })),
      }),
    })
    assert.equal(response.status, 200)
    return await response.json()
  }

  it('POST /lists/:id/move moves an item and returns updated source and target', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Move source', ['Alpha', 'Beta'])
    let target = await createListFor(userCookie, userCsrfToken, 'Move target', ['Existing'])

    let itemId = source.items[0].id
    let response = await router.fetch(`${LISTS_URL}/${source.id}/move`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at),
      },
      body: JSON.stringify({ targetId: target.id, itemId }),
    })
    assert.equal(response.status, 200)
    let body = await response.json()
    assert.equal(body.source.items.length, 1)
    assert.equal(body.source.items[0].label, 'Beta')
    assert.equal(body.target.items.length, 2)
    assert.equal(body.target.items[0].label, 'Existing')
    assert.equal(body.target.items[1].id, itemId, 'moved item appended to target')
    assert.ok(body.source.updated_at >= source.updated_at)
    assert.ok(body.target.updated_at >= target.updated_at)
  })

  it('POST /lists/:id/move moves the last item and leaves the source empty', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Lonely source', ['Only'])
    let target = await createListFor(userCookie, userCsrfToken, 'Any target', ['Keep'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/move`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at),
      },
      body: JSON.stringify({ targetId: target.id, itemId: source.items[0].id }),
    })
    assert.equal(response.status, 200)
    let body = await response.json()
    assert.equal(body.source.items.length, 0, 'source becomes empty')
    assert.equal(body.target.items.length, 2)
    assert.equal(body.target.items[1].id, source.items[0].id, 'moved item appended to target')
    assert.ok(body.source.updated_at >= source.updated_at)
    assert.ok(body.target.updated_at >= target.updated_at)
  })

  it('POST /lists/:id/move rejects moving into the same list with 400', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Self source', ['A', 'B'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/move`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at),
      },
      body: JSON.stringify({ targetId: source.id, itemId: source.items[0].id }),
    })
    assert.equal(response.status, 400)
    let body = await response.json()
    assert.ok(body.error, 'response should include an error message')
  })

  it('POST /lists/:id/move without If-Match returns 400', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'No pre source', ['A', 'B'])
    let target = await createListFor(userCookie, userCsrfToken, 'No pre target', ['Keep'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/move`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({ targetId: target.id, itemId: source.items[0].id }),
    })
    assert.equal(response.status, 400)
    let body = await response.json()
    assert.ok(body.error, 'response should include an error message')
  })

  it("POST /lists/:id/move returns 404 for another user's target list", async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'User source', ['A', 'B'])
    let adminTarget = await createListFor(adminCookie, adminCsrfToken, 'Admin target', ['Keep'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/move`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at),
      },
      body: JSON.stringify({ targetId: adminTarget.id, itemId: source.items[0].id }),
    })
    assert.equal(response.status, 404)
  })

  it('POST /lists/:id/move with stale If-Match returns 409 with current source row', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Stale source', ['A', 'B'])
    let target = await createListFor(userCookie, userCsrfToken, 'Stale target', ['Keep'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/move`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at - 9999),
      },
      body: JSON.stringify({ targetId: target.id, itemId: source.items[0].id }),
    })
    assert.equal(response.status, 409)
    let body = await response.json()
    assert.equal(body.description, 'Stale source')
    assert.equal(body.items.length, 2, 'source not modified')
  })

  it('POST /lists/:id/move with _if_match fallback in body succeeds', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Beacon source', ['X', 'Y'])
    let target = await createListFor(userCookie, userCsrfToken, 'Beacon target', ['Keep'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/move`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        targetId: target.id,
        itemId: source.items[0].id,
        _if_match: String(source.updated_at),
      }),
    })
    assert.equal(response.status, 200)
  })

  // -----------------------------------------------------------------------
  // GET /lists/targets — session-backed search for the editor's picker
  // -----------------------------------------------------------------------

  it('GET /lists/targets searches title, description and item labels', async () => {
    let unique = `target-search-${Date.now()}`
    let created = await createListFor(userCookie, userCsrfToken, `${unique} description`, [
      `${unique} item label`,
    ])

    let response = await router.fetch(`${LISTS_URL}/targets?filter=${encodeURIComponent(unique)}`, {
      headers: { Cookie: userCookie, Accept: 'application/json' },
    })
    assert.equal(response.status, 200)
    let body = await response.json()
    assert.ok(Array.isArray(body.data), 'the picker endpoint returns a data array')
    assert.equal(body.data.length, 1)
    assert.equal(body.data[0].id, created.id)
    assert.equal(body.data[0].count, 1)
    assert.equal(body.data[0].doneCount, 0)

    // The item-label match is the important part: the sidebar query already
    // searches labels, and the picker must not regress to title-only.
    let byItem = await router.fetch(
      `${LISTS_URL}/targets?filter=${encodeURIComponent(unique + ' item label')}`,
      { headers: { Cookie: userCookie, Accept: 'application/json' } },
    )
    let byItemBody = await byItem.json()
    assert.equal(byItemBody.data.length, 1)
    assert.equal(byItemBody.data[0].id, created.id)
  })

  it('GET /lists/targets requires authentication', async () => {
    let response = await router.fetch(`${LISTS_URL}/targets`, {
      headers: { Accept: 'application/json' },
    })
    assert.equal(response.status, 302)
  })

  // -----------------------------------------------------------------------
  // POST /lists/:id/move-items — atomic bulk move
  // -----------------------------------------------------------------------

  it('POST /lists/:id/move-items moves every selected item in one request', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Bulk source', ['A', 'B', 'C'])
    let target = await createListFor(userCookie, userCsrfToken, 'Bulk target', ['Keep'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/move-items`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at),
      },
      body: JSON.stringify({
        targetId: target.id,
        itemIds: [source.items[0].id, source.items[2].id],
      }),
    })
    assert.equal(response.status, 200)
    let body = await response.json()
    assert.equal(body.moved, 2)
    assert.deepEqual(
      body.source.items.map((item: { label: string }) => item.label),
      ['B'],
    )
    assert.deepEqual(
      body.target.items.map((item: { label: string }) => item.label),
      ['Keep', 'A', 'C'],
      'source order is preserved in the target',
    )
  })

  it('POST /lists/:id/move-items rejects a partial selection with 400', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Bulk partial', ['A', 'B'])
    let target = await createListFor(userCookie, userCsrfToken, 'Bulk partial target', ['Keep'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/move-items`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at),
      },
      body: JSON.stringify({
        targetId: target.id,
        itemIds: [source.items[0].id, 'does-not-exist'],
      }),
    })
    assert.equal(response.status, 400)
    let body = await response.json()
    assert.ok(body.error, 'response should include an error message')
  })

  it('POST /lists/:id/move-items without If-Match returns 400', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Bulk no pre', ['A'])
    let target = await createListFor(userCookie, userCsrfToken, 'Bulk no pre target', ['Keep'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/move-items`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({ targetId: target.id, itemIds: [source.items[0].id] }),
    })
    assert.equal(response.status, 400)
  })

  // -----------------------------------------------------------------------
  // POST /lists/:id/merge — copy a list's items into another list
  // -----------------------------------------------------------------------

  it('POST /lists/:id/merge copies all source items into the target with fresh ids', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Merge source', ['Alpha', 'Beta'])
    let target = await createListFor(userCookie, userCsrfToken, 'Merge target', ['Existing'])

    let sourceIds: string[] = source.items.map((item: { id: string }) => item.id)

    let response = await router.fetch(`${LISTS_URL}/${source.id}/merge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at),
      },
      body: JSON.stringify({ targetId: target.id }),
    })
    assert.equal(response.status, 200)
    let body = await response.json()
    assert.equal(body.id, target.id, 'responds with the target row')
    assert.equal(body.items.length, 3)
    assert.equal(body.items[0].label, 'Existing', 'existing target items stay first')
    assert.equal(body.items[1].label, 'Alpha')
    assert.equal(body.items[2].label, 'Beta')
    assert.ok(body.updated_at >= target.updated_at, 'target updated_at bumped')

    let copiedIds: string[] = body.items.slice(1).map((item: { id: string }) => item.id)
    for (let id of copiedIds) {
      assert.ok(!sourceIds.includes(id), 'copied item id must differ from the source id')
    }

    // Source is untouched.
    let sourceRow = await db.findOne(lists, { where: { id: source.id } })
    assert.ok(sourceRow, 'source row still exists')
    if (sourceRow) {
      let sourceList = sourceRow.list as unknown as Array<Record<string, unknown>>
      assert.equal(sourceList.length, 2)
      assert.equal(
        JSON.stringify(sourceList.map((item) => item.id)),
        JSON.stringify(sourceIds),
        'source item ids unchanged',
      )
    }

    await db.delete(lists, { id: source.id })
    await db.delete(lists, { id: target.id })
  })

  it('POST /lists/:id/merge rejects merging a list into itself with 400', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Self merge', ['A', 'B'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/merge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at),
      },
      body: JSON.stringify({ targetId: source.id }),
    })
    assert.equal(response.status, 400)
    let body = await response.json()
    assert.ok(body.error, 'response should include an error message')

    await db.delete(lists, { id: source.id })
  })

  it('POST /lists/:id/merge rejects an empty source with 400', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Empty source', [])
    let target = await createListFor(userCookie, userCsrfToken, 'Keep target', ['Existing'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/merge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at),
      },
      body: JSON.stringify({ targetId: target.id }),
    })
    assert.equal(response.status, 400)
    let body = await response.json()
    assert.ok(body.error, 'response should include an error message')

    await db.delete(lists, { id: source.id })
    await db.delete(lists, { id: target.id })
  })

  it('POST /lists/:id/merge without If-Match returns 400', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'No precondition', ['A'])
    let target = await createListFor(userCookie, userCsrfToken, 'No precondition target', ['B'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/merge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({ targetId: target.id }),
    })
    assert.equal(response.status, 400)

    await db.delete(lists, { id: source.id })
    await db.delete(lists, { id: target.id })
  })

  it("POST /lists/:id/merge returns 404 for another user's target list", async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'User merge source', ['A'])
    let adminTarget = await createListFor(adminCookie, adminCsrfToken, 'Admin merge target', ['B'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/merge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at),
      },
      body: JSON.stringify({ targetId: adminTarget.id }),
    })
    assert.equal(response.status, 404)

    await db.delete(lists, { id: source.id })
    await db.delete(lists, { id: adminTarget.id })
  })

  it('POST /lists/:id/merge returns 404 for a non-existent target list', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Unknown target source', ['A'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/merge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at),
      },
      body: JSON.stringify({ targetId: 9999999 }),
    })
    assert.equal(response.status, 404)

    await db.delete(lists, { id: source.id })
  })

  it('POST /lists/:id/merge with stale If-Match returns 409 with the current source row', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Stale merge source', ['A'])
    let target = await createListFor(userCookie, userCsrfToken, 'Stale merge target', ['B'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/merge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at - 1),
      },
      body: JSON.stringify({ targetId: target.id }),
    })
    assert.equal(response.status, 409)
    let body = await response.json()
    assert.equal(body.id, source.id, 'body carries the current source row')

    await db.delete(lists, { id: source.id })
    await db.delete(lists, { id: target.id })
  })

  // -----------------------------------------------------------------------
  // POST /lists/:id/copy-items — copy selected items into another list
  // -----------------------------------------------------------------------

  it('POST /lists/:id/copy-items copies only the selected items with fresh ids', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Copy source', [
      'Alpha',
      'Beta',
      'Gamma',
    ])
    let target = await createListFor(userCookie, userCsrfToken, 'Copy target', ['Existing'])

    let sourceItems = source.items as Array<{ id: string; label: string }>
    let picked = [sourceItems[0]!.id, sourceItems[2]!.id]

    let response = await router.fetch(`${LISTS_URL}/${source.id}/copy-items`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at),
      },
      body: JSON.stringify({ targetId: target.id, itemIds: picked }),
    })
    assert.equal(response.status, 200)
    let body = await response.json()
    assert.equal(body.id, target.id, 'responds with the target row')
    assert.equal(body.copied, 2, 'reports the number of copied items')
    assert.equal(body.items.length, 3, 'existing target item plus two copies')
    assert.equal(body.items[0].label, 'Existing', 'existing target items stay first')
    assert.equal(body.items[1].label, 'Alpha', 'selection order is preserved')
    assert.equal(body.items[2].label, 'Gamma')
    assert.ok(body.updated_at >= target.updated_at, 'target updated_at bumped')

    let copiedIds = body.items.slice(1).map((item: { id: string }) => item.id)
    for (let id of copiedIds) {
      assert.ok(!picked.includes(id), 'copied item id must differ from the source id')
    }

    // Source is untouched: same items, same ids, same updated_at.
    let sourceRow = await db.findOne(lists, { where: { id: source.id } })
    assert.ok(sourceRow, 'source row still exists')
    if (sourceRow) {
      let sourceList = sourceRow.list as unknown as Array<Record<string, unknown>>
      assert.equal(sourceList.length, 3, 'source keeps all its items')
      assert.equal(
        JSON.stringify(sourceList.map((item) => item.id)),
        JSON.stringify(sourceItems.map((item) => item.id)),
        'source item ids unchanged',
      )
      assert.equal(
        Number(sourceRow.updated_at),
        source.updated_at,
        'source updated_at unchanged (copy never writes the source)',
      )
    }

    await db.delete(lists, { id: source.id })
    await db.delete(lists, { id: target.id })
  })

  it('POST /lists/:id/copy-items rejects an empty selection with 400', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Empty selection source', ['A'])
    let target = await createListFor(userCookie, userCsrfToken, 'Empty selection target', ['B'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/copy-items`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at),
      },
      body: JSON.stringify({ targetId: target.id, itemIds: [] }),
    })
    assert.equal(response.status, 400)
    let body = await response.json()
    assert.ok(body.error, 'response should include an error message')

    await db.delete(lists, { id: source.id })
    await db.delete(lists, { id: target.id })
  })

  it('POST /lists/:id/copy-items rejects copying into itself with 400', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Self copy', ['A', 'B'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/copy-items`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at),
      },
      body: JSON.stringify({ targetId: source.id, itemIds: [source.items[0].id] }),
    })
    assert.equal(response.status, 400)

    await db.delete(lists, { id: source.id })
  })

  it('POST /lists/:id/copy-items rejects unknown item ids with 400', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Unknown items source', ['A'])
    let target = await createListFor(userCookie, userCsrfToken, 'Unknown items target', ['B'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/copy-items`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at),
      },
      body: JSON.stringify({ targetId: target.id, itemIds: ['does-not-exist'] }),
    })
    assert.equal(response.status, 400)

    await db.delete(lists, { id: source.id })
    await db.delete(lists, { id: target.id })
  })

  it('POST /lists/:id/copy-items rejects when any requested item id is unknown', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Partial source', ['A', 'B'])
    let target = await createListFor(userCookie, userCsrfToken, 'Partial target', ['C'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/copy-items`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at),
      },
      body: JSON.stringify({
        targetId: target.id,
        itemIds: [source.items[0].id, 'does-not-exist'],
      }),
    })
    assert.equal(response.status, 400)

    // The one valid id must NOT be copied on its own.
    let targetRow = await db.findOne(lists, { where: { id: target.id } })
    assert.ok(targetRow, 'target row still exists')
    if (targetRow) {
      assert.equal(
        (targetRow.list as unknown as unknown[]).length,
        1,
        'target must be unchanged when any requested id is unknown',
      )
    }

    await db.delete(lists, { id: source.id })
    await db.delete(lists, { id: target.id })
  })

  it('POST /lists/:id/copy-items without If-Match returns 400', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Copy no precondition', ['A'])
    let target = await createListFor(userCookie, userCsrfToken, 'Copy no precondition target', [
      'B',
    ])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/copy-items`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({ targetId: target.id, itemIds: [source.items[0].id] }),
    })
    assert.equal(response.status, 400)

    await db.delete(lists, { id: source.id })
    await db.delete(lists, { id: target.id })
  })

  it("POST /lists/:id/copy-items returns 404 for another user's target list", async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'User copy source', ['A'])
    let adminTarget = await createListFor(adminCookie, adminCsrfToken, 'Admin copy target', ['B'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/copy-items`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at),
      },
      body: JSON.stringify({ targetId: adminTarget.id, itemIds: [source.items[0].id] }),
    })
    assert.equal(response.status, 404)

    await db.delete(lists, { id: source.id })
    await db.delete(lists, { id: adminTarget.id })
  })

  it('POST /lists/:id/copy-items with stale If-Match returns 409 with the current source row', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Stale copy source', ['A'])
    let target = await createListFor(userCookie, userCsrfToken, 'Stale copy target', ['B'])

    let response = await router.fetch(`${LISTS_URL}/${source.id}/copy-items`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(source.updated_at - 1),
      },
      body: JSON.stringify({ targetId: target.id, itemIds: [source.items[0].id] }),
    })
    assert.equal(response.status, 409)
    let body = await response.json()
    assert.equal(body.id, source.id, 'body carries the current source row')

    await db.delete(lists, { id: source.id })
    await db.delete(lists, { id: target.id })
  })

  // -----------------------------------------------------------------------
  // POST /lists/:id/insert-list — copy a list as a nested snapshot element
  // -----------------------------------------------------------------------

  it('POST /lists/:id/insert-list appends the source items as a nested snapshot', async () => {
    let sourceResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        title: 'Einkaufen',
        description: 'Wöchentlich',
        items: [
          {
            id: 'src-a',
            label: 'Milch',
            done: true,
            priority: 'high',
            due: '2026-01-02',
            tags: ['Haushalt'],
          },
          { id: 'src-b', label: 'Brot' },
        ],
      }),
    })
    assert.equal(sourceResponse.status, 200)
    let source = await sourceResponse.json()
    let target = await createListFor(userCookie, userCsrfToken, 'Projekt', ['Bestehend'])

    let response = await router.fetch(`${LISTS_URL}/${target.id}/insert-list`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(target.updated_at),
      },
      body: JSON.stringify({ sourceId: source.id }),
    })
    assert.equal(response.status, 200)
    let body = await response.json()
    assert.equal(body.id, target.id)
    assert.equal(body.description, 'Projekt')
    assert.equal(body.items.length, 2)
    assert.equal(body.items[0].label, 'Bestehend')

    let snapshot = body.items[1]
    assert.equal(snapshot.kind, 'list')
    assert.equal(snapshot.label, 'Einkaufen')
    assert.equal(snapshot.items.length, 2)
    assert.equal(snapshot.items[0].label, 'Milch')
    assert.equal(snapshot.items[0].done, true)
    assert.equal(snapshot.items[0].priority, 'high')
    assert.equal(snapshot.items[0].due, '2026-01-02')
    assert.deepEqual(snapshot.items[0].tags, ['Haushalt'])
    assert.notEqual(snapshot.items[0].id, 'src-a', 'snapshot child gets a fresh id')
    assert.notEqual(snapshot.items[1].id, 'src-b', 'second snapshot child gets a fresh id')
    assert.ok(body.updated_at >= target.updated_at)

    // Source row unchanged.
    let sourceRow = await db.findOne(lists, { where: { id: source.id } })
    assert.ok(sourceRow)
    assert.equal(Number(sourceRow.updated_at), Number(source.updated_at))
    let sourceItems = sourceRow.list as Array<Record<string, unknown>>
    assert.equal(sourceItems.length, 2)
    assert.equal(sourceItems[0]!.id, 'src-a')

    // Saving the host list again preserves the nested snapshot.
    let patchResponse = await router.fetch(`${LISTS_URL}/${target.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(body.updated_at),
      },
      body: JSON.stringify({ items: body.items }),
    })
    assert.equal(patchResponse.status, 200)
    let patched = await patchResponse.json()
    assert.deepEqual(patched.items[1], snapshot)

    await db.delete(lists, { id: source.id })
    await db.delete(lists, { id: target.id })
  })

  it('POST /lists/:id/insert-list rejects invalid or stale requests with 400/404/409', async () => {
    let source = await createListFor(userCookie, userCsrfToken, 'Insert source', ['A'])
    let target = await createListFor(userCookie, userCsrfToken, 'Insert target', ['Keep'])
    let emptyResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({ title: 'Leer', description: '', items: [] }),
    })
    assert.equal(emptyResponse.status, 200)
    let empty = await emptyResponse.json()

    let post = (body: unknown, ifMatch?: string) =>
      router.fetch(`${LISTS_URL}/${target.id}/insert-list`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Csrf-Token': userCsrfToken,
          Cookie: userCookie,
          ...(ifMatch !== undefined ? { 'If-Match': ifMatch } : {}),
        },
        body: JSON.stringify(body),
      })

    let same = await post({ sourceId: target.id }, String(target.updated_at))
    assert.equal(same.status, 400)
    assert.match((await same.json()).error, /itself/)

    let emptyResult = await post({ sourceId: empty.id }, String(target.updated_at))
    assert.equal(emptyResult.status, 400)
    assert.match((await emptyResult.json()).error, /empty/)

    let invalidId = await post({ sourceId: 1.5 }, String(target.updated_at))
    assert.equal(invalidId.status, 400)

    let missingPrecondition = await post({ sourceId: source.id })
    assert.equal(missingPrecondition.status, 400)
    assert.match((await missingPrecondition.json()).error, /If-Match/)

    let stale = await post({ sourceId: source.id }, String(target.updated_at - 1))
    assert.equal(stale.status, 409)
    assert.equal(stale.headers.get('ETag'), String(target.updated_at))
    let staleBody = await stale.json()
    assert.equal(staleBody.id, target.id)
    assert.equal(staleBody.items.length, 1)

    let unknown = await post({ sourceId: 999_999_999 }, String(target.updated_at))
    assert.equal(unknown.status, 404)

    let foreignTarget = await createListFor(adminCookie, adminCsrfToken, 'Admin target', ['B'])
    let foreign = await router.fetch(`${LISTS_URL}/${foreignTarget.id}/insert-list`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(foreignTarget.updated_at),
      },
      body: JSON.stringify({ sourceId: source.id }),
    })
    assert.equal(foreign.status, 404, 'a user cannot insert into another user owned list')

    await db.delete(lists, { id: source.id })
    await db.delete(lists, { id: target.id })
    await db.delete(lists, { id: empty.id })
    await db.delete(lists, { id: foreignTarget.id })
  })

  // -----------------------------------------------------------------------
  // POST /lists/:id/delete — destroy a list
  // -----------------------------------------------------------------------

  it('POST /lists/:id/delete soft-deletes own list and renders the undo notice', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        title: 'Delete Undo List',
        description: 'List to delete',
        items: [{ label: 'Item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()
    try {
      let deleteResponse = await router.fetch(`${LISTS_URL}/${id}/delete`, {
        method: 'POST',
        headers: {
          'X-Csrf-Token': userCsrfToken,
          Cookie: userCookie,
        },
      })
      assert.equal(deleteResponse.status, 303)
      let location = deleteResponse.headers.get('Location')
      assert.equal(location, '/lists')

      let row = await db.findOne(lists, { where: { id } })
      assert.ok(row, 'list row stays as a tombstone for undo')
      assert.ok(row.deleted_at != null, 'the list is soft-deleted immediately')

      let follow = await router.fetch(BASE + location, { headers: { Cookie: userCookie } })
      let html = await follow.text()
      assert.ok(html.includes('data-undo-notice'), 'the redirect renders the sidebar undo notice')
      assert.ok(html.includes('Liste „Delete Undo List“ entfernt.'), 'the notice names the list')
      assert.ok(
        html.includes(`action="/lists/${id}/restore`),
        'the notice posts to the restore route',
      )
      assert.ok(html.includes('Rückgängig'), 'the notice offers an Undo button')
      assert.ok(html.includes('Liste gelöscht.'), 'the delete flashes success')
      assert.ok(
        !html.includes(`data-list-id="${id}"`),
        'the deleted list is omitted from the sidebar',
      )

      let second = await router.fetch(BASE + location, { headers: { Cookie: userCookie } })
      let secondHtml = await second.text()
      assert.ok(
        !secondHtml.includes('data-undo-notice'),
        'the undo notice is one-shot and gone on the next render',
      )
      assert.ok(!secondHtml.includes('Liste gelöscht.'), 'the flash is consumed once')
    } finally {
      await db.delete(lists, { id })
    }
  })

  it('POST /lists/9999999/delete returns 404 for non-existent list', async () => {
    let response = await router.fetch(`${LISTS_URL}/9999999/delete`, {
      method: 'POST',
      headers: {
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
    })
    assert.equal(response.status, 404)
    let body = await response.json()
    assert.ok(body.error, 'response should include an error message')
  })

  it('POST /lists/:id/delete returns 404 for another users list', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': adminCsrfToken,
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        description: 'Admin owned list',
        items: [{ label: 'Admin item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()

    let response = await router.fetch(`${LISTS_URL}/${id}/delete`, {
      method: 'POST',
      headers: {
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
    })
    assert.equal(response.status, 404)
    let body = await response.json()
    assert.ok(body.error, 'response should include an error message')

    let row = await db.findOne(lists, { where: { id } })
    assert.ok(row, 'list should still exist')
  })

  it('POST /lists/invalid/delete returns 400 for invalid list ID', async () => {
    let response = await router.fetch(`${LISTS_URL}/invalid/delete`, {
      method: 'POST',
      headers: {
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
    })
    assert.equal(response.status, 400)
    let body = await response.json()
    assert.ok(body.error, 'response should include an error message')
  })

  it('POST /lists/:id/delete as admin deletes any users list', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'Admin delete target',
        items: [{ label: 'Item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()

    let deleteResponse = await router.fetch(`${LISTS_URL}/${id}/delete`, {
      method: 'POST',
      headers: {
        'X-Csrf-Token': adminCsrfToken,
        Cookie: adminCookie,
      },
    })
    assert.equal(deleteResponse.status, 303)

    let row = await db.findOne(lists, { where: { id } })
    assert.ok(row, 'admin delete keeps the row as a tombstone for undo')
    assert.ok(row.deleted_at != null, 'admin delete soft-deletes immediately')

    // Consume the admin's pending notice so it cannot leak into later renders.
    let follow = await router.fetch(BASE + (deleteResponse.headers.get('Location') || ''), {
      headers: { Cookie: adminCookie },
    })
    assert.ok((await follow.text()).includes('data-undo-notice'))
    await db.delete(lists, { id })
  })

  it('POST /lists/:id/restore restores a soft-deleted list idempotently', async () => {
    let marker = 'restore-undo-' + Date.now()
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        title: 'Restore Undo List',
        description: marker,
        items: [{ label: 'Item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()
    try {
      let state = `filter=${marker}&sort=name&size=30`
      let deleteResponse = await router.fetch(`${LISTS_URL}/${id}/delete?${state}`, {
        method: 'POST',
        headers: {
          'X-Csrf-Token': userCsrfToken,
          Cookie: userCookie,
        },
      })
      assert.equal(deleteResponse.status, 303)
      assert.equal(deleteResponse.headers.get('Location'), `/lists?${state}`)

      let notice = await router.fetch(BASE + (deleteResponse.headers.get('Location') || ''), {
        headers: { Cookie: userCookie },
      })
      let noticeHtml = await notice.text()
      assert.ok(
        new RegExp(
          `action="/lists/${id}/restore\\?[^"]*filter=${marker}[^"]*sort=name[^"]*size=30`,
        ).test(noticeHtml),
        'the restore form carries the current sidebar state',
      )

      let restoreResponse = await router.fetch(`${LISTS_URL}/${id}/restore?${state}`, {
        method: 'POST',
        headers: {
          'X-Csrf-Token': userCsrfToken,
          Cookie: userCookie,
        },
      })
      assert.equal(restoreResponse.status, 303)
      assert.equal(restoreResponse.headers.get('Location'), `/lists?${state}`)

      let follow = await router.fetch(BASE + (restoreResponse.headers.get('Location') || ''), {
        headers: { Cookie: userCookie },
      })
      let followHtml = await follow.text()
      assert.ok(followHtml.includes('Liste wiederhergestellt.'), 'restore flashes success')
      assert.ok(followHtml.includes(`data-list-id="${id}"`), 'the restored list returns')
      assert.ok(!followHtml.includes('data-undo-notice'), 'restore consumes the notice')

      let restoredRow = await db.findOne(lists, { where: { id } })
      assert.equal(restoredRow?.deleted_at, null, 'restore clears the tombstone')

      // Retrying a restore after a lost response is a no-op success.
      let retried = await router.fetch(`${LISTS_URL}/${id}/restore?${state}`, {
        method: 'POST',
        headers: {
          'X-Csrf-Token': userCsrfToken,
          Cookie: userCookie,
        },
      })
      assert.equal(retried.status, 303)
      let retriedFollow = await router.fetch(BASE + (retried.headers.get('Location') || ''), {
        headers: { Cookie: userCookie },
      })
      assert.ok(
        (await retriedFollow.text()).includes('Liste wiederhergestellt.'),
        'a retried restore still reports success',
      )
      assert.equal((await db.findOne(lists, { where: { id } }))?.deleted_at, null)
    } finally {
      await db.delete(lists, { id })
    }
  })

  it('POST /lists/:id/restore refuses another users tombstoned list', async () => {
    let marker = 'foreign-restore-' + Date.now()
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': adminCsrfToken,
        Cookie: adminCookie,
      },
      body: JSON.stringify({ title: 'Admin Restore Target', description: marker }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()
    try {
      let deleted = await router.fetch(`${LISTS_URL}/${id}/delete`, {
        method: 'POST',
        headers: { 'X-Csrf-Token': adminCsrfToken, Cookie: adminCookie },
      })
      assert.equal(deleted.status, 303)
      await router.fetch(BASE + (deleted.headers.get('Location') || ''), {
        headers: { Cookie: adminCookie },
      })

      let restore = await router.fetch(`${LISTS_URL}/${id}/restore`, {
        method: 'POST',
        headers: { 'X-Csrf-Token': userCsrfToken, Cookie: userCookie },
      })
      assert.equal(restore.status, 303)
      let follow = await router.fetch(BASE + (restore.headers.get('Location') || ''), {
        headers: { Cookie: userCookie },
      })
      assert.ok((await follow.text()).includes('Liste nicht gefunden.'))
      assert.ok(
        (await db.findOne(lists, { where: { id } }))?.deleted_at != null,
        'another user cannot restore the tombstone',
      )
    } finally {
      await db.delete(lists, { id })
    }
  })

  it('POST /lists/invalid/restore redirects with an error flash', async () => {
    let response = await router.fetch(`${LISTS_URL}/invalid/restore`, {
      method: 'POST',
      headers: { 'X-Csrf-Token': userCsrfToken, Cookie: userCookie },
    })
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('Location'), '/lists')
    let follow = await router.fetch(LISTS_URL, { headers: { Cookie: userCookie } })
    assert.ok((await follow.text()).includes('Ungültige Listen-ID.'))
  })

  // -----------------------------------------------------------------------
  // GET /admin/lists — admin page (admin-gated)
  // -----------------------------------------------------------------------

  it('GET /admin/lists redirects to login when not authenticated', async () => {
    let response = await router.fetch(ADMIN_LISTS_URL)
    assert.equal(response.status, 302)
    let location = response.headers.get('Location')
    assert.ok(location?.startsWith(routes.auth.login.index.href()), 'should redirect to login')
  })

  it('GET /admin/lists returns 403 for non-admin users', async () => {
    let response = await router.fetch(ADMIN_LISTS_URL, {
      headers: { Cookie: nonAdminCookie },
    })
    assert.equal(response.status, 403)
    let text = await response.text()
    assert.ok(
      text.includes('403') || text.includes('admin access'),
      'response should indicate forbidden access',
    )
  })

  it('GET /admin/lists returns 200 for admin users', async () => {
    let response = await router.fetch(ADMIN_LISTS_URL, {
      headers: { Cookie: adminCookie },
    })
    assert.equal(response.status, 200)
  })

  it('GET /admin/lists renders each list description in the title cell', async () => {
    // The description is no longer its own column; it renders as a subtitle
    // under the title, so assert on a freshly-seeded row that is guaranteed to
    // be on the first page.
    let description = `DescriptionProbe-${Date.now()}`
    await db.create(lists, { title: 'Description probe', description, list: [] })

    let response = await router.fetch(ADMIN_LISTS_URL, {
      headers: { Cookie: adminCookie },
    })
    assert.equal(response.status, 200)
    let text = await response.text()
    assert.ok(text.includes(description), 'row should render the list description as a subtitle')
  })

  // -----------------------------------------------------------------------
  // GET /admin/lists — filter tests with GIN-backed search
  // -----------------------------------------------------------------------

  it('GET /admin/lists?filter= finds lists by description', async () => {
    let response = await router.fetch(`${ADMIN_LISTS_URL}?filter=Admin+visible`, {
      headers: { Cookie: adminCookie },
    })
    assert.equal(response.status, 200)
    let text = await response.text()
    assert.ok(text.includes('Admin visible list'), 'should find list with matching description')
  })

  it('GET /admin/lists?filter= finds lists by item label', async () => {
    let response = await router.fetch(`${ADMIN_LISTS_URL}?filter=Milk`, {
      headers: { Cookie: adminCookie },
    })
    assert.equal(response.status, 200)
    let text = await response.text()
    assert.ok(text.includes('My grocery'), 'should find list containing item with matching label')
  })

  it('GET /admin/lists?filter= is case-insensitive', async () => {
    let response = await router.fetch(`${ADMIN_LISTS_URL}?filter=milk`, {
      headers: { Cookie: adminCookie },
    })
    assert.equal(response.status, 200)
    let text = await response.text()
    assert.ok(text.includes('My grocery'), 'should match case-insensitively')
  })

  it('GET /admin/lists without filter shows all lists', async () => {
    let response = await router.fetch(ADMIN_LISTS_URL, {
      headers: { Cookie: adminCookie },
    })
    assert.equal(response.status, 200)
    let text = await response.text()
    assert.ok(text.includes('Gespeicherte Listen'), 'should render the page')
    assert.ok(
      text.includes('data-rmx-history="replace"'),
      'filter form should carry data-rmx-history="replace"',
    )
    assert.ok(
      text.includes('data-rmx-target="admin-content"'),
      'filter form should target the admin content frame',
    )
  })

  it('GET /admin/lists?filter= shows empty state when no match', async () => {
    let response = await router.fetch(`${ADMIN_LISTS_URL}?filter=ZZZZNOTFOUND`, {
      headers: { Cookie: adminCookie },
    })
    assert.equal(response.status, 200)
    let text = await response.text()
    assert.ok(
      text.includes('Keine Listen für diese Suche gefunden.'),
      'should show search-specific empty state',
    )
  })

  it('GET /admin/lists?filter= renders filter input with current value', async () => {
    let response = await router.fetch(`${ADMIN_LISTS_URL}?filter=test`, {
      headers: { Cookie: adminCookie },
    })
    assert.equal(response.status, 200)
    let text = await response.text()
    assert.ok(
      text.includes('value="test"') || text.includes("value='test'"),
      'filter input should show current filter value',
    )
  })

  it('GET /admin/lists?filter= shows Clear link', async () => {
    let response = await router.fetch(`${ADMIN_LISTS_URL}?filter=test`, {
      headers: { Cookie: adminCookie },
    })
    assert.equal(response.status, 200)
    let text = await response.text()
    assert.ok(text.includes('Zurücksetzen'), 'should show Zurücksetzen link when filter is active')
  })

  it('GET /admin/lists without filter does not show Clear link', async () => {
    let response = await router.fetch(ADMIN_LISTS_URL, {
      headers: { Cookie: adminCookie },
    })
    assert.equal(response.status, 200)
    let text = await response.text()
    assert.ok(text.includes('Suchen'), 'should show search button')
    assert.ok(
      !text.includes('Zurücksetzen'),
      'should NOT show Zurücksetzen link when no filter is active',
    )
  })

  it('GET /admin/lists preserves filter across pagination', async () => {
    let response = await router.fetch(`${ADMIN_LISTS_URL}?filter=Milk&offset=0`, {
      headers: { Cookie: adminCookie },
    })
    assert.equal(response.status, 200)
    let text = await response.text()
    assert.ok(
      text.includes('filter=Milk') || text.includes('filter=milk'),
      'pagination links should preserve filter',
    )
  })

  it('GET /admin/lists?filter= renders item labels from parsed JSONB', async () => {
    let uniqueLabel = `RenderedItem-${Date.now()}`
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'JSONB Parse Test List',
        items: [
          { id: 'a', label: uniqueLabel },
          { id: 'b', label: 'Second Item' },
        ],
      }),
    })
    assert.equal(saveResponse.status, 200)

    let response = await router.fetch(
      `${ADMIN_LISTS_URL}?filter=${encodeURIComponent(uniqueLabel)}`,
      {
        headers: { Cookie: adminCookie },
      },
    )
    assert.equal(response.status, 200)
    let text = await response.text()

    assert.ok(
      text.includes(uniqueLabel),
      'filtered list should render item labels from parsed JSONB',
    )
    assert.ok(text.includes('JSONB Parse Test List'), 'filtered list should show its description')
  })

  // -----------------------------------------------------------------------
  // Title field
  // -----------------------------------------------------------------------

  it('POST /lists accepts an optional title and returns it', async () => {
    let response = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        title: 'Titelliste',
        description: 'Beschreibung',
        items: [{ label: 'Item' }],
      }),
    })
    assert.equal(response.status, 200)
    let data = await response.json()
    assert.equal(data.title, 'Titelliste')
    assert.equal(data.description, 'Beschreibung')
  })

  it('GET /lists sidebar renders the list title', async () => {
    let title = `SidebarTitle-${Date.now()}`
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        title,
        description: 'Long description',
        items: [{ label: 'Item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)

    let response = await router.fetch(LISTS_URL, { headers: { Cookie: userCookie } })
    let text = await response.text()
    assert.ok(text.includes(title), 'sidebar should render the list title')
  })

  it('admin search matches a list by title when the description differs', async () => {
    let title = `SearchTitle-${Date.now()}`
    let description = `SearchDesc-${Date.now()}`
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        title,
        description,
        items: [{ label: 'Item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)

    let response = await router.fetch(`${ADMIN_LISTS_URL}?filter=${encodeURIComponent(title)}`, {
      headers: { Cookie: adminCookie },
    })
    assert.equal(response.status, 200)
    let text = await response.text()
    assert.ok(
      text.includes(description),
      'admin search should match a list by title even when description differs',
    )
  })

  it('PATCH /lists/:id (partial) clears an existing title to empty', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        title: 'To be cleared',
        description: 'Keeps desc',
        items: [{ label: 'Item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id, updated_at } = await saveResponse.json()

    let patchResponse = await router.fetch(`${LISTS_URL}/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(updated_at),
      },
      body: JSON.stringify({ title: '' }),
    })
    assert.equal(patchResponse.status, 200, 'clearing a title to empty should be allowed')
    let body = await patchResponse.json()
    assert.equal(body.title, '', 'stored title should be empty')
    assert.equal(body.description, 'Keeps desc', 'description should be preserved')
  })

  // -----------------------------------------------------------------------
  // Per-item metadata (priority / due / tags)
  // -----------------------------------------------------------------------

  it('POST /lists accepts per-item metadata and returns it', async () => {
    let response = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        description: 'Metadata list',
        items: [
          { label: 'Urgent', priority: 'high', due: '2025-12-31', tags: ['work', 'soon'] },
          { label: 'Plain' },
        ],
      }),
    })
    assert.equal(response.status, 200)
    let body = await response.json()
    assert.equal(body.items.length, 2)
    assert.equal(body.items[0]!.priority, 'high')
    assert.equal(body.items[0]!.due, '2025-12-31')
    assert.deepEqual(body.items[0]!.tags, ['work', 'soon'])
    assert.equal(body.items[1]!.priority, undefined)
  })

  it('PATCH /lists/:id (partial) rejects an invalid priority', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({ description: 'Bad prio', items: [{ label: 'A' }] }),
    })
    assert.equal(saveResponse.status, 200)
    let { id, updated_at } = await saveResponse.json()

    let patchResponse = await router.fetch(`${LISTS_URL}/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(updated_at),
      },
      body: JSON.stringify({ items: [{ label: 'A', priority: 'nope' }] }),
    })
    assert.equal(patchResponse.status, 400)
    let body = await patchResponse.json()
    assert.ok(body.error, 'invalid priority should be rejected')
  })

  it('PATCH /lists/:id (partial) rejects an item label over the export cap', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({ description: 'Label cap', items: [{ label: 'A' }] }),
    })
    assert.equal(saveResponse.status, 200)
    let { id, updated_at } = await saveResponse.json()

    try {
      let patchResponse = await router.fetch(`${LISTS_URL}/${id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-Csrf-Token': userCsrfToken,
          Cookie: userCookie,
          'If-Match': String(updated_at),
        },
        body: JSON.stringify({
          items: [{ label: 'x'.repeat(LIST_ITEM_LABEL_MAX_CHARS + 1) }],
        }),
      })
      assert.equal(patchResponse.status, 400)
      let body = await patchResponse.json()
      assert.ok(body.error, 'an oversized item label should be rejected')
    } finally {
      await db.delete(lists, { id })
    }
  })

  it('PATCH /lists/:id (partial) persists and clears per-item metadata', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({ description: 'Patch meta', items: [{ label: 'A' }] }),
    })
    assert.equal(saveResponse.status, 200)
    let { id, updated_at } = await saveResponse.json()

    let setResponse = await router.fetch(`${LISTS_URL}/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(updated_at),
      },
      body: JSON.stringify({
        items: [{ label: 'A', priority: 'medium', due: '2026-01-01', tags: ['x'] }],
      }),
    })
    assert.equal(setResponse.status, 200)
    let setBody = await setResponse.json()
    assert.equal(setBody.items[0]!.priority, 'medium')

    let clearResponse = await router.fetch(`${LISTS_URL}/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
        'If-Match': String(setBody.updated_at),
      },
      body: JSON.stringify({ items: [{ label: 'A' }] }),
    })
    assert.equal(clearResponse.status, 200)
    let clearBody = await clearResponse.json()
    assert.equal(clearBody.items[0]!.priority, undefined)
    assert.equal(clearBody.items[0]!.due, undefined)
    assert.equal(clearBody.items[0]!.tags, undefined)
  })

  // -----------------------------------------------------------------------
  // Duplicate / copy list
  // -----------------------------------------------------------------------

  it('POST /lists/:id/copy duplicates the list and redirects to its load URL', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({
        title: 'To copy',
        description: 'Original desc',
        items: [{ label: 'Item A', priority: 'high' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let body = await saveResponse.json()
    let { id } = body
    let sourceItemId = body.items[0]!.id as string

    let copyResponse = await router.fetch(`${LISTS_URL}/${id}/copy`, {
      method: 'POST',
      headers: {
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
    })
    assert.equal(copyResponse.status, 303)
    let location = copyResponse.headers.get('Location')
    assert.ok(location?.startsWith('/lists?load='), 'should redirect to the new list load URL')

    let copyId = Number(new URL(location!, 'https://remix.run').searchParams.get('load'))
    assert.ok(Number.isFinite(copyId) && copyId > 0, 'redirect should carry the new id')
    assert.ok(copyId !== id, 'copy id must differ from the source')

    let copyRow = await db.findOne(lists, { where: { id: copyId } })
    assert.ok(copyRow, 'copied row should exist')
    if (copyRow) {
      let copy = copyRow.list as unknown as Array<Record<string, unknown>>
      assert.equal(copy[0]!.label, 'Item A')
      assert.equal(copy[0]!.priority, 'high', 'metadata carried to the copy')
      assert.notEqual(copy[0]!.id, sourceItemId, 'copied item should get a fresh id')
    }

    // Cleanup both rows.
    await db.delete(lists, { id })
    await db.delete(lists, { id: copyId })
  })

  it('POST /lists/:id/copy returns 404 for another users list', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': adminCsrfToken,
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        description: 'Admin owned copy me',
        items: [{ label: 'Admin item' }],
      }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()

    let response = await router.fetch(`${LISTS_URL}/${id}/copy`, {
      method: 'POST',
      headers: {
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
    })
    assert.equal(response.status, 404)
    let body = await response.json()
    assert.ok(body.error, 'response should include an error message')

    await db.delete(lists, { id })
  })

  it('POST /lists/invalid/copy returns 400 for invalid list ID', async () => {
    let response = await router.fetch(`${LISTS_URL}/invalid/copy`, {
      method: 'POST',
      headers: {
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
    })
    assert.equal(response.status, 400)
    let body = await response.json()
    assert.ok(body.error, 'response should include an error message')
  })

  it('POST /lists/:id/copy preserves the sidebar offset in the redirect', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({ description: 'Offset copy', items: [{ label: 'A' }] }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()

    let response = await router.fetch(`${LISTS_URL}/${id}/copy?offset=15`, {
      method: 'POST',
      headers: {
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
    })
    assert.equal(response.status, 303)
    let location = response.headers.get('Location')
    assert.ok(location?.startsWith('/lists?load='), 'should redirect to the new list load URL')
    assert.ok(location?.includes('&offset=15'), 'should preserve the sidebar page offset')

    let copyId = Number(new URL(location!, 'https://remix.run').searchParams.get('load'))
    await db.delete(lists, { id })
    await db.delete(lists, { id: copyId })
  })

  it('GET /lists preserves the active filter on pagination links', async () => {
    // 16 matching lists force a second page, so the "Nächste" link renders.
    let marker = 'pgfilter-' + Date.now()
    let ids: number[] = []
    try {
      for (let i = 0; i < 16; i++) {
        let saveResponse = await router.fetch(LISTS_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Csrf-Token': userCsrfToken,
            Cookie: userCookie,
          },
          body: JSON.stringify({ description: marker + ' ' + i, items: [] }),
        })
        assert.equal(saveResponse.status, 200)
        ids.push((await saveResponse.json()).id)
      }

      let response = await router.fetch(LISTS_URL + '?filter=' + marker + '&sort=name&size=15', {
        headers: { Cookie: userCookie },
      })
      assert.equal(response.status, 200)
      let text = await response.text()
      assert.ok(text.includes('Nächste'), 'a second page should render a next link')
      assert.ok(
        text.includes('filter=' + marker),
        'pagination links must carry the active filter forward',
      )
      assert.ok(text.includes('sort=name'), 'pagination links must carry the active sort')
      assert.ok(text.includes('size=15'), 'pagination links must carry the page size')
    } finally {
      for (let id of ids) await db.delete(lists, { id })
    }
  })

  it('POST /lists/:id/copy preserves the sidebar filter in the redirect', async () => {
    let saveResponse = await router.fetch(LISTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
      body: JSON.stringify({ description: 'Filter copy', items: [{ label: 'A' }] }),
    })
    assert.equal(saveResponse.status, 200)
    let { id } = await saveResponse.json()

    let response = await router.fetch(LISTS_URL + '/' + id + '/copy?filter=needle', {
      method: 'POST',
      headers: {
        'X-Csrf-Token': userCsrfToken,
        Cookie: userCookie,
      },
    })
    assert.equal(response.status, 303)
    let location = response.headers.get('Location')
    assert.ok(location?.startsWith('/lists?load='), 'should redirect to the new list load URL')
    assert.ok(location?.includes('&filter=needle'), 'should preserve the sidebar filter')

    let copyId = Number(new URL(location!, 'https://remix.run').searchParams.get('load'))
    await db.delete(lists, { id })
    await db.delete(lists, { id: copyId })
  })

  // GET resolvers for the frame-committed POST action paths. The frame commits
  // `/lists/:id/copy|delete` as its address after a form submission, so a
  // reload must resolve instead of 404ing on the POST-only path.
  it('GET /lists/:id/copy resolves to the grid with the sidebar state', async () => {
    let response = await router.fetch(LISTS_URL + '/1/copy?offset=15&filter=needle', {
      headers: { Cookie: userCookie },
    })
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('Location'), '/lists?offset=15&filter=needle')
  })

  it('GET /lists/:id/delete resolves to the grid with the sidebar state', async () => {
    let response = await router.fetch(LISTS_URL + '/1/delete?sort=name', {
      headers: { Cookie: userCookie },
    })
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('Location'), '/lists?sort=name')
  })

  it('GET /lists/:id/restore resolves to the grid with the sidebar state', async () => {
    let response = await router.fetch(LISTS_URL + '/1/restore?offset=15&sort=name', {
      headers: { Cookie: userCookie },
    })
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('Location'), '/lists?offset=15&sort=name')
  })
})
