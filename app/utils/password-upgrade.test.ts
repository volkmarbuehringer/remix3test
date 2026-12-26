import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import type { Database } from 'remix/data-table'

import { hashPassword, verifyPassword } from './password-hash.ts'
import { upgradePasswordHash } from './password-upgrade.ts'
import { LEGACY_PASSWORD, LEGACY_PASSWORD_HASH } from '../../test/legacy-password.ts'

function fakeDatabase(updateMany: Database['updateMany']): Database {
  return { updateMany } as unknown as Database
}

describe('upgradePasswordHash', () => {
  it('rewrites a hash minted at a weaker work factor', async () => {
    let written: Record<string, unknown> | undefined
    let db = fakeDatabase(async (_table, changes) => {
      written = changes as Record<string, unknown>
      return { affectedRows: 1 }
    })

    await upgradePasswordHash(db, { id: 7, password_hash: LEGACY_PASSWORD_HASH }, LEGACY_PASSWORD)

    assert.ok(written, 'the upgrade must reach the database')
    assert.match(String(written!.password_hash), /^pbkdf2_sha256\$600000\$/)

    let upgraded = String(written!.password_hash)
    assert.ok(
      await verifyPassword(LEGACY_PASSWORD, upgraded),
      'the rewritten hash must still verify the password',
    )
  })

  it('does nothing when the stored hash is current', async () => {
    let calls = 0
    let db = fakeDatabase(async () => {
      calls++
      return { affectedRows: 1 }
    })

    await upgradePasswordHash(db, { id: 7, password_hash: await hashPassword('x') }, 'x')

    assert.equal(calls, 0, 'a current hash must not be rewritten on every login')
  })

  it('only upgrades the verified hash so a concurrent password change survives', async () => {
    let where: Record<string, unknown> | undefined
    let db = fakeDatabase(async (_table, _changes, options) => {
      where = (options as { where?: Record<string, unknown> } | undefined)?.where
      return { affectedRows: 0 }
    })

    await upgradePasswordHash(db, { id: 7, password_hash: LEGACY_PASSWORD_HASH }, LEGACY_PASSWORD)

    assert.deepEqual(where, { id: 7, password_hash: LEGACY_PASSWORD_HASH })
  })

  it('never fails the login when the write throws', async () => {
    let errors: string[] = []
    let original = console.error
    console.error = (...args: unknown[]) => {
      errors.push(args.map(String).join(' '))
    }
    let db = fakeDatabase(async () => {
      throw new Error('database is down')
    })

    try {
      await upgradePasswordHash(db, { id: 7, password_hash: LEGACY_PASSWORD_HASH }, LEGACY_PASSWORD)
    } finally {
      console.error = original
    }

    assert.equal(errors.length, 1, 'the failure is logged, not swallowed')
    assert.ok(errors[0]!.includes('auth.password_rehash_failed'))
    assert.ok(errors[0]!.includes('database is down'))
  })
})
