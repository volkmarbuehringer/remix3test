import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'
import { routes } from '../../routes.ts'

// The public landing page is a single-viewport marketing surface. Its sections
// and compact one-line footer must all fit above the fold at the design-audit
// target viewport (1440x900); otherwise the page falls back to a tall document
// scroll and no longer reads as one composition.
describe('home: single-viewport layout', () => {
  it('fits all landing sections and the compact footer in a 1440x900 viewport', async (t) => {
    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(routes.home.href())
    await page.locator('main h1').waitFor({ timeout: 15_000 })

    let metrics = await page.evaluate(() => {
      let rect = (element: Element) => {
        let box = element.getBoundingClientRect()
        return { top: box.top, bottom: box.bottom, height: box.height }
      }
      let footer = document.querySelector('footer')
      let blocks = [...document.querySelectorAll('header, main > *, footer')]
      return {
        viewportHeight: window.innerHeight,
        documentHeight: document.documentElement.scrollHeight,
        clientHeight: document.documentElement.clientHeight,
        footer: footer ? rect(footer) : null,
        blocks: blocks.map((element) => ({
          label: `${element.tagName.toLowerCase()} ${(element.textContent ?? '')
            .trim()
            .replace(/\s+/g, ' ')
            .slice(0, 32)}`,
          ...rect(element),
        })),
      }
    })

    assert.ok(metrics.footer, 'home page should render its footer')
    assert.ok(
      metrics.documentHeight <= metrics.clientHeight + 1,
      `home page should not need vertical scrolling (document ${metrics.documentHeight}px vs viewport ${metrics.clientHeight}px)`,
    )
    for (let block of metrics.blocks) {
      assert.ok(
        block.top >= -1 && block.bottom <= metrics.viewportHeight + 1,
        `${block.label} should fit inside the 1440x900 viewport (${block.top.toFixed(1)}..${block.bottom.toFixed(1)})`,
      )
    }

    await page.goto(routes.auth.login.index.href())
    await page.locator('footer').waitFor({ timeout: 15_000 })
    let shellFooterHeight = await page
      .locator('footer')
      .evaluate((footer) => footer.getBoundingClientRect().height)
    assert.ok(
      Math.abs(metrics.footer.height - shellFooterHeight) <= 1,
      `home footer should match the shared layout footer height (home ${metrics.footer.height.toFixed(1)}px vs shell ${shellFooterHeight.toFixed(1)}px)`,
    )
  })
})
