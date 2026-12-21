import { before, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../test-router.ts'
import { initializeAppDatabase } from '../db.ts'
import { legal, routes } from '../routes.ts'
import { createAuthCookieWithCsrfForUser } from '../../test/utils.ts'

const DESKTOP_VIEWPORT = { width: 1440, height: 900 } as const

describe('shared app footer', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('renders the legal/contact bar on public, legal, and app surfaces', async (t) => {
    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page.setViewportSize(DESKTOP_VIEWPORT)

    let surfaces = [
      { path: routes.home.href(), surface: 'public', backToTop: false },
      { path: legal.impressum.href(), surface: 'public', backToTop: false },
      { path: routes.auth.login.index.href(), surface: 'app', backToTop: true },
    ] as const

    for (let expected of surfaces) {
      await page.goto(expected.path)
      let footer = page.locator('footer[data-app-footer]')
      await footer.waitFor({ state: 'visible', timeout: 15_000 })

      assert.equal(
        await footer.getAttribute('data-app-footer'),
        expected.surface,
        `${expected.path} should render the ${expected.surface} footer`,
      )

      for (let [label, href] of [
        ['Impressum', legal.impressum.href()],
        ['Datenschutz', legal.datenschutz.href()],
        ['Kontakt', 'mailto:hallo@newapp.example'],
      ] as const) {
        let link = footer.getByRole('link', { name: label, exact: true })
        assert.equal(await link.count(), 1, `${expected.path} footer should link ${label}`)
        assert.equal(await link.getAttribute('href'), href, `${label} should keep its target`)
      }

      assert.equal(
        await footer.locator('[data-command-palette-open]').count(),
        1,
        `${expected.path} footer should expose the command palette trigger`,
      )
      assert.equal(
        await footer.locator('[data-footer-back-to-top]').count(),
        expected.backToTop ? 1 : 0,
        `${expected.path} footer back-to-top visibility should match the surface`,
      )

      let footerHeight = await footer.evaluate((element) => element.getBoundingClientRect().height)
      assert.ok(
        footerHeight <= 24,
        `${expected.path} desktop footer should stay a compact single-line bar (saw ${footerHeight.toFixed(1)}px)`,
      )
    }
  })

  it('aligns shared chrome to the public and product content grids', async (t) => {
    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page.setViewportSize(DESKTOP_VIEWPORT)

    let box = (selector: string) =>
      page
        .locator(selector)
        .first()
        .evaluate((element) => {
          let rect = element.getBoundingClientRect()
          return { left: rect.left, width: rect.width, right: rect.right }
        })
    let close = (a: number, b: number) => Math.abs(a - b) <= 1

    // Marketing/public pages keep the 1100px home grid.
    await page.goto(routes.home.href())
    await page.locator('footer').waitFor({ state: 'visible', timeout: 15_000 })
    let publicGrid = {
      header: await box('header > div'),
      main: await box('main'),
      footer: await box('footer > div'),
    }
    for (let key of ['header', 'footer'] as const) {
      assert.ok(
        close(publicGrid[key].left, publicGrid.main.left) &&
          close(publicGrid[key].width, publicGrid.main.width),
        `home ${key} must align with the 1100px main grid`,
      )
    }

    // Product/auth pages use Layout's 1200px grid, and the page scroller must
    // keep its baked 16px gutters after client-side style adoption (#12598 guard).
    await page.goto(routes.auth.login.index.href())
    await page.locator('footer').waitFor({ state: 'visible', timeout: 15_000 })
    let productGrid = {
      header: await box('header > div'),
      scroller: await box('[data-page-scroller]'),
      footer: await box('footer > div'),
    }
    let scrollerPadding = await page.locator('[data-page-scroller]').evaluate((element) => {
      let style = getComputedStyle(element)
      return {
        top: parseFloat(style.paddingTop),
        right: parseFloat(style.paddingRight),
        bottom: parseFloat(style.paddingBottom),
        left: parseFloat(style.paddingLeft),
      }
    })
    assert.ok(scrollerPadding.top > 0, 'the app page scroller must keep its top inset')
    assert.ok(scrollerPadding.left > 0, 'the app page scroller must keep its left gutter')
    assert.ok(
      close(scrollerPadding.left, scrollerPadding.right),
      'the app page scroller gutters must stay symmetric after hydration',
    )
    for (let key of ['header', 'footer'] as const) {
      assert.ok(
        close(productGrid[key].left, productGrid.scroller.left) &&
          close(productGrid[key].width, productGrid.scroller.width),
        `product ${key} must align with the 1200px Layout grid`,
      )
    }
  })

  it('opens the command palette from the footer and restores focus on close', async (t) => {
    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page.setViewportSize(DESKTOP_VIEWPORT)
    await page.goto(routes.home.href())

    await page.locator('[data-command-palette-ready]').waitFor({ state: 'attached' })
    let trigger = page.locator('footer [data-command-palette-open]')
    await trigger.click()

    let dialog = page.locator('[data-command-palette-dialog]')
    await dialog.waitFor({ state: 'visible', timeout: 15_000 })

    await page.keyboard.press('Escape')
    await page.waitForFunction(() => {
      let surface = document.querySelector<HTMLElement>('[data-command-palette-dialog]')
      return !surface || getComputedStyle(surface).display === 'none'
    })
    await page.waitForFunction(() => {
      let active = document.activeElement
      return active instanceof HTMLElement && active.matches('[data-command-palette-open]')
    })
  })

  it('scrolls the bounded app page back to top and focuses its heading', async (t) => {
    let auth = await createAuthCookieWithCsrfForUser('user@newapp.com')
    assert.ok(auth?.cookie, 'user session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])
    await page.setViewportSize({ width: 1024, height: 360 })
    await page.goto(routes.settings.index.href())

    let button = page.locator('footer [data-footer-back-to-top]')
    await page.locator('[data-footer-back-to-top-ready="true"]').waitFor({ timeout: 15_000 })

    let initial = await page.evaluate(() => {
      let scroller = document.querySelector<HTMLElement>('[data-page-scroller]')
      if (!scroller) return null
      scroller.scrollTop = scroller.scrollHeight
      return {
        overflow: scroller.scrollHeight - scroller.clientHeight,
        scrollTop: scroller.scrollTop,
      }
    })
    assert.ok(initial, 'settings should render the app page scroller')
    assert.ok(initial.overflow > 0, 'test viewport must make the settings page scrollable')
    assert.ok(initial.scrollTop > 0, 'setting scrollTop at the bottom should take effect')

    await button.click()
    await page.waitForFunction(
      () => document.querySelector<HTMLElement>('[data-page-scroller]')?.scrollTop === 0,
      undefined,
      { timeout: 5_000 },
    )

    let focused = await page.evaluate(() => {
      let active = document.activeElement
      let scroller = document.querySelector('[data-page-scroller]')
      return {
        tag: active?.tagName ?? '',
        insideScroller: active instanceof Element && scroller?.contains(active) === true,
      }
    })
    assert.equal(focused.tag, 'H1', 'back-to-top should move focus to the page heading')
    assert.equal(focused.insideScroller, true, 'the heading should be inside the app page scroller')
  })
})
