import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'

import { router } from '../../test-router.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'
import { routes, frames } from '../../routes.ts'
import { initializeAppDatabase } from '../../db.ts'
import {
  setupTestEnvironment,
  teardownTestEnvironment,
} from '../verwaltung/controller.test-utils.ts'

const BASE = 'https://remix.run'
const APPOINTMENT_URL = BASE + routes.appointment.index.href()

/**
 * Server-rendered appointment navigation.
 *
 * The year/week/resource control used to be a page-wide clientEntry that built
 * URLs and called navigate(). It is now a plain GET form plus prev/next links
 * targeting the appointmentContent frame, so the controls must be present in
 * the initial HTML and the fragment response must not re-render the document
 * shell (the frame-in-frame double-load crash).
 */
describe('Appointment controller', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  describe('GET /appointment (full page)', () => {
    it('renders the document shell plus a blocking appointment-content frame', async () => {
      let session = await createAuthCookieWithCsrfForUser('user@newapp.com')
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(APPOINTMENT_URL, {
        headers: { Cookie: session.cookie },
      })

      assert.equal(response.status, 200)
      let html = await response.text()
      assert.ok(html.includes('<html'), 'full page keeps the document shell')
      assert.ok(
        html.includes('data-rmx-target="appointment-content"'),
        'the picker targets the appointment-content frame',
      )
      // The blocking frame resolves its src during SSR, so the frame content is
      // part of the initial HTML (and the no-JS/no-clientEntry first paint).
      assert.ok(html.includes('data-appointment-grid'), 'the server-rendered grid is inlined')
      assert.ok(html.includes('aria-label="Terminnavigation"'), 'the sidebar is server-rendered')
    })

    it('renders the controls as a normal GET form and prev/next links', async () => {
      let session = await createAuthCookieWithCsrfForUser('user@newapp.com')
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(APPOINTMENT_URL + '?year=2026&week=20', {
        headers: { Cookie: session.cookie },
      })
      let html = await response.text()

      assert.ok(html.includes('method="get"'), 'the picker form is a GET form')
      assert.ok(html.includes('action="/appointment"'), 'the form posts back to /appointment')
      assert.ok(html.includes('name="year"'), 'year select is part of the form')
      assert.ok(html.includes('name="week"'), 'week select is part of the form')
      assert.ok(html.includes('name="resource_id"'), 'resource select is part of the form')
      assert.ok(html.includes('aria-label="Nächste Woche"'), 'next-week link is server-rendered')
      assert.ok(html.includes('aria-label="Vorherige Woche"'), 'prev-week link is server-rendered')
      assert.ok(html.includes('data-rmx-key="2026-20-'), 'the picker is keyed to the frame view')
      assert.ok(
        html.includes('href="/appointment?year=2026&amp;week=21'),
        'the next link advances the week',
      )
    })

    it('handles ISO week 53 across the year boundary', async () => {
      let session = await createAuthCookieWithCsrfForUser('user@newapp.com')
      if (!session) throw new Error('Could not create auth session')

      let week53 = await router.fetch(APPOINTMENT_URL + '?year=2026&week=53', {
        headers: { Cookie: session.cookie },
      })
      let week53Html = await week53.text()
      assert.ok(
        week53Html.includes('href="/appointment?year=2026&amp;week=52'),
        'week 53 must link back to week 52',
      )
      assert.ok(
        week53Html.includes('href="/appointment?year=2027&amp;week=1'),
        'week 53 must advance to week 1 of the next year',
      )
      assert.ok(week53Html.includes('KW 53'), 'the week picker must offer week 53')

      let week1 = await router.fetch(APPOINTMENT_URL + '?year=2027&week=1', {
        headers: { Cookie: session.cookie },
      })
      let week1Html = await week1.text()
      assert.ok(
        week1Html.includes('href="/appointment?year=2026&amp;week=53'),
        'week 1 must step back to week 53 of the previous year',
      )
    })
  })

  describe('GET /appointment (frame fragment)', () => {
    it('returns only the appointment content without the document shell', async () => {
      let session = await createAuthCookieWithCsrfForUser('user@newapp.com')
      if (!session) throw new Error('Could not create auth session')

      let response = await router.fetch(APPOINTMENT_URL + '?year=2026&week=20', {
        headers: { Cookie: session.cookie, 'X-Remix-Target': frames.appointmentContent },
      })

      assert.equal(response.status, 200)
      let html = await response.text()
      assert.ok(!html.includes('<html'), 'the fragment must not contain the document shell')
      assert.ok(
        html.includes('data-appointment-grid'),
        'the fragment carries the server-rendered grid',
      )
      assert.ok(
        html.includes('aria-label="Terminnavigation"'),
        'the sidebar is part of the fragment',
      )
      assert.ok(
        html.includes('data-rmx-target="appointment-content"'),
        'links inside the fragment keep targeting the frame',
      )
      assert.equal(
        (html.match(/aria-label="Terminnavigation"/g) ?? []).length,
        1,
        'the shell must not be nested inside the fragment',
      )
    })

    it('redirects an unauthenticated frame request to login', async () => {
      let response = await router.fetch(APPOINTMENT_URL, {
        headers: { 'X-Remix-Target': frames.appointmentContent },
        redirect: 'manual',
      })

      assert.equal(response.status, 302)
      assert.ok(
        response.headers.get('Location')?.startsWith(routes.auth.login.index.href()),
        'should redirect to login',
      )
    })
  })

  describe('appointment types', () => {
    it('PATCH /appointment/types/:id renames the type', async () => {
      let env = await setupTestEnvironment()
      let auth = { cookie: env.adminCookie, csrfToken: env.adminCsrfToken }
      let typeId: number | undefined

      try {
        let create = await router.fetch(`${APPOINTMENT_URL}/types`, {
          method: 'POST',
          headers: {
            Cookie: auth.cookie,
            'X-Csrf-Token': auth.csrfToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ title: `Type rename ${Date.now()}` }),
        })
        assert.equal(create.status, 201)
        let created = await create.json()
        typeId = created.type.id as number

        let page = await router.fetch(`${APPOINTMENT_URL}/types`, {
          headers: { Cookie: auth.cookie },
        })
        assert.equal(page.status, 200)
        let html = await page.text()
        assert.ok(html.includes('data-types-panel'), 'the types panel is server-rendered')
        assert.ok(
          html.includes(created.type.title),
          'the type list travels in the client entry props, not a DOM JSON blob',
        )
        assert.ok(!html.includes('appointtype-data'), 'the old #appointtype-data script is gone')

        let update = await router.fetch(`${APPOINTMENT_URL}/types/${typeId}`, {
          method: 'PATCH',
          headers: {
            Cookie: auth.cookie,
            'X-Csrf-Token': auth.csrfToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ title: 'Renamed type' }),
        })
        assert.equal(update.status, 200)
        let body = await update.json()
        assert.equal(body.type.title, 'Renamed type')
      } finally {
        if (typeId !== undefined) {
          await router.fetch(`${APPOINTMENT_URL}/types/${typeId}`, {
            method: 'DELETE',
            headers: { Cookie: auth.cookie, 'X-Csrf-Token': auth.csrfToken },
          })
        }
        await teardownTestEnvironment(env.resourceId, env.resource2Id, [])
      }
    })
  })

  describe('PATCH /appointment/:id (partial slot update)', () => {
    it('merges a start_min-only update with the stored end_min', async () => {
      let env = await setupTestEnvironment()
      let auth = { cookie: env.adminCookie, csrfToken: env.adminCsrfToken }
      let dateMs = Date.parse(env.offeringDateStr + 'T00:00:00Z')
      let appointmentId: number | undefined

      try {
        let create = await router.fetch(APPOINTMENT_URL, {
          method: 'POST',
          headers: {
            Cookie: auth.cookie,
            'X-Csrf-Token': auth.csrfToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            title: 'Partial slot update',
            date: dateMs,
            start_min: 600,
            end_min: 660,
            resource_id: env.resourceId,
          }),
        })
        assert.equal(create.status, 201)
        let created = await create.json()
        appointmentId = created.appointment.id as number

        let update = await router.fetch(`${APPOINTMENT_URL}/${appointmentId}`, {
          method: 'PATCH',
          headers: {
            Cookie: auth.cookie,
            'X-Csrf-Token': auth.csrfToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ start_min: 615 }),
        })

        assert.equal(update.status, 200, 'a one-sided slot update must not 500')
        let body = await update.json()
        assert.equal(body.appointment.start_min, 615)
        assert.equal(body.appointment.end_min, 660, 'the stored end_min must be kept')
        assert.equal(body.appointment.during, '[615,660)')

        let tooShort = await router.fetch(`${APPOINTMENT_URL}/${appointmentId}`, {
          method: 'PATCH',
          headers: {
            Cookie: auth.cookie,
            'X-Csrf-Token': auth.csrfToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ start_min: 655 }),
        })
        assert.equal(tooShort.status, 400, 'a merged slot below the minimum is a 400')
        let tooShortBody = await tooShort.json()
        assert.ok(String(tooShortBody.error).includes('Minimum duration'))
      } finally {
        await teardownTestEnvironment(
          env.resourceId,
          env.resource2Id,
          appointmentId !== undefined ? [appointmentId] : [],
        )
      }
    })
  })
})
