import { afterEach, before, describe, it, type TestContext } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'
import type { Page } from 'playwright'

import { router } from '../../test-router.ts'
import { routes } from '../../routes.ts'
import { initializeAppDatabase } from '../../db.ts'
import { pool } from '../../../test/pool.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'

// ---------------------------------------------------------------------------
// /appointments/new desktop table fit.
//
// The delete column holds an icon, so its colgroup width was once sized for the
// icon alone. With `table.th`'s nowrap "LÖSCHEN" header the header text spilled
// out of the table and made the whole scroll wrapper scroll 21px sideways at
// 1440px. The column must hold its header as well as its row action.
// ---------------------------------------------------------------------------

const PREFIX = `appointments-table-fit-${Date.now()}`

async function openAppointments(t: TestContext): Promise<Page> {
  let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
  assert.ok(auth?.cookie, 'admin session must be created')

  let server = await createTestServer((request) => router.fetch(request))
  let page = await t.serve(server)
  await page
    .context()
    .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])
  return page
}

describe('appointments-new desktop table fit', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  afterEach(async () => {
    await pool.query('DELETE FROM appointments WHERE title LIKE $1', [`${PREFIX}%`])
  })

  it('keeps the delete column header inside the table at 1440px', async (t) => {
    let now = Date.now()
    await pool.query(
      `INSERT INTO appointments (user_id, resource_id, title, date, during, created_at, updated_at)
       VALUES ((SELECT id FROM users WHERE email = 'admin@newapp.com'),
               (SELECT id FROM resources ORDER BY id LIMIT 1),
               $1, $2, '[480,540)', $3, $3)`,
      [`${PREFIX}-row`, now + 86_400_000, now],
    )

    let page = await openAppointments(t)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(routes.appointmentsNew.index.href())
    let wrapper = page.locator('[data-appointments-table]')
    await wrapper.waitFor({ timeout: 15_000 })

    let metrics = await wrapper.evaluate((element) => {
      let table = element.querySelector('table')
      let header = table?.querySelector('thead th:last-child')
      let wrapperRect = element.getBoundingClientRect()
      let headerRect = header?.getBoundingClientRect()
      return {
        wrapperOverflow: element.scrollWidth - element.clientWidth,
        headerOverflow: header ? header.scrollWidth - header.clientWidth : 0,
        headerRight: headerRect?.right ?? 0,
        wrapperRight: wrapperRect.right,
      }
    })

    assert.ok(
      metrics.wrapperOverflow <= 1,
      `the appointments table must fit its wrapper (overflows by ${metrics.wrapperOverflow}px)`,
    )
    assert.ok(
      metrics.headerOverflow <= 1,
      `the delete header must fit its column (overflows by ${metrics.headerOverflow}px)`,
    )
    assert.ok(
      metrics.headerRight <= metrics.wrapperRight + 1,
      'the delete header must stay inside the table wrapper',
    )
  })
})
