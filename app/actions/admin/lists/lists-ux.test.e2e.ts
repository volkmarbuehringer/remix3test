import { describe, it, before, afterEach, type TestContext } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../../test-router.ts'
import { routes } from '../../../routes.ts'
import { createAuthCookieWithCsrfForUser } from '../../../../test/utils.ts'
import { MOBILE_VIEWPORT } from '../../../../test/responsive.ts'
import { initializeAppDatabase } from '../../../db.ts'
import { pool } from '../../../../test/pool.ts'

// ---------------------------------------------------------------------------
// /admin/lists UX contracts that need a real browser:
//
// - live search: typing in the filter runs the GET form after a pause, narrows
//   the grid, and keeps focus in the field so typing can continue;
// - phone layout: rows become labelled cards, row actions stay on screen, and
//   the page scrolls instead of a short nested row region;
// - desktop row actions: no visible action column; the cluster is revealed by
//   hovering the row kebab or tabbing to one of its buttons;
// - editor: opening a row focuses its title field, and the header close action
//   returns to the grid.
//
// Requires a running PostgreSQL database (global test setup) and a Playwright
// browser. Runs as CI-only (gated on `type: ["e2e"]`).
// ---------------------------------------------------------------------------

describe('admin lists: UX', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  afterEach(async () => {
    await pool.query("DELETE FROM lists WHERE description LIKE 'test-ux-list-%'")
  })

  async function seed(
    descriptions: string[],
    items: Array<{ id: string; label: string }> = [],
  ): Promise<number[]> {
    let now = Date.now()
    let ids: number[] = []
    for (let [index, description] of descriptions.entries()) {
      let inserted = await pool.query(
        `INSERT INTO lists (title, description, list, created_at, updated_at)
         VALUES ($1, $2, $3::jsonb, $4, $4)
         RETURNING id`,
        ['UX ' + description, description, JSON.stringify(items), now + index],
      )
      ids.push(inserted.rows[0].id as number)
    }
    return ids
  }

  async function openListsPage(t: TestContext) {
    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

    await page.goto(routes.admin.lists.index.href())
    await page.locator('[data-lists-table]').waitFor({ timeout: 15_000 })
    // The table is server-rendered; wait for the live-search entry to hydrate
    // before typing so keystrokes cannot land in a dead field.
    await page
      .locator('form[data-lists-filter][data-filter-autosubmit-ready="true"]')
      .waitFor({ timeout: 15_000 })
    return page
  }

  it('filters as you type and keeps focus in the search field', async (t) => {
    await seed(['test-ux-list-alpha', 'test-ux-list-beta'])
    let page = await openListsPage(t)

    let input = page.locator('form[data-lists-filter] input[name="filter"]')
    await input.click()
    await input.pressSequentially('test-ux-list-alpha', { delay: 40 })

    await page.waitForFunction(
      () => new URL(location.href).searchParams.get('filter') === 'test-ux-list-alpha',
      undefined,
      { timeout: 15_000 },
    )
    await page.waitForFunction(
      () => {
        let rows = [...document.querySelectorAll('[data-lists-table] tbody tr')].map(
          (row) => row.textContent ?? '',
        )
        return (
          rows.some((text) => text.includes('test-ux-list-alpha')) &&
          !rows.some((text) => text.includes('test-ux-list-beta'))
        )
      },
      undefined,
      { timeout: 15_000 },
    )

    assert.ok(
      await page.evaluate(() =>
        document.activeElement?.matches('form[data-lists-filter] input[name="filter"]'),
      ),
      'focus must stay in the search field so typing can continue after the reload',
    )

    // The frame swaps its whole content, so a live region inside it would not
    // announce. The document shell mirrors the footer into a persistent status.
    await page.waitForFunction(
      () => {
        let info = document.querySelector('[data-pagination-info]')?.textContent?.trim()
        let status = document.querySelector('[data-grid-status]')?.textContent?.trim()
        return Boolean(info) && status === info
      },
      undefined,
      { timeout: 15_000 },
    )

    // Clearing the field runs the live search too, so the previously hidden row
    // comes back without another click.
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.press('Backspace')
    await page.waitForFunction(
      () => !new URL(location.href).searchParams.get('filter'),
      undefined,
      { timeout: 15_000 },
    )
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('[data-lists-table] tbody tr')].some((row) =>
          (row.textContent ?? '').includes('test-ux-list-beta'),
        ),
      undefined,
      { timeout: 15_000 },
    )
  })

  it('selects a filter suggestion with one frame GET and keeps popup Escape local', async (t) => {
    let token = 'test-ux-list-suggest-' + Date.now()
    let chosen = 'UX ' + token
    await seed([token])
    let page = await openListsPage(t)

    let filteredFrameRequests: string[] = []
    page.on('request', (request) => {
      if (request.headers()['x-remix-frame'] !== 'true') return
      let url = new URL(request.url())
      if (url.pathname !== routes.admin.lists.index.href()) return
      let filter = url.searchParams.get('filter')
      if (filter !== null) filteredFrameRequests.push(filter)
    })

    let input = page.locator('form[data-lists-filter] input[name="filter"]')
    await input.click()
    await input.pressSequentially(token, { delay: 0 })
    let option = page.getByRole('option', { name: chosen, exact: true })
    await option.waitFor({ timeout: 15_000 })
    await page.waitForFunction(
      () =>
        document
          .querySelector('form[data-lists-filter] input[name="filter"]')
          ?.getAttribute('aria-expanded') === 'true',
      undefined,
      { timeout: 15_000 },
    )

    await page.keyboard.press('Escape')
    assert.equal(
      await input.inputValue(),
      token,
      'Escape with the popup open must preserve the typed text',
    )
    await page.waitForFunction(
      () =>
        document
          .querySelector('form[data-lists-filter] input[name="filter"]')
          ?.getAttribute('aria-expanded') === 'false',
      undefined,
      { timeout: 15_000 },
    )
    await page.waitForTimeout(500)
    assert.deepEqual(
      filteredFrameRequests,
      [],
      'Escape with the popup open must not clear the field or submit the search',
    )

    await input.click()
    await option.waitFor({ timeout: 15_000 })
    let frameGet = page.waitForResponse(
      (response) => {
        let url = new URL(response.url())
        return (
          response.request().headers()['x-remix-frame'] === 'true' &&
          url.pathname === routes.admin.lists.index.href() &&
          url.searchParams.get('filter') === chosen
        )
      },
      { timeout: 15_000 },
    )
    await option.click()
    let response = await frameGet
    assert.equal(response.status(), 200, 'the selected filter should answer with frame HTML')

    await page.waitForURL((url) => url.searchParams.get('filter') === chosen, {
      timeout: 15_000,
    })
    await page
      .locator('form[data-lists-filter][data-filter-autosubmit-ready="true"]')
      .waitFor({ timeout: 15_000 })
    await page.waitForFunction(
      () =>
        document.activeElement?.matches('form[data-lists-filter] input[name="filter"]') === true,
      undefined,
      { timeout: 15_000 },
    )
    // Give a pending debounce or a duplicate submit path time to fire.
    await page.waitForTimeout(500)

    assert.deepEqual(
      filteredFrameRequests,
      [chosen],
      'selecting a suggestion must trigger exactly one frame GET for the chosen filter',
    )
    assert.equal(
      await page.locator('form[data-lists-filter] input[name="filter"]').inputValue(),
      chosen,
      'the reloaded filter field must keep the chosen suggestion',
    )
  })

  it('renders labelled cards and keeps row actions visible on a phone', async (t) => {
    let token = 'test-ux-list-mobile-' + Date.now()
    await seed(
      Array.from({ length: 12 }, (_, index) => `${token}-${index}`),
      [{ id: 'a', label: 'Widget' }],
    )
    let page = await openListsPage(t)

    await page.goto(routes.admin.lists.index.href() + '?filter=' + token)
    await page.locator('[data-lists-table]').waitFor({ timeout: 15_000 })
    await page.setViewportSize(MOBILE_VIEWPORT)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('[data-lists-table]').waitFor({ timeout: 15_000 })
    // Visual settling: two animation frames let the resized layout commit.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    )

    let layout = await page.evaluate(() => {
      let scroller = document.querySelector('[data-page-scroller]') as HTMLElement
      let wrap = document.querySelector('[data-lists-table]') as HTMLElement
      let cells = [...document.querySelectorAll('[data-lists-table] tbody td')]
      let firstEdit = document.querySelector(
        '[data-lists-table] tbody [aria-label*="bearbeiten"]',
      ) as HTMLElement | null
      let firstActions = document.querySelector(
        '[data-lists-table] tbody [data-row-actions]',
      ) as HTMLElement | null
      let firstCellStyle = getComputedStyle(cells[0] as HTMLElement)
      let expectedCellPadding = `${getComputedStyle(document.documentElement)
        .getPropertyValue('--rmx-space-xs')
        .trim()} 0px`
      let rowBackgrounds = [...document.querySelectorAll('[data-lists-table] tbody tr')]
        .slice(0, 2)
        .map((row) => getComputedStyle(row as HTMLElement).backgroundColor)
      return {
        headerDisplay: getComputedStyle(
          document.querySelector('[data-lists-table] thead') as HTMLElement,
        ).display,
        unlabelledCells: cells.filter((cell) => !cell.getAttribute('data-label')).length,
        firstCell: {
          display: firstCellStyle.display,
          justifyContent: firstCellStyle.justifyContent,
          padding: firstCellStyle.padding,
          borderBottomWidth: firstCellStyle.borderBottomWidth,
          overflowX: firstCellStyle.overflowX,
          textOverflow: firstCellStyle.textOverflow,
          whiteSpace: firstCellStyle.whiteSpace,
        },
        expectedCellPadding,
        rowBackgrounds,
        horizontalOverflow: wrap.scrollWidth - wrap.clientWidth,
        wrapOverflowY: wrap.scrollHeight - wrap.clientHeight,
        pageOverflow: scroller.scrollHeight - scroller.clientHeight,
        editVisible: !!firstEdit && firstEdit.getBoundingClientRect().width > 0,
        actionsOpacity: firstActions ? getComputedStyle(firstActions).opacity : 'missing',
        sortVisible:
          getComputedStyle(document.querySelector('[data-mobile-sort]') as HTMLElement).display !==
          'none',
      }
    })

    assert.equal(layout.headerDisplay, 'none', 'phones should hide the table header')
    assert.equal(layout.unlabelledCells, 0, 'every card cell needs a data-label')
    // Card-cell cascade guard: the wrapper's nested `@layer rmx` rules must
    // out-specify the cells' own `table.td` rule on their own (cell boosts
    // were retired after #12522).
    assert.equal(layout.firstCell.display, 'flex', 'card cells must become label/value rows')
    assert.equal(
      layout.firstCell.justifyContent,
      'space-between',
      'card cells must separate label and value',
    )
    assert.equal(
      layout.firstCell.padding,
      layout.expectedCellPadding,
      'card cells must use the compact padding',
    )
    assert.equal(layout.firstCell.borderBottomWidth, '0px', 'card cells must not draw a divider')
    assert.equal(layout.firstCell.overflowX, 'visible', 'card cells must not clip their text')
    assert.equal(layout.firstCell.textOverflow, 'clip', 'card cells must not ellipsize their text')
    assert.equal(layout.firstCell.whiteSpace, 'normal', 'card cell text must wrap')
    assert.equal(
      layout.rowBackgrounds[0],
      layout.rowBackgrounds[1],
      'cards must not keep the table zebra background',
    )
    assert.ok(
      layout.horizontalOverflow <= 1,
      `cards must not overflow, got ${layout.horizontalOverflow}`,
    )
    assert.ok(
      layout.wrapOverflowY <= 1,
      `the row region must not clip its rows, got ${layout.wrapOverflowY}`,
    )
    assert.ok(layout.pageOverflow > 0, 'the page itself should scroll')
    assert.ok(layout.editVisible, 'the row edit action must stay on screen')
    assert.equal(layout.actionsOpacity, '1', 'cards must not hide the action cluster')
    assert.ok(layout.sortVisible, 'phones need their own sort controls')
  })

  it('caps the expanded element list and truncates labels with tooltips', async (t) => {
    let token = 'test-ux-list-expand-' + Date.now()
    let longLabel = 'Test-Element-' + 'x'.repeat(120)
    let items = Array.from({ length: 30 }, (_, index) => ({
      id: String(index),
      label: index === 0 ? longLabel : 'Element ' + index,
    }))
    await seed([token], items)
    let page = await openListsPage(t)

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(routes.admin.lists.index.href() + '?filter=' + token)
    await page.locator('[data-lists-table]').waitFor({ timeout: 15_000 })
    await page.locator('[data-lists-table] summary').first().click()

    let layout = await page.evaluate(() => {
      let panel = document.querySelector('[data-lists-items-panel]') as HTMLElement
      let label = panel.querySelector('[data-list-item-label]') as HTMLElement
      let row = panel.closest('tr') as HTMLElement
      return {
        panelHeight: panel.getBoundingClientRect().height,
        panelClient: panel.clientHeight,
        panelScroll: panel.scrollHeight,
        overflowY: getComputedStyle(panel).overflowY,
        rowHeight: row.getBoundingClientRect().height,
        title: label.getAttribute('title'),
        labelClient: label.clientWidth,
        labelScroll: label.scrollWidth,
        textOverflow: getComputedStyle(label).textOverflow,
        whiteSpace: getComputedStyle(label).whiteSpace,
      }
    })

    assert.ok(
      layout.panelHeight <= 200,
      `the expanded panel should be capped, got ${layout.panelHeight}`,
    )
    assert.ok(
      layout.panelScroll > layout.panelClient,
      'the capped panel should scroll its remaining items',
    )
    assert.equal(layout.overflowY, 'auto', 'the capped panel should own the scroll')
    assert.ok(
      layout.rowHeight < 500,
      `the row must stay bounded instead of growing to every element, got ${layout.rowHeight}`,
    )
    assert.equal(
      layout.title,
      longLabel,
      'a truncated label should expose its full text through a tooltip',
    )
    assert.ok(
      layout.labelScroll > layout.labelClient,
      'the long label should be visually truncated',
    )
    assert.equal(layout.textOverflow, 'ellipsis')
    assert.equal(layout.whiteSpace, 'nowrap')
  })

  it('reveals row actions on hover and keyboard focus without a visible action column', async (t) => {
    let token = 'test-ux-list-hover-' + Date.now()
    let [id] = await seed([token])
    assert.ok(id, 'seed row must be created')
    let page = await openListsPage(t)

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(routes.admin.lists.index.href() + '?filter=' + token)
    await page.locator('[data-lists-table]').waitFor({ timeout: 15_000 })

    let headerText = await page.locator('[data-lists-table] thead').innerText()
    assert.ok(
      !headerText.includes('Aktionen'),
      'the actions gutter must not paint a visible column header',
    )

    let layout = await page.evaluate(() => {
      let wrap = document.querySelector('[data-lists-table]') as HTMLElement
      let headers = [...wrap.querySelectorAll('thead th')]
      let group = wrap.querySelector('tbody [data-row-actions]') as HTMLElement
      let trigger = wrap.querySelector('tbody [data-row-actions-trigger]') as HTMLElement
      let row = group.closest('tr') as HTMLElement
      let triggerRect = trigger.getBoundingClientRect()
      return {
        titleWidth: headers[1]?.getBoundingClientRect().width ?? 0,
        previewWidth: headers[4]?.getBoundingClientRect().width ?? 0,
        actionWidth: headers[6]?.getBoundingClientRect().width ?? 0,
        scroll: wrap.scrollWidth - wrap.clientWidth,
        overlayGap: row.getBoundingClientRect().right - group.getBoundingClientRect().right,
        triggerDisplay: getComputedStyle(trigger).display,
        triggerWidth: triggerRect.width,
        triggerHeight: triggerRect.height,
        triggerExpanded: trigger.getAttribute('aria-expanded'),
      }
    })
    assert.ok(
      layout.titleWidth > layout.previewWidth,
      `the title column should absorb the reclaimed action space, got ${layout.titleWidth}px vs ${layout.previewWidth}px preview`,
    )
    assert.ok(
      layout.actionWidth >= 42 && layout.actionWidth <= 46,
      `the action column must reserve a 44px kebab gutter, got ${layout.actionWidth}px`,
    )
    assert.ok(
      layout.scroll <= 1,
      `reclaiming the width must not cause horizontal scrolling, got ${layout.scroll}px`,
    )
    assert.ok(
      layout.overlayGap >= 37 && layout.overlayGap <= 39,
      `the actions should touch the 30px kebab trigger, got ${layout.overlayGap}px gap`,
    )
    assert.notEqual(layout.triggerDisplay, 'none', 'the kebab trigger must stay visible')
    assert.ok(
      layout.triggerWidth > 0 && layout.triggerHeight > 0,
      'the kebab trigger needs a clickable box',
    )
    assert.equal(layout.triggerExpanded, 'false', 'the kebab trigger must start collapsed')

    let row = page.locator('[data-row-id="' + id + '"]')
    let actions = row.locator('[data-row-actions]')
    let trigger = row.locator('[data-row-actions-trigger]')
    let opacity = () => actions.evaluate((el) => getComputedStyle(el).opacity)
    assert.equal(await opacity(), '0', 'desktop rows start without visible actions')

    await row.hover()
    assert.equal(await opacity(), '0', 'hovering the row must not reveal its actions')

    await trigger.hover()
    await page.waitForFunction(
      () => {
        let group = document.querySelector('[data-lists-table] tbody [data-row-actions]')
        return group ? getComputedStyle(group).opacity === '1' : false
      },
      undefined,
      { timeout: 15_000 },
    )
    assert.equal(await opacity(), '1', 'hovering the kebab should reveal its actions')

    await actions.locator('a').first().hover()
    assert.equal(await opacity(), '1', 'the overlay must stay visible after entering it')

    await page.mouse.move(1, 1)
    await page.waitForFunction(
      () => {
        let group = document.querySelector('[data-lists-table] tbody [data-row-actions]')
        return group ? getComputedStyle(group).opacity === '0' : true
      },
      undefined,
      { timeout: 15_000 },
    )
    assert.equal(await opacity(), '0', 'leaving the row should hide its actions again')

    // The persistent kebab pins the overlay open and moves focus into it.
    await page
      .locator('[data-admin-row-actions-ready="true"]')
      .waitFor({ state: 'attached', timeout: 15_000 })
    await trigger.click()
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true')
    assert.ok(
      await page.evaluate(() => document.activeElement?.closest('[data-row-actions]') !== null),
      'opening the kebab must focus the first row action',
    )
    await page.keyboard.press('Escape')
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false')
    assert.ok(
      await trigger.evaluate((el) => document.activeElement === el),
      'Escape must return focus to the kebab trigger',
    )

    // Keyboard focus must reveal the cluster too. Start from the search field
    // and tab into the single filtered row's action links.
    let input = page.locator('form[data-lists-filter] input[name="filter"]')
    await input.focus()
    let focused = false
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab')
      let label = await page.evaluate(
        () => document.activeElement?.getAttribute('aria-label') ?? '',
      )
      if (label.includes('bearbeiten')) {
        focused = true
        break
      }
    }
    assert.ok(focused, 'the row edit action should be reachable by keyboard')
    await page.waitForFunction(
      () => {
        let group = document.querySelector('[data-lists-table] tbody [data-row-actions]')
        return group ? getComputedStyle(group).opacity === '1' : false
      },
      undefined,
      { timeout: 15_000 },
    )
    assert.equal(await opacity(), '1', 'keyboard focus should reveal the action cluster')
  })

  it('focuses the editor title and returns to the grid from the header close action', async (t) => {
    let token = 'test-ux-list-editor-' + Date.now()
    let [id] = await seed([token])
    assert.ok(id, 'seed row must be created')
    let page = await openListsPage(t)

    await page.goto(routes.admin.lists.index.href() + '?filter=' + token)
    await page.locator('[data-lists-table]').waitFor({ timeout: 15_000 })

    // Desktop hides the cluster until the row kebab is hovered.
    let row = page.locator(`[data-row-id="${id}"]`)
    await row.locator('[data-row-actions-trigger]').hover()
    await row.locator('[aria-label*="bearbeiten"]').click()
    await page.waitForURL((url) => url.searchParams.get('editing') === String(id), {
      timeout: 15_000,
    })
    await page.waitForFunction(() => document.activeElement?.matches('#al-title'), undefined, {
      timeout: 15_000,
    })

    // The focused grid drops Aktualisiert, so Elemente becomes the cell under
    // the floating cluster and must carry the fade hook.
    let focusedGrid = await page.evaluate(() => {
      let wrap = document.querySelector('[data-lists-table]') as HTMLElement
      let elemente = wrap.querySelector('tbody td[data-label="Elemente"]') as HTMLElement | null
      return {
        elementeTrailing: elemente?.hasAttribute('data-floating-trailing') ?? false,
        hasUpdatedColumn: !!wrap.querySelector('tbody td[data-label="Aktualisiert"]'),
      }
    })
    assert.equal(
      focusedGrid.hasUpdatedColumn,
      false,
      'the focused grid drops the Aktualisiert column',
    )
    assert.equal(
      focusedGrid.elementeTrailing,
      true,
      'the Elemente cell must carry the trailing fade hook while editing',
    )

    await page.getByRole('link', { name: 'Editor schließen' }).click()
    await page.waitForFunction(
      () => !new URL(location.href).searchParams.get('editing'),
      undefined,
      { timeout: 15_000 },
    )
  })

  it('confirms discarding editor edits through the shared dialog and replays the frame navigation', async (t) => {
    let token = 'test-ux-list-dirty-' + Date.now()
    let rows = await seed([token + '-a', token + '-b'])
    let [first, second] = rows
    assert.ok(first && second, 'both rows must be seeded')
    let page = await openListsPage(t)

    await page.goto(routes.admin.lists.index.href() + '?filter=' + token)
    await page.locator('[data-lists-table]').waitFor({ timeout: 15_000 })
    await page.locator('[data-confirm-ready]').waitFor({ state: 'attached', timeout: 15_000 })

    let openEditor = async (id: number) => {
      let row = page.locator(`[data-row-id="${id}"]`)
      await row.locator('[data-row-actions-trigger]').hover()
      await row.locator('[aria-label*="bearbeiten"]').click()
      await page.waitForURL((url) => url.searchParams.get('editing') === String(id), {
        timeout: 15_000,
      })
      await page.waitForFunction(() => document.activeElement?.matches('#al-title'), undefined, {
        timeout: 15_000,
      })
    }

    await openEditor(first!)
    await page.fill('#al-title', 'Geändert, aber nicht gespeichert')

    // Opening another row is a frame navigation away from the dirty panel.
    let secondRow = page.locator(`[data-row-id="${second}"]`)
    await secondRow.locator('[data-row-actions-trigger]').hover()
    await secondRow.locator('[aria-label*="bearbeiten"]').click()

    let dialog = page.locator('[data-confirm-dialog]')
    await dialog.waitFor({ state: 'visible', timeout: 5_000 })
    assert.ok(
      (await dialog.innerText()).includes('Nicht gespeicherte Änderungen verwerfen?'),
      'the shared dialog names the discarded edits',
    )

    await page.locator('[data-confirm-accept]').click()
    await page.waitForURL((url) => url.searchParams.get('editing') === String(second), {
      timeout: 15_000,
    })
    // The URL commits before the frame DOM swaps: wait for the second editor's
    // form action before typing, or the fill races the outgoing panel.
    await page.waitForFunction(
      (id) => {
        let form = document.querySelector('#al-title')?.closest('form')
        return form?.getAttribute('action')?.endsWith('/admin/lists/' + id) ?? false
      },
      second,
      { timeout: 15_000 },
    )
    await page
      .locator(`form[action$="/admin/lists/${second}"] [data-dirty-form-guard-ready]`)
      .waitFor({ state: 'attached', timeout: 15_000 })
    assert.equal(
      await page.inputValue('#al-title'),
      'UX ' + token + '-b',
      'the second record must not inherit the first record draft',
    )

    // Cancel must hold the editor put. Dirty it again, attempt the first row,
    // and dismiss the shared dialog.
    await page.fill('#al-title', 'Noch ein Entwurf')
    let firstRow = page.locator(`[data-row-id="${first}"]`)
    await firstRow.locator('[data-row-actions-trigger]').hover()
    await firstRow.locator('[aria-label*="bearbeiten"]').click()
    let cancel = page.locator('[data-confirm-cancel]')
    await cancel.waitFor({ state: 'visible', timeout: 5_000 })
    await cancel.click()
    await page.waitForTimeout(200)
    assert.equal(
      new URL(page.url()).searchParams.get('editing'),
      String(second),
      'cancel keeps the current editor open',
    )
  })
})
