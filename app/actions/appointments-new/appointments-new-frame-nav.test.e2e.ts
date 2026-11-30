import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'
import { initializeAppDatabase } from '../../db.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'

// ---------------------------------------------------------------------------
// /appointments/new period/status frame navigation (client e2e).
//
// The period/status segmented controls are plain links targeting the blocking
// `appointments-new-content` frame. The server tests assert the shell/fragment
// split and the `data-rmx-target` attributes; only a browser can verify that
// clicking a segment swaps the frame in place — the URL updates, no full
// document reload happens, and the active segment follows the new URL.
// ---------------------------------------------------------------------------

describe('appointments-new frame navigation', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('reloads the frame in place when a period segment is clicked', async (t) => {
    let auth = await createAuthCookieWithCsrfForUser('user@newapp.com')
    assert.ok(auth?.cookie, 'user session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

    // A full document navigation fires `load`; a same-document frame swap does
    // not. Counting loads is how the test tells the two apart.
    let loads = 0
    page.on('load', () => {
      loads++
    })

    // Frames are registered synchronously during hydration (createSubFrames runs
    // before scheduleHydrationMarker), so the NotificationBell's unread-count
    // fetch is a safe "the runtime hydrated and the named frame exists" signal.
    let hydrated = page.waitForResponse(
      (response) => response.url().includes('/notifications/unread-count'),
      { timeout: 15_000 },
    )
    await page.goto('/appointments/new')
    await hydrated

    let nextWeek = page.locator('a[data-rmx-target="appointments-new-content"]', {
      hasText: 'Nächste Woche',
    })
    await nextWeek.waitFor({ timeout: 15_000 })

    await nextWeek.click()
    await page.waitForFunction(() => location.search.includes('period=next-week'), undefined, {
      timeout: 15_000,
    })

    // The re-rendered fragment marks the new period current.
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('a[data-rmx-target="appointments-new-content"]')].some(
          (anchor) =>
            anchor.getAttribute('aria-current') === 'true' &&
            (anchor.textContent ?? '').includes('Nächste Woche'),
        ),
      undefined,
      { timeout: 15_000 },
    )

    assert.equal(loads, 1, 'the segment must reload the frame, not the whole document')
  })

  it('makes the create panel the primary surface on phones', async (t) => {
    let auth = await createAuthCookieWithCsrfForUser('user@newapp.com')
    assert.ok(auth?.cookie, 'user session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page.setViewportSize({ width: 390, height: 844 })
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

    await page.goto('/appointments/new?creating=true')
    await page.locator('[data-create-panel]').waitFor({ timeout: 15_000 })

    // The list is hidden while creating so the phone user starts directly at
    // the wizard instead of scrolling past an empty appointments grid.
    assert.equal(
      await page.locator('[data-appointments-table]').isVisible(),
      false,
      'the list should be out of the way while the create panel is open',
    )

    let searchBox = await page.locator('[data-resource-search]').boundingBox()
    assert.ok(searchBox && searchBox.height >= 44, 'the search field should be touch-sized')

    let headerCancel = await page
      .locator('[data-create-panel] a', { hasText: 'Abbrechen' })
      .first()
      .boundingBox()
    assert.ok(headerCancel && headerCancel.height >= 44, 'cancel should be touch-sized')
  })

  it('opens the create panel and wizard in-frame with the body locked', async (t) => {
    let auth = await createAuthCookieWithCsrfForUser('user@newapp.com')
    assert.ok(auth?.cookie, 'user session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

    let loads = 0
    page.on('load', () => {
      loads++
    })

    let hydrated = page.waitForResponse(
      (response) => response.url().includes('/notifications/unread-count'),
      { timeout: 15_000 },
    )
    await page.goto('/appointments/new')
    await hydrated

    // Open the create panel: the button is a frame target, so the list stays.
    await page
      .locator('a[data-rmx-target="appointments-new-content"][href*="creating=true"]')
      .first()
      .click()
    await page.waitForFunction(
      () => document.querySelector('[data-create-panel]') != null,
      undefined,
      { timeout: 15_000 },
    )
    await page.waitForFunction(
      () => getComputedStyle(document.documentElement).overflow === 'hidden',
      undefined,
      { timeout: 15_000 },
    )
    assert.equal(loads, 1, 'opening the panel must not reload the document')
    assert.ok(
      await page.evaluate(() => location.search.includes('creating=true')),
      'the panel URL is in the address bar',
    )

    // Step 1 -> step 2 through a resource card stays in the frame and locked.
    await page
      .locator('[data-resource-card] a[data-rmx-target="appointments-new-content"]')
      .first()
      .click()
    await page.waitForFunction(() => location.search.includes('step=2'), undefined, {
      timeout: 15_000,
    })
    // The document URL commits before the frame's DOM swap finishes, and the
    // step-1 scroll lock is still applied, so the URL + lock waits above can
    // both pass while the panel still shows step 1. Clicking cancel in that
    // window can be swallowed when the swap replaces the anchor mid-click,
    // leaving the panel open until the timeout. Wait for the committed step-2
    // fragment before interacting with it.
    await page.waitForFunction(
      () =>
        document.querySelector('[data-create-panel]')?.getAttribute('data-panel-step') ===
        'create:2',
      undefined,
      { timeout: 15_000 },
    )
    await page.waitForFunction(
      () => getComputedStyle(document.documentElement).overflow === 'hidden',
      undefined,
      { timeout: 15_000 },
    )
    assert.equal(loads, 1, 'stepping to step 2 must not reload the document')

    // Cancel closes the panel and releases the body scroll lock, in-frame.
    await page
      .locator(
        '[data-create-panel][data-panel-step="create:2"] a[data-rmx-target="appointments-new-content"]',
        {
          hasText: 'Abbrechen',
        },
      )
      .first()
      .click()
    await page.waitForFunction(
      () => document.querySelector('[data-create-panel]') == null,
      undefined,
      { timeout: 15_000 },
    )
    await page.waitForFunction(
      () => getComputedStyle(document.documentElement).overflow !== 'hidden',
      undefined,
      { timeout: 15_000 },
    )
    assert.equal(loads, 1, 'closing the panel must not reload the document')
  })
})
