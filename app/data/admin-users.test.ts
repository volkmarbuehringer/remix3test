import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'

import { db, initializeAppDatabase } from '../db.ts'
import { pool } from '../../test/pool.ts'
import { parseUsersQuery, setUserDisabled } from './admin-users.ts'

function parse(query: string) {
  return parseUsersQuery(new URL('https://remix.run/admin/users' + query))
}

describe('parseUsersQuery', () => {
  it('defaults to sorting by name ascending', () => {
    assert.deepEqual(parse(''), {
      filter: undefined,
      status: undefined,
      column: 'name',
      direction: 'asc',
    })
  })

  it('reads the whitelisted sort column and direction', () => {
    assert.deepEqual(parse('?sort=created_at&order=desc'), {
      filter: undefined,
      status: undefined,
      column: 'created_at',
      direction: 'desc',
    })
  })

  it('falls back for unknown sort/order values', () => {
    let query = parse('?sort=password_hash&order=sideways')
    assert.equal(query.column, 'name')
    assert.equal(query.direction, 'asc')
  })

  it('treats the legacy filter=enabled|disabled as a status, never a search term', () => {
    assert.equal(parse('?filter=enabled').filter, undefined)
    assert.equal(parse('?filter=enabled').status, 'enabled')
    assert.equal(parse('?filter=disabled').filter, undefined)
    assert.equal(parse('?filter=disabled').status, 'disabled')
  })

  it('prefers the status param over a legacy filter token', () => {
    let query = parse('?filter=enabled&status=disabled')
    assert.equal(query.filter, undefined, 'the legacy token must not become a search term')
    assert.equal(query.status, 'disabled')
  })

  it('combines a text search with the status filter', () => {
    let query = parse('?filter=anna&status=enabled')
    assert.equal(query.filter, 'anna')
    assert.equal(query.status, 'enabled')
  })

  it('keeps a numeric filter as a search term (matched by ID)', () => {
    let query = parse('?filter=42')
    assert.equal(query.filter, '42')
    assert.equal(query.status, undefined)
  })
})

describe('setUserDisabled', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  async function createUser(): Promise<number> {
    let result = await pool.query(
      `INSERT INTO users (email, password_hash, name, role, email_verified, token_version, created_at, updated_at)
       VALUES ($1, 'x', 'State Target', 'customer', 1, 1, $2, $2) RETURNING id`,
      [`state-${Date.now()}-${Math.random()}@example.com`, Date.now()],
    )
    return result.rows[0].id as number
  }

  it('disables and enables with one bump each, and treats retries as no-ops', async () => {
    let id = await createUser()
    try {
      assert.equal(await setUserDisabled(db, { id, disabled: true, now: 1111 }), true)
      let disabled = await pool.query(
        'SELECT disabled_at, updated_at, token_version FROM users WHERE id = $1',
        [id],
      )
      assert.equal(Number(disabled.rows[0]?.disabled_at), 1111)
      assert.equal(Number(disabled.rows[0]?.updated_at), 1111)
      assert.equal(disabled.rows[0]?.token_version, 2)

      assert.equal(await setUserDisabled(db, { id, disabled: true, now: 2222 }), false)
      let retriedDisable = await pool.query(
        'SELECT disabled_at, updated_at, token_version FROM users WHERE id = $1',
        [id],
      )
      assert.equal(Number(retriedDisable.rows[0]?.disabled_at), 1111, 'retry keeps disabled_at')
      assert.equal(Number(retriedDisable.rows[0]?.updated_at), 1111, 'retry keeps updated_at')
      assert.equal(retriedDisable.rows[0]?.token_version, 2, 'retry must not bump token_version')

      assert.equal(await setUserDisabled(db, { id, disabled: false, now: 3333 }), true)
      let enabled = await pool.query(
        'SELECT disabled_at, updated_at, token_version FROM users WHERE id = $1',
        [id],
      )
      assert.equal(enabled.rows[0]?.disabled_at, null)
      assert.equal(Number(enabled.rows[0]?.updated_at), 3333)
      assert.equal(enabled.rows[0]?.token_version, 3, 'unlock invalidates old credentials')

      assert.equal(await setUserDisabled(db, { id, disabled: false, now: 4444 }), false)
      let retriedEnable = await pool.query(
        'SELECT disabled_at, updated_at, token_version FROM users WHERE id = $1',
        [id],
      )
      assert.equal(retriedEnable.rows[0]?.disabled_at, null)
      assert.equal(Number(retriedEnable.rows[0]?.updated_at), 3333)
      assert.equal(retriedEnable.rows[0]?.token_version, 3)
    } finally {
      await pool.query('DELETE FROM users WHERE id = $1', [id])
    }
  })

  it('returns false for an unknown user', async () => {
    assert.equal(await setUserDisabled(db, { id: 9999999, disabled: true }), false)
    assert.equal(await setUserDisabled(db, { id: 9999999, disabled: false }), false)
  })

  it('rolls back with the caller transaction', async () => {
    let id = await createUser()
    try {
      await assert.rejects(
        db.transaction(async (tx) => {
          await setUserDisabled(tx, { id, disabled: true, now: 1111 })
          throw new Error('rollback probe')
        }),
        /rollback probe/,
      )

      let row = await pool.query(
        'SELECT disabled_at, updated_at, token_version FROM users WHERE id = $1',
        [id],
      )
      assert.equal(row.rows[0]?.disabled_at, null, 'the state change must roll back')
      assert.equal(row.rows[0]?.token_version, 1, 'the token bump must roll back')
    } finally {
      await pool.query('DELETE FROM users WHERE id = $1', [id])
    }
  })
})
