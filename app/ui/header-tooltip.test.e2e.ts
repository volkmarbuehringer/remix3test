import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'
import type { Page } from 'playwright'

import { router } from '../test-router.ts'
import { routes } from '../routes.ts'
import { createAuthCookieWithCsrfForUser } from '../../test/utils.ts'

// ---------------------------------------------------------------------------
// Header tooltips.
//
// The tooltip popup portals to <body>, so it must stay above the sticky
// header and inside the viewport rather than being clipped by the shell's
// stacking context. The computed `data-open` state alone would not catch a
// popup that is behind the header, so this probes the real paint order with
// `elementFromPoint()` and also checks that the surface follows the theme.
// ---------------------------------------------------------------------------

type TooltipGeometry = {
  rect: { bottom: number; height: number; left: number; right: number; top: number; width: number }
  viewport: { height: number; width: number }
  topmost: boolean
  hitTag: string | null
  popupZ: string
  headerZ: string
}

async function readOpenTooltip(page: Page): Promise<TooltipGeometry | null> {
  return page.evaluate(() => {
    let popup = document.querySelector('[data-app-tooltip][data-open]') as HTMLElement | null
    if (!popup) return null
    let rect = popup.getBoundingClientRect()
    let hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    let header = document.querySelector('header')

    return {
      rect: {
        bottom: rect.bottom,
        height: rect.height,
        left: rect.left,
        right: rect.right,
        top: rect.top,
        width: rect.width,
      },
      viewport: { height: window.innerHeight, width: window.innerWidth },
      topmost: hit instanceof Node && (hit === popup || popup.contains(hit)),
      hitTag: hit instanceof Element ? hit.tagName : null,
      popupZ: getComputedStyle(popup).zIndex,
      headerZ: header ? getComputedStyle(header).zIndex : 'none',
    }
  })
}

describe('header tooltips', () => {
  it('paints above the sticky header, stays in the viewport, and follows the theme', async (t) => {
    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])
    await page.goto(routes.home.href())

    // The popup is portaled when the theme-toggle client entry hydrates.
    await page.locator('#theme-toggle').waitFor({ state: 'visible', timeout: 15_000 })
    await page.locator('[data-app-tooltip]').first().waitFor({ state: 'attached', timeout: 15_000 })

    await page.locator('#theme-toggle').focus()
    await page
      .locator('[data-app-tooltip]', { hasText: 'Design umschalten' })
      .first()
      .waitFor({ state: 'visible', timeout: 5_000 })

    let geometry = await readOpenTooltip(page)
    assert.ok(geometry, 'an open tooltip should exist')
    assert.ok(geometry.rect.width > 0 && geometry.rect.height > 0, 'the popup must have layout')
    assert.ok(
      geometry.rect.left >= -0.5 &&
        geometry.rect.top >= -0.5 &&
        geometry.rect.right <= geometry.viewport.width + 0.5 &&
        geometry.rect.bottom <= geometry.viewport.height + 0.5,
      `tooltip must be inside the viewport (${JSON.stringify(geometry.rect)} vs ${JSON.stringify(geometry.viewport)})`,
    )
    assert.equal(
      geometry.topmost,
      true,
      `tooltip center must paint above the header (hit ${geometry.hitTag}; popup z=${geometry.popupZ}, header z=${geometry.headerZ})`,
    )

    let colors = await page.evaluate(() => {
      let popup = document.querySelector('[data-app-tooltip][data-open]') as HTMLElement
      let read = () => {
        let style = getComputedStyle(popup)
        return `${style.backgroundColor}|${style.color}|${style.borderColor}`
      }
      document.documentElement.setAttribute('data-theme', 'light')
      let light = read()
      document.documentElement.setAttribute('data-theme', 'dark')
      let dark = read()
      return { light, dark }
    })
    assert.notEqual(
      colors.light,
      colors.dark,
      'the tooltip surface must use the theme tokens, not a fixed light-only palette',
    )
  })
})
