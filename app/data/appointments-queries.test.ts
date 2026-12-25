import { describe, it, before, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { db, initializeAppDatabase } from '../db.ts'
import { pool } from '../../test/pool.ts'
import {
  fetchAppointmentEditRow,
  listAppointments,
  listAppointmentsByWeek,
  listResourcesForAppointments,
  listUsersForAppointments,
  listAppointmentTitleSuggestions,
  adminCreateAppointment as createAppointment,
  adminUpdateAppointment as updateAppointment,
  adminDeleteAppointment as deleteAppointment,
  restoreAppointment,
  deleteAppointmentsForUser,
} from './appointments.ts'

describe('appointments-queries', () => {
  let testUserId: number
  let secondUserId: number
  let testResourceId: number
  let apptDate: number

  before(async () => {
    await initializeAppDatabase()
    let userResult = await pool.query("SELECT id FROM users WHERE email = 'admin@newapp.com'")
    testUserId = userResult.rows[0].id
    let otherUserResult = await pool.query("SELECT id FROM users WHERE email = 'user@newapp.com'")
    secondUserId = otherUserResult.rows[0].id
    let resourceResult = await pool.query('SELECT id FROM resources LIMIT 1')
    testResourceId = resourceResult.rows[0].id
    apptDate = Date.now() + 365 * 86_400_000
  })

  afterEach(async () => {
    await pool.query('DELETE FROM appointments WHERE title LIKE $1', ['[AQ]%'])
    await pool.query('DELETE FROM appointments WHERE title LIKE $1', ['[WEEK-SCOPE]%'])
  })

  it('createAppointment creates and returns id', async () => {
    let id = await createAppointment(db, {
      title: '[AQ] Q Appt',
      userId: testUserId,
      resourceId: testResourceId,
      date: apptDate,
      during: '[480,540)',
    })
    assert.ok(typeof id === 'number')
  })

  it('fetchAppointmentEditRow returns row for existing id', async () => {
    let id = await createAppointment(db, {
      title: '[AQ] Q Fetch',
      userId: testUserId,
      resourceId: testResourceId,
      date: apptDate,
      during: '[480,540)',
    })
    let row = await fetchAppointmentEditRow(db, String(id))
    assert.ok(row !== undefined)
    assert.equal(row!.title, '[AQ] Q Fetch')
    assert.equal(row!.user_id, testUserId)
    assert.equal(row!.start_min, 480)
  })

  it('fetchAppointmentEditRow returns undefined for nonexistent id', async () => {
    let row = await fetchAppointmentEditRow(db, '-1')
    assert.equal(row, undefined)
  })

  it('updateAppointment updates an existing appointment', async () => {
    let id = await createAppointment(db, {
      title: '[AQ] Q Update Before',
      userId: testUserId,
      resourceId: testResourceId,
      date: apptDate,
      during: '[480,540)',
    })
    let updated = await updateAppointment(db, String(id), {
      title: '[AQ] Q Update After',
      userId: testUserId,
      resourceId: testResourceId,
      date: apptDate,
      during: '[540,600)',
    })
    assert.equal(updated, true)

    let row = await fetchAppointmentEditRow(db, String(id))
    assert.equal(row!.title, '[AQ] Q Update After')
    assert.equal(row!.start_min, 540)
  })

  it('updateAppointment returns false for nonexistent id', async () => {
    let updated = await updateAppointment(db, '-1', {
      title: 'Nope',
      userId: testUserId,
      resourceId: testResourceId,
      date: apptDate,
      during: '[480,540)',
    })
    assert.equal(updated, false)
  })

  it('deleteAppointment soft-deletes and restoreAppointment restores the same row', async () => {
    let id = await createAppointment(db, {
      title: '[AQ] Q Delete',
      userId: testUserId,
      resourceId: testResourceId,
      date: apptDate,
      during: '[480,540)',
    })
    let deleted = await deleteAppointment(db, String(id))
    assert.equal(deleted, true)

    let row = await fetchAppointmentEditRow(db, String(id))
    assert.equal(row, undefined)
    let stored = await pool.query('SELECT deleted_at FROM appointments WHERE id = $1', [id])
    assert.notEqual(stored.rows[0]?.deleted_at, null, 'the tombstone is stored')

    let restored = await restoreAppointment(db, String(id))
    assert.equal(restored, true)
    row = await fetchAppointmentEditRow(db, String(id))
    assert.notEqual(row, undefined, 'restored row is active again')

    let retry = await restoreAppointment(db, String(id))
    assert.equal(retry, false, 'restoring an active row is a no-op')
  })

  it('admin list and title suggestions omit soft-deleted appointments', async () => {
    let id = await createAppointment(db, {
      title: '[AQ] Tombstone Title',
      userId: testUserId,
      resourceId: testResourceId,
      date: apptDate + 2 * 86_400_000,
      during: '[480,540)',
    })
    await deleteAppointment(db, String(id))

    let list = await listAppointments(db, {
      offset: 0,
      pageSize: 100,
      column: 'a.id',
      direction: 'asc',
      filter: '[AQ] Tombstone Title',
      status: 'all',
    })
    assert.equal(list.rows.length, 0, 'the admin grid omits the tombstone')
    let suggestions = await listAppointmentTitleSuggestions(db, { limit: 100 })
    assert.ok(
      !suggestions.includes('[AQ] Tombstone Title'),
      'the title autocomplete omits the tombstone',
    )
  })

  it('deleteAppointment returns false for nonexistent id', async () => {
    let deleted = await deleteAppointment(db, '-1')
    assert.equal(deleted, false)
  })

  it('listResourcesForAppointments returns resources', async () => {
    let rows = await listResourcesForAppointments(db)
    assert.ok(rows.length >= 1)
    assert.ok(rows.some((r) => Number(r.id) === testResourceId))
  })

  it('listUsersForAppointments returns users', async () => {
    let rows = await listUsersForAppointments(db)
    assert.ok(rows.length >= 1)
    assert.ok(rows.some((r) => Number(r.id) === testUserId))
  })

  it('listAppointmentTitleSuggestions returns distinct non-empty titles alphabetically', async () => {
    for (let [index, title] of [
      '[AQ] Title Beta',
      '[AQ] Title Alpha',
      '[AQ] Title Alpha',
    ].entries()) {
      await createAppointment(db, {
        title,
        userId: testUserId,
        resourceId: testResourceId,
        date: apptDate + index * 86_400_000,
        during: '[480,540)',
      })
    }

    let titles = await listAppointmentTitleSuggestions(db, { limit: 50 })
    let ours = titles.filter((title) => title.startsWith('[AQ] Title'))

    assert.deepEqual(ours, ['[AQ] Title Alpha', '[AQ] Title Beta'])
    assert.equal(new Set(titles).size, titles.length, 'suggestions must be distinct')
    assert.equal(titles.includes(''), false, 'empty titles are not suggestions')
  })

  it('listAppointmentTitleSuggestions scopes to one user when asked', async () => {
    await createAppointment(db, {
      title: '[AQ] Title Mine',
      userId: testUserId,
      resourceId: testResourceId,
      date: apptDate,
      during: '[480,540)',
    })
    await createAppointment(db, {
      title: '[AQ] Title Foreign',
      userId: secondUserId,
      resourceId: testResourceId,
      date: apptDate + 86_400_000,
      during: '[480,540)',
    })

    let mine = await listAppointmentTitleSuggestions(db, { userId: testUserId, limit: 50 })

    assert.ok(mine.includes('[AQ] Title Mine'))
    assert.equal(
      mine.includes('[AQ] Title Foreign'),
      false,
      'customer-facing suggestions must not leak another user’s titles',
    )
  })

  it('listAppointments returns paginated results', async () => {
    for (let i = 0; i < 3; i++) {
      await createAppointment(db, {
        title: `[AQ] List Appt ${i}`,
        userId: testUserId,
        resourceId: testResourceId,
        date: apptDate,
        during: `[${480 + i * 60},${540 + i * 60})`,
      })
    }
    let result = await listAppointments(db, {
      offset: 0,
      pageSize: 10,
      column: 'a.id',
      direction: 'asc',
    })
    assert.ok(result.rows.length >= 3)
  })

  it('listAppointments respects filter', async () => {
    await createAppointment(db, {
      title: '[AQ] Unique Search Title',
      userId: testUserId,
      resourceId: testResourceId,
      date: apptDate,
      during: '[480,540)',
    })
    let result = await listAppointments(db, {
      offset: 0,
      pageSize: 10,
      column: 'a.id',
      direction: 'asc',
      filter: 'Unique Search',
    })
    assert.ok(result.rows.some((r) => r.title === '[AQ] Unique Search Title'))
  })

  it('listAppointments returns empty for nonexistent filter', async () => {
    let result = await listAppointments(db, {
      offset: 0,
      pageSize: 10,
      column: 'a.id',
      direction: 'asc',
      filter: 'zzzzzzzzznonexistent',
    })
    assert.equal(result.rows.length, 0)
  })

  it('listAppointments with status=expired returns past appointments', async () => {
    let pastDate = Date.now() - 365 * 86_400_000
    await createAppointment(db, {
      title: '[AQ] List Past',
      userId: testUserId,
      resourceId: testResourceId,
      date: pastDate,
      during: '[480,540)',
    })
    let result = await listAppointments(db, {
      offset: 0,
      pageSize: 10,
      column: 'a.id',
      direction: 'asc',
      status: 'expired',
    })
    assert.ok(result.rows.some((r) => r.title === '[AQ] List Past'))
  })

  it('listAppointmentsByWeek without userId returns full rows for every user', async () => {
    let { weekStart, weekEnd } = testWeek()
    await createAppointment(db, {
      title: '[WEEK-SCOPE] Mine',
      userId: testUserId,
      resourceId: testResourceId,
      date: weekStart + 86_400_000,
      during: '[480,540)',
    })
    let otherResult = await pool.query("SELECT id FROM users WHERE email = 'user@newapp.com'")
    let otherUserId = otherResult.rows[0]?.id
    if (otherUserId !== undefined) {
      await createAppointment(db, {
        title: '[WEEK-SCOPE] Foreign',
        userId: otherUserId,
        resourceId: testResourceId,
        date: weekStart + 86_400_000,
        during: '[540,600)',
      })
    }

    let rows = await listAppointmentsByWeek(db, weekStart, weekEnd, testResourceId)
    assert.ok(rows.some((r) => r.title === '[WEEK-SCOPE] Mine'))
    if (otherUserId !== undefined) {
      let foreign = rows.find((r) => r.user_id === otherUserId)
      assert.ok(foreign, 'foreign appointment should be returned for admin callers')
      assert.equal(foreign!.title, '[WEEK-SCOPE] Foreign')
    }
  })

  it('listAppointmentsByWeek with userId strips title and user_id from foreign rows', async () => {
    let { weekStart, weekEnd } = testWeek()
    await createAppointment(db, {
      title: '[WEEK-SCOPE] Scoped Mine',
      userId: testUserId,
      resourceId: testResourceId,
      date: weekStart + 86_400_000,
      during: '[480,540)',
    })
    let otherResult = await pool.query("SELECT id FROM users WHERE email = 'user@newapp.com'")
    let otherUserId = otherResult.rows[0]?.id
    if (otherUserId !== undefined) {
      await createAppointment(db, {
        title: '[WEEK-SCOPE] Scoped Foreign Secret',
        userId: otherUserId,
        resourceId: testResourceId,
        date: weekStart + 86_400_000,
        during: '[540,600)',
      })
    }

    let rows = await listAppointmentsByWeek(db, weekStart, weekEnd, testResourceId, {
      userId: testUserId,
    })
    let mine = rows.find((r) => r.id !== undefined && r.user_id === testUserId)
    assert.ok(mine, 'own appointment should be returned intact')
    assert.equal(mine!.title, '[WEEK-SCOPE] Scoped Mine')

    if (otherUserId !== undefined) {
      let foreign = rows.find((r) => r.user_id === undefined)
      assert.ok(foreign, 'foreign appointment should still be present as occupancy')
      assert.equal(foreign!.title, '')
      assert.equal(foreign!.user_id, undefined)
      assert.ok(typeof foreign!.id === 'number', 'occupancy row keeps its id')
      assert.ok(
        rows.every((r) => r.title !== '[WEEK-SCOPE] Scoped Foreign Secret'),
        'foreign title must never be shipped',
      )
      assert.ok(
        rows.every((r) => r.user_id !== otherUserId),
        'foreign user_id must never be shipped',
      )
    }
  })
})

function testWeek(): { weekStart: number; weekEnd: number } {
  let now = new Date()
  let monday = new Date(Date.UTC(now.getUTCFullYear() + 1, 0, 4))
  let dayOfWeek = monday.getUTCDay() || 7
  let weekStart = new Date(monday.getTime() - (dayOfWeek - 1) * 86_400_000).getTime()
  return { weekStart, weekEnd: weekStart + 7 * 86_400_000 }
}

describe('deleteAppointmentsForUser', () => {
  let userId = 0
  let resourceA: number
  let resourceB: number
  let futureDay: number
  let pastDay: number

  before(async () => {
    await initializeAppDatabase()
    let resources = await pool.query('SELECT id FROM resources ORDER BY id LIMIT 2')
    resourceA = resources.rows[0]?.id as number
    resourceB = resources.rows[1]?.id as number
    futureDay = Date.now() + 30 * 86_400_000
    pastDay = futureDay - 10 * 86_400_000
  })

  async function createUser(): Promise<number> {
    let result = await pool.query(
      `INSERT INTO users (email, password_hash, name, role, email_verified, token_version, created_at, updated_at)
       VALUES ($1, 'x', 'Delete Target', 'customer', 1, 1, $2, $2) RETURNING id`,
      [`delete-appts-${Date.now()}-${Math.random()}@example.com`, Date.now()],
    )
    userId = result.rows[0].id as number
    return userId
  }

  async function addAppointment(title: string, date: number, resourceId: number) {
    return await createAppointment(db, {
      title,
      userId,
      resourceId,
      date,
      during: '[480,540)',
    })
  }

  afterEach(async () => {
    if (!userId) return
    await pool.query('DELETE FROM appointments WHERE user_id = $1', [userId])
    await pool.query('DELETE FROM users WHERE id = $1', [userId])
    userId = 0
  })

  it('returns the affected count for every matching appointment', async () => {
    await createUser()
    await addAppointment('[AQ] one', futureDay, resourceA)
    await addAppointment('[AQ] two', futureDay, resourceB)

    let deleted = await deleteAppointmentsForUser(db, { userId, fromDate: futureDay })
    assert.equal(deleted, 2)

    let remaining = await pool.query('SELECT id FROM appointments WHERE user_id = $1', [userId])
    assert.equal(remaining.rows.length, 0)
  })

  it('scopes the deletion to one resource', async () => {
    await createUser()
    await addAppointment('[AQ] keep', futureDay, resourceB)
    await addAppointment('[AQ] drop', futureDay, resourceA)

    let deleted = await deleteAppointmentsForUser(db, {
      userId,
      resourceId: resourceA,
      fromDate: futureDay,
    })
    assert.equal(deleted, 1)

    let remaining = await pool.query('SELECT resource_id FROM appointments WHERE user_id = $1', [
      userId,
    ])
    assert.equal(remaining.rows.length, 1)
    assert.equal(remaining.rows[0]?.resource_id, resourceB)
  })

  it('scopes the deletion to the fromDate boundary', async () => {
    await createUser()
    await addAppointment('[AQ] past', pastDay, resourceA)
    await addAppointment('[AQ] future', futureDay, resourceA)

    let deleted = await deleteAppointmentsForUser(db, { userId, fromDate: futureDay })
    assert.equal(deleted, 1)

    let remaining = await pool.query('SELECT date FROM appointments WHERE user_id = $1', [userId])
    assert.equal(remaining.rows.length, 1)
    assert.equal(Number(remaining.rows[0]?.date), pastDay)
  })
})
