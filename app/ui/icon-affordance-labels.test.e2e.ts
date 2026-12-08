import { before, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'
import type { Page } from 'playwright'

import { router } from '../test-router.ts'
import { routes } from '../routes.ts'
import { initializeAppDatabase } from '../db.ts'
import { createAuthCookieWithCsrfForUser } from '../../test/utils.ts'

// ---------------------------------------------------------------------------
// Icon affordance labels.
//
// Icon-only links/buttons still work for pointer users, but they need an
// accessible name for keyboard and screen-reader users. The tooltip popup is
// deliberately visual-only, so `title` or a tooltip is not a substitute for
// `aria-label`/visible text. This walks the rendered pages (including
// server-rendered rows and client entries) and fails on an unnamed control.
// ---------------------------------------------------------------------------

type UnnamedControl = {
  tag: string
  html: string
}

async function findUnnamedIconControls(page: Page): Promise<UnnamedControl[]> {
  return page.evaluate(() => {
    let selector = 'a[href], button, [role="button"], [role="menuitem"]'
    return [...document.querySelectorAll(selector)]
      .filter((element): element is HTMLElement => element instanceof HTMLElement)
      .filter((element) => {
        if (element.closest('[hidden], [inert], [aria-hidden="true"]')) return false
        if (element.getClientRects().length === 0) return false
        if (element.getAttribute('aria-label')?.trim()) return false
        if (element.getAttribute('aria-labelledby')?.trim()) return false
        let text = element.textContent?.replace(/\s+/g, ' ').trim() ?? ''
        return text.length === 0
      })
      .map((element) => ({
        tag: element.tagName.toLowerCase(),
        html: element.outerHTML.slice(0, 220),
      }))
  })
}

describe('icon affordance labels', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('gives every rendered icon-only control an accessible name', async (t) => {
    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

    for (let path of [
      routes.home.href(),
      routes.admin.chatlog.index.href(),
      routes.settings.index.href(),
    ]) {
      await page.goto(path)
      await page.locator('main').first().waitFor({ timeout: 15_000 })
      let unnamed = await findUnnamedIconControls(page)
      assert.deepEqual(
        unnamed,
        [],
        `${path} has icon-only controls without an accessible name: ${JSON.stringify(unnamed)}`,
      )
    }
  })
})
