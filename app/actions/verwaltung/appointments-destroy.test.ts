import { describe, it, before, after } from 'remix/test'
import * as assert from 'remix/assert'

import { router } from '../../test-router.ts'
import { pool } from '../../../test/pool.ts'
import { readSessionId, sessionStorage } from '../../middleware/session.ts'
import {
  ADMIN_APPT_URL,
  setupTestEnvironment,
  teardownTestEnvironment,
} from './controller.test-utils.ts'

// Track IDs created during tests for cleanup
const createdAppointmentIds: number[] = []
// IDs of test-scoped resources and offerings we create for self-contained testing
let testResourceId: number
let testResource2Id: number

describe('Admin Appointments Controller', () => {
  let adminCookie: string
  let adminCsrfToken: string
  let resourceId: number
  let userId: number

  before(async () => {
    let env = await setupTestEnvironment()
    adminCookie = env.adminCookie
    adminCsrfToken = env.adminCsrfToken
    resourceId = env.resourceId
    userId = env.userId
    testResourceId = env.resourceId
    testResource2Id = env.resource2Id
  })

  after(async () => {
    await teardownTestEnvironment(testResourceId, testResource2Id, createdAppointmentIds)
  })

  // =========================================================================
  // 6. Delete (DELETE /verwaltung/appointments/:id)
  // =========================================================================

  describe('Delete', () => {
    it('soft-deletes an appointment, shows the undo notice, and restores it', async () => {
      // Arrange: create a dedicated appointment to delete
      let dayMs = new Date('2026-08-01T00:00:00Z').getTime()
      let result = await pool.query(
        `INSERT INTO appointments (user_id, resource_id, title, date, during, created_at, updated_at)
         VALUES ($1, $2, 'Zu löschender Termin', $3, '[480,540)', $4, $4)
         RETURNING id`,
        [userId, resourceId, dayMs, Date.now()],
      )
      let deleteId = result.rows[0].id as number
      createdAppointmentIds.push(deleteId)

      // Act
      let response = await router.fetch(`${ADMIN_APPT_URL}/${deleteId}`, {
        method: 'DELETE',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: new URLSearchParams().toString(),
        redirect: 'manual',
      })

      // Assert
      assert.equal(response.status, 303, 'successful delete should redirect')
      let location = response.headers.get('Location') ?? ''
      assert.ok(
        location.startsWith('/verwaltung/appointments'),
        'should redirect to /verwaltung/appointments',
      )

      // Verify the soft-delete tombstone and the one-shot undo notice.
      let checkResult = await pool.query('SELECT deleted_at FROM appointments WHERE id = $1', [
        deleteId,
      ])
      assert.equal(checkResult.rows.length, 1, 'the row stays in the table as a tombstone')
      assert.notEqual(checkResult.rows[0]?.deleted_at, null, 'deleted_at is set immediately')

      let grid = await router.fetch(`${ADMIN_APPT_URL}?status=all`, {
        headers: { Cookie: adminCookie },
      })
      let html = await grid.text()
      assert.ok(html.includes(`data-undo-id="${deleteId}"`), 'the grid renders the undo notice')
      assert.ok(
        html.includes('Termin „Zu löschender Termin“ entfernt.'),
        'the notice names the row',
      )
      assert.ok(
        html.includes(`action="/verwaltung/appointments/${deleteId}/restore`),
        'the notice carries the restore form',
      )

      let secondGrid = await router.fetch(`${ADMIN_APPT_URL}?status=all`, {
        headers: { Cookie: adminCookie },
      })
      assert.ok(
        !(await secondGrid.text()).includes(`data-undo-id="${deleteId}"`),
        'the undo state is consumed once',
      )

      let restore = await router.fetch(`${ADMIN_APPT_URL}/${deleteId}/restore`, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: new URLSearchParams({ _csrf: adminCsrfToken }).toString(),
      })
      assert.equal(restore.status, 303)
      let restored = await pool.query('SELECT deleted_at FROM appointments WHERE id = $1', [
        deleteId,
      ])
      assert.equal(restored.rows[0]?.deleted_at, null, 'restore clears the tombstone')

      let retry = await router.fetch(`${ADMIN_APPT_URL}/${deleteId}/restore`, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: new URLSearchParams({ _csrf: adminCsrfToken }).toString(),
      })
      assert.equal(retry.status, 303, 'retrying restore is idempotent')
    })

    it('returns error redirect for non-existent appointment ID on delete', async () => {
      // Arrange & Act
      let response = await router.fetch(`${ADMIN_APPT_URL}/9999999`, {
        method: 'DELETE',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: new URLSearchParams().toString(),
        redirect: 'manual',
      })

      // Assert: no 400 — PRG back to the grid with a flash error
      assert.equal(response.status, 303, 'non-existent ID should redirect with error')
      let location = response.headers.get('Location') ?? ''
      assert.ok(location.startsWith('/verwaltung/appointments'), 'should redirect to the grid list')

      let rawSid = await readSessionId(adminCookie)
      let session = await sessionStorage.read(rawSid)
      let err = session.get('error') as string | undefined
      assert.ok(err?.includes('Eintrag nicht gefunden'), 'flash error should be set')
    })

    it('redirects with a flash error for a non-numeric appointment ID on delete', async () => {
      let response = await router.fetch(`${ADMIN_APPT_URL}/abc`, {
        method: 'DELETE',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: new URLSearchParams().toString(),
        redirect: 'manual',
      })

      assert.equal(response.status, 303, 'non-numeric ID should PRG with an error')
      let location = response.headers.get('Location') ?? ''
      assert.ok(location.startsWith('/verwaltung/appointments'), 'should redirect to the grid list')

      let rawSid = await readSessionId(adminCookie)
      let session = await sessionStorage.read(rawSid)
      let err = session.get('error') as string | undefined
      assert.ok(err?.includes('Ungültige ID'), 'flash error should be set')
    })

    it('includes grid state parameters in redirect after delete', async () => {
      // Arrange: create an appointment to delete
      let dayMs = new Date('2026-08-20T00:00:00Z').getTime()
      let result = await pool.query(
        `INSERT INTO appointments (user_id, resource_id, title, date, during, created_at, updated_at)
         VALUES ($1, $2, 'Delete redirect test', $3, '[480,540)', $4, $4) RETURNING id`,
        [userId, resourceId, dayMs, Date.now()],
      )
      let deleteId = result.rows[0].id as number
      createdAppointmentIds.push(deleteId)

      // Act
      let body = new URLSearchParams({
        _offset: '0',
        _sort: 'a.id',
        _order: 'asc',
      })
      let response = await router.fetch(`${ADMIN_APPT_URL}/${deleteId}`, {
        method: 'DELETE',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
        redirect: 'manual',
      })

      // Assert: redirect should include grid state params
      assert.equal(response.status, 303, 'delete should redirect')
      let location = response.headers.get('Location') ?? ''
      assert.ok(location.startsWith('/verwaltung/appointments'), 'should redirect to appointments')
      assert.ok(location.includes('sort=a.id'), 'should include sort param')
      assert.ok(location.includes('order=asc'), 'should include order param')
    })

    it('preserves grid state on successful delete', async () => {
      // Arrange: create appointment to delete
      let dayMs = new Date('2026-08-15T00:00:00Z').getTime()
      let result = await pool.query(
        `INSERT INTO appointments (user_id, resource_id, title, date, during, created_at, updated_at)
         VALUES ($1, $2, 'Grid State Delete Test', $3, '[480,540)', $4, $4)
         RETURNING id`,
        [userId, resourceId, dayMs, Date.now()],
      )
      let deleteId = result.rows[0].id as number
      createdAppointmentIds.push(deleteId)

      // Act
      let body = new URLSearchParams({
        _offset: '15',
        _sort: 'a.title',
        _order: 'desc',
        _filter: 'deletefilter',
        _period: 'this-week',
        _status: 'expired',
      })

      let response = await router.fetch(`${ADMIN_APPT_URL}/${deleteId}`, {
        method: 'DELETE',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: body.toString(),
        redirect: 'manual',
      })

      // Assert
      assert.equal(response.status, 303, 'delete should redirect')
      let location = response.headers.get('Location') ?? ''
      assert.ok(location.includes('sort=a.title'), 'should preserve sort param')
      assert.ok(location.includes('order=desc'), 'should preserve order param')
      assert.ok(location.includes('filter=deletefilter'), 'should preserve filter param')
      assert.ok(location.includes('period=this-week'), 'should preserve period param')
      assert.ok(location.includes('status=expired'), 'should preserve status param')
    })

    it('GET /verwaltung/appointments/:id for a deleted row redirects to the grid, not 404', async () => {
      // Arrange: create an appointment to delete
      let dayMs = new Date('2026-08-25T00:00:00Z').getTime()
      let result = await pool.query(
        `INSERT INTO appointments (user_id, resource_id, title, date, during, created_at, updated_at)
         VALUES ($1, $2, 'Delete-then-GET row', $3, '[480,540)', $4, $4)
         RETURNING id`,
        [userId, resourceId, dayMs, Date.now()],
      )
      let deleteId = result.rows[0].id as number
      createdAppointmentIds.push(deleteId)

      // Act: delete it (the frame commits the action path and then GETs it)
      let deleteResponse = await router.fetch(`${ADMIN_APPT_URL}/${deleteId}`, {
        method: 'DELETE',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Csrf-Token': adminCsrfToken,
        },
        body: new URLSearchParams().toString(),
        redirect: 'manual',
      })
      assert.equal(deleteResponse.status, 303, 'delete should redirect')

      // Act: the frame then GETs /verwaltung/appointments/:id
      let getResponse = await router.fetch(`${ADMIN_APPT_URL}/${deleteId}`, {
        headers: { Cookie: adminCookie },
        redirect: 'manual',
      })

      // Assert: it must PRG back to the grid, not render a 404 "Eintrag nicht gefunden."
      assert.equal(getResponse.status, 302, 'missing appointment GET should redirect to the grid')
      let location = getResponse.headers.get('Location') ?? ''
      assert.ok(location.startsWith('/verwaltung/appointments'), 'should redirect to the grid list')
    })

    it('GET /verwaltung/appointments/:id with a non-numeric id redirects to the grid', async () => {
      let response = await router.fetch(`${ADMIN_APPT_URL}/abc`, {
        headers: { Cookie: adminCookie },
        redirect: 'manual',
      })

      assert.equal(response.status, 302, 'non-numeric id GET should redirect to the grid')
      let location = response.headers.get('Location') ?? ''
      assert.ok(location.startsWith('/verwaltung/appointments'), 'should redirect to the grid list')
    })
  })
})
