import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { createElement, type Handle } from 'remix/component'
import { renderToString } from 'remix/component/server'
import { asyncContext } from 'remix/middleware/async-context'
import type { RequestContext } from 'remix/router'
import { ClientGridPage } from './grid-page.tsx'

/**
 * Runs a render inside a request context that carries the admin content frame
 * target. The component reads the target from the async context (the real
 * controller render always runs inside one); without it the page correctly
 * names no frame.
 */
async function renderInAdminFrame<T>(run: () => T): Promise<T> {
  let context = {
    request: new Request('https://remix.run/admin/clients', {
      headers: { 'X-Remix-Target': 'admin-content' },
    }),
  } as unknown as RequestContext
  let result!: T
  await asyncContext()(context, async () => {
    result = run()
    return new Response('ok')
  })
  return result
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface RemixElement {
  type: string | Function
  props: Record<string, unknown>
  key?: unknown
  $rmx: true
}

/**
 * Values a node contributes: its children plus every prop value. The shared
 * grid primitives carry content in props (`head`, `label`, `message`, `href`),
 * so a direct-tree assertion must look through props too — otherwise moving a
 * page onto SortHeader/GridTable would hide its text from these tests.
 */
function nodeValues(node: unknown): unknown[] {
  if (!node || typeof node !== 'object') return []
  let values: unknown[] = []
  for (let value of Object.values((node as RemixElement).props ?? {})) {
    if (Array.isArray(value)) values.push(...value)
    else values.push(value)
  }
  return values
}

function treeContainsText(node: unknown, text: string): boolean {
  if (!node) return false
  if (Array.isArray(node)) return node.some((child) => treeContainsText(child, text))
  if (typeof node === 'string') return node.includes(text)
  if (typeof node === 'number' || typeof node === 'bigint') {
    return String(node).includes(text)
  }
  if (typeof node === 'object' && node !== null) {
    for (let value of nodeValues(node)) {
      if (treeContainsText(value, text)) return true
    }
  }
  return false
}

function findElementsWithProp(node: unknown, prop: string, value?: unknown): RemixElement[] {
  if (!node) return []
  if (Array.isArray(node)) {
    return node.flatMap((child) => findElementsWithProp(child, prop, value))
  }
  let matches: RemixElement[] = []
  if (typeof node === 'object' && node !== null) {
    let el = node as RemixElement
    let props = el.props ?? {}
    if (prop in props && (value === undefined || props[prop] === value)) {
      matches.push(el)
    }
    for (let child of nodeValues(node)) {
      matches.push(...findElementsWithProp(child, prop, value))
    }
  }
  return matches
}

/** True when a <button> is nested inside an <a> — invalid HTML that breaks link semantics. */
function hasButtonInsideAnchor(node: unknown, insideAnchor = false): boolean {
  if (!node || typeof node !== 'object') return false
  if (Array.isArray(node)) {
    return node.some((child) => hasButtonInsideAnchor(child, insideAnchor))
  }
  let el = node as RemixElement
  if (insideAnchor && el.type === 'button') return true
  if (!el.props?.children) return false
  let children = Array.isArray(el.props.children) ? el.props.children : [el.props.children]
  let nested = insideAnchor || el.type === 'a'
  return children.some((child) => hasButtonInsideAnchor(child, nested))
}

// ---------------------------------------------------------------------------
// Sample data
// ---------------------------------------------------------------------------

const sampleRows = [
  {
    id: 1,
    name: 'User 1',
    email: 'user1@example.com',
    role: 'Admin' as const,
    status: 'Active' as const,
    registered: Date.parse('2026-05-01'),
    deleted_at: null,
  },
  {
    id: 2,
    name: 'User 2',
    email: 'user2@example.com',
    role: 'Editor' as const,
    status: 'Active' as const,
    registered: Date.parse('2026-04-28'),
    deleted_at: null,
  },
  {
    id: 3,
    name: 'User 3',
    email: 'user3@example.com',
    role: 'Viewer' as const,
    status: 'Inactive' as const,
    registered: Date.parse('2026-04-25'),
    deleted_at: null,
  },
]

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

function makeHandle<P>(props: P): Handle<P> {
  return { id: 'test', props } as unknown as Handle<P>
}

describe('ClientGridPage', () => {
  it('returns a render function', () => {
    let renderFn = ClientGridPage(
      makeHandle({ rows: [], offset: 0, hasPrev: false, hasNext: false }),
    )
    assert.equal(typeof renderFn, 'function')
  })

  it('renders rows with data', () => {
    let renderFn = ClientGridPage(
      makeHandle({ rows: sampleRows, offset: 0, hasPrev: false, hasNext: true }),
    )
    let tree = renderFn()

    assert.ok(tree, 'should produce a tree')
    assert.ok(treeContainsText(tree, 'User 1'), 'should show first user')
    assert.ok(treeContainsText(tree, 'User 3'), 'should show last user')
    assert.ok(treeContainsText(tree, 'user1@example.com'), 'should show email')
    assert.ok(treeContainsText(tree, 'Admin'), 'should show role')
    assert.ok(treeContainsText(tree, 'Inaktiv'), 'should show status')
  })

  it('renders the UTC registration day for a timestamp near local midnight', () => {
    let lateMidnightRow = {
      ...sampleRows[0]!,
      registered: Date.UTC(2026, 4, 1, 23, 30),
    }
    let renderFn = ClientGridPage(
      makeHandle({ rows: [lateMidnightRow], offset: 0, hasPrev: false, hasNext: false }),
    )
    let tree = renderFn()

    assert.ok(
      treeContainsText(tree, '01.05.2026'),
      'the grid should show the UTC day used by the edit form',
    )
    assert.ok(
      !treeContainsText(tree, '02.05.2026'),
      'the grid must not shift the registration day in local time',
    )
  })

  it('renders a persistent kebab for each row action cluster', () => {
    let renderFn = ClientGridPage(
      makeHandle({ rows: sampleRows, offset: 0, hasPrev: false, hasNext: true }),
    )
    let tree = renderFn()

    let triggers = findElementsWithProp(tree, 'data-row-actions-trigger')
    let clusters = findElementsWithProp(tree, 'data-row-actions')
    assert.equal(triggers.length, sampleRows.length, 'one trigger per row')
    assert.equal(clusters.length, sampleRows.length, 'one action cluster per row')
    assert.equal(triggers[0]?.props['aria-expanded'], 'false', 'triggers start collapsed')
  })

  it('labels every cell for the mobile card layout', () => {
    let renderFn = ClientGridPage(
      makeHandle({ rows: sampleRows, offset: 0, hasPrev: false, hasNext: true }),
    )
    let tree = renderFn()

    let labels = findElementsWithProp(tree, 'data-label').map((el) =>
      String(el.props['data-label']),
    )
    assert.deepEqual(labels.slice(0, 7), [
      'ID',
      'Name',
      'E-Mail',
      'Rolle',
      'Status',
      'Registriert',
      'Aktionen',
    ])
  })

  it('drops repeated ID and registration columns while the edit/create panel is open', () => {
    for (let panelProps of [{ editingId: 1 }, { creating: true }]) {
      let renderFn = ClientGridPage(
        makeHandle({
          rows: sampleRows,
          offset: 0,
          hasPrev: false,
          hasNext: false,
          ...panelProps,
        }),
      )
      let tree = renderFn()

      let labels = findElementsWithProp(tree, 'data-label').map((el) =>
        String(el.props['data-label']),
      )
      assert.deepEqual(
        labels.slice(0, 5),
        ['Name', 'E-Mail', 'Rolle', 'Status', 'Aktionen'],
        'the focused grid keeps only the columns needed to choose a row',
      )
      assert.equal(
        labels.length,
        sampleRows.length * 5,
        'every row renders the same focused column set',
      )
      assert.equal(
        findElementsWithProp(tree, 'hasPanel', true).length,
        1,
        'GridTable must know the panel is open so it drops matching <col> entries',
      )
    }
  })

  it('renders sortable column headers', () => {
    let renderFn = ClientGridPage(
      makeHandle({ rows: sampleRows, offset: 0, hasPrev: false, hasNext: true }),
    )
    let tree = renderFn()

    assert.ok(tree, 'should produce a tree')
    assert.ok(treeContainsText(tree, 'Name'), 'should have Name column')
    assert.ok(treeContainsText(tree, 'E-Mail'), 'should have E-Mail column')
    assert.ok(treeContainsText(tree, 'Rolle'), 'should have Rolle column')
    assert.ok(treeContainsText(tree, 'Status'), 'should have Status column')
  })

  it('shows pagination info with correct range', () => {
    let renderFn = ClientGridPage(
      makeHandle({ rows: sampleRows, offset: 0, hasPrev: false, hasNext: true }),
    )
    let tree = renderFn()

    assert.ok(treeContainsText(tree, '1'), 'page start should be 1')
    assert.ok(treeContainsText(tree, '3'), 'page end should be 3')
  })

  it('shows the total count and total pages', () => {
    let renderFn = ClientGridPage(
      makeHandle({ rows: sampleRows, offset: 0, hasPrev: false, hasNext: true, total: 42 }),
    )
    let tree = renderFn()

    assert.ok(treeContainsText(tree, 'von 42'), 'pagination info should include the total')
    assert.equal(
      findElementsWithProp(tree, 'aria-label', 'Seite 1 von 3').length,
      1,
      'the page badge should include the total page count',
    )
  })

  it('renders accessible edit/toggle/delete actions for each row', () => {
    let renderFn = ClientGridPage(
      makeHandle({ rows: sampleRows, offset: 0, hasPrev: false, hasNext: true }),
    )
    let tree = renderFn()

    assert.ok(
      findElementsWithProp(tree, 'aria-label', 'Bearbeiten').length >= 1,
      'each row should expose an accessible Bearbeiten action',
    )
    assert.ok(
      findElementsWithProp(tree, 'aria-label', 'Löschen').length >= 1,
      'each row should expose an accessible Löschen action',
    )
  })

  it('marks row delete actions for server-confirmed inline undo', async () => {
    let tree = await renderInAdminFrame(() => {
      let renderFn = ClientGridPage(
        makeHandle({ rows: sampleRows, offset: 0, hasPrev: false, hasNext: true }),
      )
      return renderFn()
    })

    let deleteForms = findElementsWithProp(tree, 'data-undo-delete')
    assert.ok(
      deleteForms.length >= sampleRows.length,
      'each row delete form should opt into inline undo',
    )
    assert.equal(
      findElementsWithProp(tree, 'data-confirm').length,
      0,
      'undoable deletes must not open the confirmation dialog',
    )
  })

  it('renders the server-confirmed undo notice with its restore form', async () => {
    let tree = await renderInAdminFrame(() => {
      let renderFn = ClientGridPage(
        makeHandle({
          rows: sampleRows,
          offset: 0,
          hasPrev: false,
          hasNext: true,
          pendingUndo: { id: 1, name: 'User 1' },
        }),
      )
      return renderFn()
    })

    let notices = findElementsWithProp(tree, 'data-undo-notice')
    assert.equal(notices.length, 1, 'the deleted row should be replaced by one undo notice')
    assert.ok(treeContainsText(tree, 'Kunde „'), 'the notice starts with the deleted-row copy')
    assert.ok(treeContainsText(tree, 'User 1'), 'the notice names the deleted row')
    assert.ok(treeContainsText(tree, '“ entfernt.'), 'the notice completes the removed message')
    let forms = findElementsWithProp(tree, 'data-undo-restore')
    assert.equal(forms.length, 1, 'the notice owns a restore form')
    assert.ok(
      String(forms[0]!.props.action).startsWith('/admin/clients/1/restore'),
      'the restore form posts to the restore route',
    )
    assert.equal(findElementsWithProp(tree, 'data-undo-action').length, 1, 'Undo is a button')
  })

  it('shows empty state when no rows', () => {
    let renderFn = ClientGridPage(
      makeHandle({ rows: [], offset: 0, hasPrev: false, hasNext: false }),
    )
    let tree = renderFn()

    assert.ok(treeContainsText(tree, 'Keine Kunden'), 'should show empty state')
  })

  it('renders a search button for filtering', () => {
    let renderFn = ClientGridPage(
      makeHandle({ rows: sampleRows, offset: 0, hasPrev: false, hasNext: true }),
    )
    let tree = renderFn()

    assert.ok(treeContainsText(tree, 'Suchen'), 'should have Suchen button')
  })

  it('wires the filter field to visible component name, email and id suggestions', async () => {
    let html = await renderToString(
      createElement(ClientGridPage, {
        rows: sampleRows,
        offset: 0,
        hasPrev: false,
        hasNext: true,
      }),
    )
    let filterInput = html.match(/<input[^>]*name="filter"[^>]*>/)?.[0] ?? ''

    assert.ok(
      filterInput.includes('role="combobox"'),
      'the filter field must be the autocomplete combobox',
    )
    assert.ok(
      filterInput.includes('aria-autocomplete="list"'),
      'the filter field must announce list-style autocomplete',
    )
    assert.ok(
      html.includes('filter-autocomplete.browser'),
      'the page must hydrate the shared filter autocomplete entry',
    )
    assert.ok(
      /"suggestions":\[[^\]]*"User 1"/.test(html),
      'a visible client name must reach the serialized suggestions',
    )
    assert.ok(
      /"suggestions":\[[^\]]*"user1@example\.com"/.test(html),
      'a visible client email must reach the serialized suggestions',
    )
    assert.ok(
      /"suggestions":\[[^\]]*"1"/.test(html),
      'a visible client id must reach the serialized suggestions as a string',
    )
  })

  it('marks the GET filter form with data-rmx-history="replace"', async () => {
    let tree = await renderInAdminFrame(() => {
      let renderFn = ClientGridPage(
        makeHandle({ rows: sampleRows, offset: 0, hasPrev: false, hasNext: true }),
      )
      return renderFn()
    })

    let forms = findElementsWithProp(tree, 'method', 'GET')
    assert.equal(forms.length, 1, 'should render exactly one GET form')
    assert.equal(
      forms[0]?.props['data-rmx-history'],
      'replace',
      'filter form should carry data-rmx-history="replace"',
    )
    assert.equal(
      forms[0]?.props['data-rmx-target'],
      'admin-content',
      'filter form should target the admin content frame',
    )
  })

  it('opens the create panel inside the owning frame', async () => {
    let tree = await renderInAdminFrame(() => {
      let renderFn = ClientGridPage(
        makeHandle({ rows: sampleRows, offset: 0, hasPrev: false, hasNext: true }),
      )
      return renderFn()
    })

    // The create link must stay in the hosting frame (admin-content or an agent
    // panel) instead of forcing a full-document navigation that would tear down
    // an enclosing agent page.
    let frameLinks = findElementsWithProp(tree, 'data-rmx-target', 'admin-content')
    assert.ok(frameLinks.length >= 2, 'grid links should target the content frame')
    assert.ok(treeContainsText(tree, 'Neu anlegen'), 'should render the German create label')
    assert.equal(
      findElementsWithProp(tree, 'data-rmx-document').length,
      0,
      'the create link must not escape frame interception',
    )
  })

  it('resets the page offset on status filter tabs and keeps the active sort in search', () => {
    let renderFn = ClientGridPage(
      makeHandle({
        rows: sampleRows,
        offset: 15,
        hasPrev: true,
        hasNext: false,
        sortField: 'name',
        sortOrder: 'desc',
      }),
    )
    let tree = renderFn()

    let hrefs = findElementsWithProp(tree, 'href').map((el) => String(el.props.href))
    assert.ok(
      hrefs.some((href) => href.includes('status=active') && !href.includes('offset=15')),
      'Aktiv tab should reset the offset',
    )
    assert.ok(
      findElementsWithProp(tree, 'name', 'sort').some((el) => el.props.value === 'name'),
      'search form should carry the active sort column',
    )
    assert.ok(
      findElementsWithProp(tree, 'name', 'order').some((el) => el.props.value === 'desc'),
      'search form should carry the active sort direction',
    )
  })

  it('carries the status tab through search, sort, pagination, and row links', () => {
    let renderFn = ClientGridPage(
      makeHandle({
        rows: sampleRows,
        offset: 15,
        hasPrev: true,
        hasNext: true,
        sortField: 'name',
        sortOrder: 'desc',
        filter: 'user',
        status: 'active',
      }),
    )
    let tree = renderFn()
    let hrefs = findElementsWithProp(tree, 'href').map((el) => String(el.props.href))

    assert.ok(
      hrefs.some(
        (href) =>
          href.includes('filter=user') &&
          href.includes('sort=name') &&
          href.includes('status=active'),
      ),
      'status tab links should preserve the search and sort',
    )
    assert.ok(
      hrefs.some((href) => href.includes('offset=30') && href.includes('status=active')),
      'pagination should preserve the status tab',
    )
    assert.ok(
      hrefs.some((href) => href.includes('editing=1') && href.includes('status=active')),
      'edit links should preserve the status tab',
    )
    assert.ok(
      hrefs.some((href) => href.includes('creating=true') && href.includes('status=active')),
      'the create link should preserve the status tab',
    )
    assert.ok(
      hrefs.some(
        (href) =>
          href.includes('filter=user') &&
          !href.includes('status=active') &&
          !href.includes('status=inactive'),
      ),
      'the Alle tab should clear the status but keep the search',
    )
    assert.equal(
      findElementsWithProp(tree, 'suggestions')[0]?.props.defaultValue,
      'user',
      'the autocomplete-backed search field should keep the search text',
    )
    assert.ok(
      findElementsWithProp(tree, 'name', 'status').some((el) => el.props.value === 'active'),
      'the search form should carry the status tab',
    )
  })

  it('keeps an open edit panel through grid navigation', () => {
    let renderFn = ClientGridPage(
      makeHandle({
        rows: sampleRows,
        offset: 15,
        hasPrev: true,
        hasNext: true,
        sortField: 'name',
        sortOrder: 'desc',
        filter: 'user',
        status: 'active',
        editingId: 3,
      }),
    )
    let tree = renderFn()
    let hrefs = findElementsWithProp(tree, 'href').map((el) => String(el.props.href))

    assert.ok(
      hrefs.some((href) => href.includes('status=active') && href.includes('editing=3')),
      'status tabs should keep the open edit panel',
    )
    assert.ok(
      hrefs.some((href) => href.includes('sort=email') && href.includes('editing=3')),
      'sort links should keep the open edit panel',
    )
    assert.ok(
      hrefs.some((href) => href.includes('offset=30') && href.includes('editing=3')),
      'pagination should keep the open edit panel',
    )
    assert.ok(
      hrefs.some(
        (href) =>
          href.includes('status=active') && !href.includes('filter=') && href.includes('editing=3'),
      ),
      'the clear-search link should keep the open edit panel',
    )
    assert.equal(
      findElementsWithProp(tree, 'name', 'editing')[0]?.props.value,
      3,
      'the search form should keep the editing id',
    )
  })

  it('keeps an open create panel through grid navigation', () => {
    let renderFn = ClientGridPage(
      makeHandle({
        rows: sampleRows,
        offset: 15,
        hasPrev: true,
        hasNext: true,
        sortField: 'name',
        sortOrder: 'desc',
        creating: true,
      }),
    )
    let tree = renderFn()
    let hrefs = findElementsWithProp(tree, 'href').map((el) => String(el.props.href))

    assert.ok(
      hrefs.some((href) => href.includes('status=active') && href.includes('creating=true')),
      'status tabs should keep the open create panel',
    )
    assert.ok(
      hrefs.some((href) => href.includes('sort=email') && href.includes('creating=true')),
      'sort links should keep the open create panel',
    )
    assert.ok(
      hrefs.some((href) => href.includes('offset=30') && href.includes('creating=true')),
      'pagination should keep the open create panel',
    )
    assert.equal(
      findElementsWithProp(tree, 'name', 'creating')[0]?.props.value,
      'true',
      'the search form should keep the creating flag',
    )
  })

  it('does not nest a button inside a link (invalid HTML)', () => {
    let renderFn = ClientGridPage(
      makeHandle({ rows: sampleRows, offset: 0, hasPrev: false, hasNext: true }),
    )
    let tree = renderFn()

    assert.equal(
      hasButtonInsideAnchor(tree),
      false,
      'links must not wrap buttons; style the anchor itself',
    )
  })
})
