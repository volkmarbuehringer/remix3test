import { describe, it, before, afterEach, type TestContext } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'
import { routes } from '../../routes.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'
import { initializeAppDatabase } from '../../db.ts'
import { __setTestChatlogFixtures } from './chatlog/controller.tsx'

// ---------------------------------------------------------------------------
// Persistent kebab + hover/focus row actions on the grids migrated to
// `table.floatingActions*` (users, chatlog, clients). The shared mixin zeroes
// the action column on `(min-width: 1200px) and (hover: hover)`, keeps the
// kebab visible, and reveals the cluster only once the kebab is hovered. Below that breakpoint the
// same markup must keep the action column and its visible header. The /lists
// grid has its own coverage in lists-ux.test.e2e.ts.
//
// Requires a running PostgreSQL database (global test setup) and a Playwright
// browser. Runs as CI-only (gated on `type: ["e2e"]`).
// ---------------------------------------------------------------------------

interface GridCase {
  label: string
  path: string
  tableAttr: string
  rowAttr: string
}

/**
 * Escape a value for a quoted CSS attribute selector. `CSS.escape` is a
 * browser global, so the Node-side selector builder cannot rely on it.
 */
function cssAttributeValue(value: string): string {
  return value.replace(/["\\]/g, '\\$&')
}

const CASES: GridCase[] = [
  {
    label: 'users',
    path: routes.admin.users.index.href(),
    tableAttr: 'data-users-table',
    rowAttr: 'data-row-id',
  },
  {
    label: 'chatlog',
    path: routes.admin.chatlog.index.href(),
    tableAttr: 'data-chatlog-table',
    rowAttr: 'data-chatlog-row',
  },
  {
    label: 'clients',
    path: routes.admin.clients.index.href(),
    tableAttr: 'data-clients-table',
    rowAttr: 'data-row-id',
  },
]

describe('admin grids: floating row actions', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  afterEach(() => {
    __setTestChatlogFixtures(undefined)
  })

  function seedChatlog() {
    __setTestChatlogFixtures({
      threads: [{ id: 'e2e-floating-thread', resourceId: '1', createdAt: 3000, updatedAt: 4000 }],
      previews: new Map([
        [
          'e2e-floating-thread',
          { preview: 'E2E Floating', previewFull: 'User: E2E Floating', messageCount: 2 },
        ],
      ]),
    })
  }

  async function openGrid(t: TestContext, path: string) {
    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')
    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(path)
    return page
  }

  function readGrid(page: Awaited<ReturnType<typeof openGrid>>, tableAttr: string) {
    return page.evaluate((attr: string) => {
      let wrap = document.querySelector('[' + attr + ']') as HTMLElement
      let header = wrap.querySelector('thead') as HTMLElement
      let headers = [...wrap.querySelectorAll('thead th')] as HTMLElement[]
      let group = wrap.querySelector('tbody [data-row-actions]') as HTMLElement
      let trigger = wrap.querySelector('tbody [data-row-actions-trigger]') as HTMLElement
      let trailing = wrap.querySelector('tbody [data-floating-trailing]') as HTMLElement | null
      let row = group.closest('tr') as HTMLElement
      let groupRect = group.getBoundingClientRect()
      let triggerRect = trigger.getBoundingClientRect()
      return {
        actionWidth: headers[headers.length - 1]?.getBoundingClientRect().width ?? -1,
        visibleHeader: header.innerText,
        opacity: getComputedStyle(group).opacity,
        pointerEvents: getComputedStyle(group).pointerEvents,
        trailingOpacity: trailing ? getComputedStyle(trailing).opacity : 'missing',
        scroll: wrap.scrollWidth - wrap.clientWidth,
        rowKey: row.getAttribute('data-row-id') ?? row.getAttribute('data-chatlog-row') ?? '',
        triggerDisplay: getComputedStyle(trigger).display,
        triggerExpanded: trigger.getAttribute('aria-expanded'),
        triggerWidth: triggerRect.width,
        triggerHeight: triggerRect.height,
        gapToTrigger: triggerRect.left - groupRect.right,
      }
    }, tableAttr)
  }

  for (let grid of CASES) {
    it(`${grid.label}: hides the cluster above the breakpoint and reveals it on hover`, async (t) => {
      if (grid.label === 'chatlog') seedChatlog()
      let page = await openGrid(t, grid.path)
      await page.locator('[' + grid.tableAttr + ']').waitFor({ timeout: 15_000 })
      await page
        .locator('[' + grid.tableAttr + '] tbody [' + grid.rowAttr + ']')
        .first()
        .waitFor()

      let resting = await readGrid(page, grid.tableAttr)
      assert.equal(
        resting.opacity,
        '0',
        `${grid.label}: desktop rows start without visible actions`,
      )
      assert.ok(
        resting.actionWidth >= 42 && resting.actionWidth <= 46,
        `${grid.label}: action column must reserve a 44px kebab gutter, got ${resting.actionWidth}px`,
      )
      assert.ok(
        !resting.visibleHeader.toLowerCase().includes('aktionen'),
        `${grid.label}: the header label must not paint above the overlay`,
      )
      assert.ok(
        resting.scroll <= 1,
        `${grid.label}: the kebab gutter must not cause overflow, got ${resting.scroll}px`,
      )
      assert.notEqual(
        resting.triggerDisplay,
        'none',
        `${grid.label}: the kebab trigger must stay visible`,
      )
      assert.equal(
        resting.triggerExpanded,
        'false',
        `${grid.label}: the kebab trigger must start collapsed`,
      )
      assert.ok(
        resting.triggerWidth > 0 && resting.triggerHeight > 0,
        `${grid.label}: the kebab trigger needs a clickable box`,
      )
      assert.ok(
        resting.gapToTrigger >= 0 && resting.gapToTrigger <= 12,
        `${grid.label}: the action overlay must sit just left of the kebab, got ${resting.gapToTrigger}px gap`,
      )

      let row = page.locator(
        '[' +
          grid.tableAttr +
          '] tbody [' +
          grid.rowAttr +
          '="' +
          cssAttributeValue(resting.rowKey) +
          '"]',
      )
      let trigger = row.locator('[data-row-actions-trigger]')

      // Unlike the old row-wide reveal, moving across the row must not pop the
      // overlay under the cursor. Only reaching the kebab reveals it.
      await row.hover()
      let rowHover = await readGrid(page, grid.tableAttr)
      assert.equal(
        rowHover.opacity,
        '0',
        `${grid.label}: hovering the row must not reveal its actions`,
      )
      assert.equal(
        rowHover.pointerEvents,
        'none',
        `${grid.label}: row-hovered actions must stay click-through`,
      )
      assert.equal(
        rowHover.trailingOpacity,
        '1',
        `${grid.label}: the trailing cell must stay visible until the kebab is hovered`,
      )

      await trigger.hover()
      await page.waitForFunction(
        (attr: string) => {
          let group = document.querySelector('[' + attr + '] tbody [data-row-actions]')
          return group ? getComputedStyle(group).opacity === '1' : false
        },
        grid.tableAttr,
        { timeout: 15_000 },
      )
      let hovered = await readGrid(page, grid.tableAttr)
      assert.equal(
        hovered.opacity,
        '1',
        `${grid.label}: hovering the kebab should reveal its actions`,
      )
      assert.equal(
        hovered.pointerEvents,
        'auto',
        `${grid.label}: revealed actions must accept clicks`,
      )
      assert.equal(
        hovered.trailingOpacity,
        '0',
        `${grid.label}: the trailing cell should fade under the overlay`,
      )

      // Moving from the kebab into the adjacent overlay must keep it open.
      await row.locator('[data-row-actions] a').first().hover()
      let overOverlay = await readGrid(page, grid.tableAttr)
      assert.equal(
        overOverlay.opacity,
        '1',
        `${grid.label}: the overlay must stay visible after entering it from the kebab`,
      )

      await page.mouse.move(1, 1)
      await page.waitForFunction(
        (attr: string) => {
          let group = document.querySelector('[' + attr + '] tbody [data-row-actions]')
          return group ? getComputedStyle(group).opacity === '0' : true
        },
        grid.tableAttr,
        { timeout: 15_000 },
      )

      // The persistent kebab pins the same cluster open and moves focus into
      // it. Escape returns both the visual state and focus to the trigger.
      await page
        .locator('[data-admin-row-actions-ready="true"]')
        .waitFor({ state: 'attached', timeout: 15_000 })
      await trigger.click()
      assert.equal(await trigger.getAttribute('aria-expanded'), 'true')
      assert.ok(
        await page.evaluate(() => document.activeElement?.closest('[data-row-actions]') !== null),
        `${grid.label}: opening the kebab must focus the first row action`,
      )
      await page.keyboard.press('Escape')
      assert.equal(await trigger.getAttribute('aria-expanded'), 'false')
      assert.ok(
        await trigger.evaluate((el) => document.activeElement === el),
        `${grid.label}: Escape must return focus to the kebab trigger`,
      )
    })

    it(`${grid.label}: keeps the visible action column below the breakpoint`, async (t) => {
      if (grid.label === 'chatlog') seedChatlog()
      let page = await openGrid(t, grid.path)
      await page.locator('[' + grid.tableAttr + ']').waitFor({ timeout: 15_000 })
      await page.setViewportSize({ width: 1100, height: 900 })
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page
        .locator('[' + grid.tableAttr + '] tbody [' + grid.rowAttr + ']')
        .first()
        .waitFor()

      let state = await readGrid(page, grid.tableAttr)
      assert.equal(state.opacity, '1', `${grid.label}: the cluster must stay in flow below 1200px`)
      assert.ok(
        state.actionWidth > 1,
        `${grid.label}: the action column must keep its width below 1200px`,
      )
      assert.ok(
        state.visibleHeader.toLowerCase().includes('aktionen'),
        `${grid.label}: the visible header must return below 1200px`,
      )
    })
  }

  it('users: fades the status cell when the edit panel makes it the trailing cell', async (t) => {
    let page = await openGrid(t, routes.admin.users.index.href())
    await page.locator('[data-users-table]').waitFor({ timeout: 15_000 })
    let editHref = await page
      .locator('[data-users-table] tbody a[href*="editing="]')
      .first()
      .getAttribute('href')
    assert.ok(editHref, 'users: the first row must expose an edit link')
    await page.goto(editHref!)
    await page.locator('[data-users-table]').waitFor({ timeout: 15_000 })

    let focused = await page.evaluate(() => {
      let wrap = document.querySelector('[data-users-table]') as HTMLElement
      let status = wrap.querySelector('tbody td[data-label="Status"]') as HTMLElement | null
      let group = wrap.querySelector('tbody [data-row-actions]') as HTMLElement
      let headers = [...wrap.querySelectorAll('thead th')] as HTMLElement[]
      let row = group.closest('tr') as HTMLElement
      return {
        statusTrailing: status?.hasAttribute('data-floating-trailing') ?? false,
        statusOpacity: status ? getComputedStyle(status).opacity : 'missing',
        groupOpacity: getComputedStyle(group).opacity,
        actionWidth: headers[headers.length - 1]?.getBoundingClientRect().width ?? -1,
        hasCreatedColumn: !!wrap.querySelector('tbody td[data-label="Erstellt"]'),
        rowKey: row.getAttribute('data-row-id') ?? '',
      }
    })
    assert.equal(
      focused.hasCreatedColumn,
      false,
      'users: the focused grid drops the Erstellt column',
    )
    assert.equal(
      focused.statusTrailing,
      true,
      'users: the status cell becomes the faded trailing cell while editing',
    )
    assert.ok(
      focused.actionWidth >= 42 && focused.actionWidth <= 46,
      `users: the focused grid keeps the 44px kebab gutter, got ${focused.actionWidth}px`,
    )
    assert.equal(focused.groupOpacity, '0', 'users: the focused grid hides the cluster until hover')

    let row = page.locator(
      '[data-users-table] tbody [data-row-id="' + cssAttributeValue(focused.rowKey) + '"]',
    )
    await row.locator('[data-row-actions-trigger]').hover()
    await page.waitForFunction(
      () => {
        let group = document.querySelector('[data-users-table] tbody [data-row-actions]')
        return group ? getComputedStyle(group).opacity === '1' : false
      },
      undefined,
      { timeout: 15_000 },
    )
    let statusOpacity = await page.evaluate(() => {
      let status = document.querySelector(
        '[data-users-table] tbody td[data-label="Status"]',
      ) as HTMLElement | null
      return status ? getComputedStyle(status).opacity : 'missing'
    })
    assert.equal(statusOpacity, '0', 'users: the status cell fades under the revealed cluster')
  })

  it('users: keeps blocked own-row actions focusable so the reason stays reachable', async (t) => {
    let page = await openGrid(t, routes.admin.users.index.href())
    await page.locator('[data-users-table]').waitFor({ timeout: 15_000 })

    await page
      .locator('[data-users-table] tbody tr[data-self="true"] a[aria-label*="bearbeiten"]')
      .first()
      .focus()
    await page.keyboard.press('Tab')

    let state = await page.evaluate(() => {
      let group = document.querySelector(
        '[data-users-table] tbody tr[data-self="true"] [data-row-actions]',
      ) as HTMLElement
      let active = document.activeElement as HTMLButtonElement | null
      let blocked = [
        ...document.querySelectorAll<HTMLButtonElement>(
          '[data-users-table] tbody tr[data-self="true"] [data-row-actions] button[aria-disabled="true"]',
        ),
      ]
      return {
        activeLabel: active?.getAttribute('aria-label') ?? '',
        activeDisabled: active?.getAttribute('aria-disabled'),
        activeNativeDisabled: active?.disabled,
        activePointerEvents: active ? getComputedStyle(active).pointerEvents : 'missing',
        groupOpacity: group ? getComputedStyle(group).opacity : 'missing',
        blockedCount: blocked.length,
        blocked: blocked.map((button) => ({
          dataDisabled: button.hasAttribute('data-disabled'),
          type: button.getAttribute('type'),
          nativeDisabled: button.disabled,
        })),
      }
    })
    assert.ok(
      state.activeLabel.includes('eigene Konto'),
      `users: Tab must reach the blocked action, got "${state.activeLabel}"`,
    )
    assert.equal(
      state.activeDisabled,
      'true',
      'users: the blocked action must stay announced as disabled',
    )
    assert.equal(
      state.activeNativeDisabled,
      false,
      'users: the blocked action must stay focusable, not natively disabled',
    )
    assert.notEqual(
      state.activePointerEvents,
      'none',
      'users: the blocked action must stay hoverable',
    )
    assert.equal(
      state.groupOpacity,
      '1',
      'users: focusing the blocked action must reveal the cluster',
    )
    assert.equal(state.blockedCount, 2, 'users: both blocked own-row actions must be announced')
    for (let button of state.blocked) {
      assert.equal(button.dataDisabled, true, 'users: the button() mixin must mark data-disabled')
      assert.equal(button.type, 'button', 'users: blocked actions must not submit')
      assert.equal(button.nativeDisabled, false, 'users: blocked actions must stay focusable')
    }

    await page.evaluate(() => {
      let form = document.querySelector(
        '[data-users-table] tbody tr[data-self="true"] [data-toggle-form]',
      ) as HTMLFormElement | null
      if (!form) throw new Error('blocked toggle form missing')
      let target = window as unknown as { __blockedSubmits: number }
      target.__blockedSubmits = 0
      form.addEventListener('submit', () => {
        target.__blockedSubmits += 1
      })
    })
    await page.keyboard.press('Enter')
    await page.keyboard.press('Space')
    // Playwright treats `aria-disabled="true"` as not enabled, so dispatch the
    // click the way an uninformed pointer user would: the browser still fires it.
    await page.evaluate(() => {
      document
        .querySelector<HTMLButtonElement>(
          '[data-users-table] tbody tr[data-self="true"] [data-toggle-form] button',
        )
        ?.click()
    })
    assert.equal(
      await page.evaluate(
        () => (window as unknown as { __blockedSubmits: number }).__blockedSubmits,
      ),
      0,
      'users: click, Enter, and Space must not submit the surrounding form',
    )
  })
})
