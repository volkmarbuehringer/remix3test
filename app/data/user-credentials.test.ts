import { afterEach, before, describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { db, initializeAppDatabase } from '../db.ts'
import { pool } from '../../test/pool.ts'
import { setUserPassword } from './user-credentials.ts'

describe('setUserPassword credential policy', () => {
  let createdUserIds: number[] = []

  before(async () => {
    await initializeAppDatabase()
  })

  afterEach(async () => {
    for (let id of createdUserIds) {
      await pool.query('DELETE FROM api_tokens WHERE user_id = $1', [id])
      await pool.query('DELETE FROM users WHERE id = $1', [id])
    }
    createdUserIds = []
  })

  async function createUser(options: {
    tokenVersion: number
    resetToken: string
  }): Promise<number> {
    let email = `cred-${Date.now()}-${Math.random()}@example.com`
    let now = Date.now()
    let result = await pool.query(
      `INSERT INTO users
         (email, password_hash, name, role, email_verified, token_version, created_at,
          updated_at, password_reset_token, password_reset_expires)
       VALUES ($1, 'old-hash', 'Credential Test', 'customer', 1, $2, $3, $3, $4, $5)
       RETURNING id`,
      [email, options.tokenVersion, now, options.resetToken, now + 3_600_000],
    )
    let id = result.rows[0].id as number
    createdUserIds.push(id)
    return id
  }

  async function insertApiToken(userId: number): Promise<void> {
    await pool.query(
      `INSERT INTO api_tokens (user_id, token_hash, created_at, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [
        userId,
        `cred-token-${userId}-${Date.now()}-${Math.random()}`,
        Date.now(),
        Date.now() + 86_400_000,
      ],
    )
  }

  it('rotates the password, bumps token_version, clears reset state, and wipes API tokens', async () => {
    let id = await createUser({ tokenVersion: 3, resetToken: 'reset-token-hash' })
    await insertApiToken(id)
    let now = 1_800_000_000_000

    let result = await setUserPassword(db, { id, passwordHash: 'new-hash', now })
    assert.equal(result.updated, true)
    if (!result.updated) throw new Error('expected the user to exist')
    assert.equal(result.tokenVersion, 4)

    let rows = await pool.query(
      `SELECT password_hash, token_version, password_reset_token, password_reset_expires, updated_at
       FROM users WHERE id = $1`,
      [id],
    )
    assert.equal(rows.rows[0].password_hash, 'new-hash')
    assert.equal(rows.rows[0].token_version, 4)
    assert.equal(rows.rows[0].password_reset_token, null)
    assert.equal(rows.rows[0].password_reset_expires, null)
    assert.equal(Number(rows.rows[0].updated_at), now)

    let tokens = await pool.query(
      'SELECT count(*)::int AS count FROM api_tokens WHERE user_id = $1',
      [id],
    )
    assert.equal(tokens.rows[0].count, 0)
  })

  it('can leave token_version to a caller-owned transition but still clears reset state and tokens', async () => {
    let id = await createUser({ tokenVersion: 5, resetToken: 'reset-token-hash' })
    await insertApiToken(id)

    let result = await setUserPassword(db, {
      id,
      passwordHash: 'combined-hash',
      bumpTokenVersion: false,
    })
    assert.equal(result.updated, true)
    if (!result.updated) throw new Error('expected the user to exist')
    assert.equal(result.tokenVersion, 5)

    let rows = await pool.query(
      `SELECT password_hash, token_version, password_reset_token, password_reset_expires
       FROM users WHERE id = $1`,
      [id],
    )
    assert.equal(rows.rows[0].password_hash, 'combined-hash')
    assert.equal(rows.rows[0].token_version, 5)
    assert.equal(rows.rows[0].password_reset_token, null)
    assert.equal(rows.rows[0].password_reset_expires, null)

    let tokens = await pool.query(
      'SELECT count(*)::int AS count FROM api_tokens WHERE user_id = $1',
      [id],
    )
    assert.equal(tokens.rows[0].count, 0)
  })

  it('reports a missing user without touching tokens', async () => {
    let result = await setUserPassword(db, { id: -1, passwordHash: 'unused' })
    assert.equal(result.updated, false)
  })
})
