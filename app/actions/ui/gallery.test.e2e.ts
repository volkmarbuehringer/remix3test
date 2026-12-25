import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'

// ---------------------------------------------------------------------------
// Gallery hydration: the demo page wraps the default export in a client entry
// and the demo itself nests another clientEntry. This is the smallest check
// that the gallery's asset URL + import map actually hydrate a demo, not just
// server-render it.
//
// Runs on both Playwright projects; the nested counter must hydrate and update
// after a click in each engine.
// ---------------------------------------------------------------------------

describe('UI gallery hydration', () => {
  it('keeps the design foundations demo inside phone and tablet widths', async (t) => {
    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)

    await page.goto('/ui/demo/theme/foundations.demo.tsx')
    await page.locator('[data-gallery-demo]').waitFor()

    for (let width of [360, 390, 768]) {
      await page.setViewportSize({ width, height: 844 })
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      )
      let overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      assert.ok(
        overflow <= 1,
        `foundations demo must not overflow at ${width}px, got ${overflow}px`,
      )
    }
  })

  it('hydrates the nested counter client entry', async (t) => {
    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)

    await page.goto('/ui/demo/theme/counter.demo.tsx')

    let button = page.getByRole('button', { name: 'Geklickt: 0' })
    await button.waitFor()

    await button.click()

    let updated = page.getByRole('button', { name: 'Geklickt: 1' })
    await updated.waitFor()
    assert.ok(await updated.isVisible(), 'the hydrated counter should update after a click')
  })

  it('hydrates the undo row prototype demo', async (t) => {
    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)

    await page.goto('/ui/demo/undo-row-remove.demo.tsx')
    await page.locator('[data-row-delete-undo-ready="true"]').waitFor({ state: 'attached' })
    await page.locator('[data-undo-demo-ready="true"]').waitFor({ state: 'attached' })

    let row = page.locator('[data-undo-demo-table] tr[data-row-id="1"]')
    let deleteButton = row.locator('button[type="submit"]')
    let notice = page.locator('tr[data-undo-notice]')

    await deleteButton.click()
    await notice.waitFor()
    assert.ok(await row.isHidden(), 'the row hides while undo is offered')

    await notice.locator('[data-undo-action]').click()
    assert.ok(await row.isVisible(), 'undo restores the staged row')
    assert.equal(await notice.count(), 0, 'undo removes the notice')

    await deleteButton.click()
    // Move the pointer off the notice row that replaces the delete button;
    // hovering it pauses the countdown by design.
    await page.mouse.move(5, 5)
    await page.locator('[data-undo-demo-table] tr[data-row-id="1"]').waitFor({
      state: 'detached',
      timeout: 10_000,
    })
    let status = await page.locator('[data-undo-demo-status]').textContent()
    assert.ok(status?.includes('POST simuliert'), 'the simulated commit reports completion')
  })
})
