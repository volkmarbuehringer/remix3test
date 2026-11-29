import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { db } from '../db.ts'
import { seed, shouldSeedDemoData } from './seed.ts'

async function demoUserCount(): Promise<number> {
  let result = await db.exec(
    `SELECT count(*)::int AS count FROM users
     WHERE email IN ('admin@newapp.com', 'user@newapp.com')`,
  )
  return Number((result.rows?.[0] as { count: unknown } | undefined)?.count ?? 0)
}

describe('seed gating', () => {
  it('always enables demo rows outside production', () => {
    assert.equal(shouldSeedDemoData('development', undefined), true)
    assert.equal(shouldSeedDemoData('test', '0'), true)
    assert.equal(shouldSeedDemoData(undefined, undefined), true)
  })

  it('requires an explicit flag in production', () => {
    assert.equal(shouldSeedDemoData('production', undefined), false)
    assert.equal(shouldSeedDemoData('production', '0'), false)
    assert.equal(shouldSeedDemoData('production', 'false'), false)
    for (let flag of ['1', 'true', 'yes', 'on', ' TRUE ']) {
      assert.equal(shouldSeedDemoData('production', flag), true, `flag ${flag}`)
    }
  })
})

describe('seed idempotency', () => {
  it('leaves the bootstrap users unchanged on repeated runs', async () => {
    let before = await demoUserCount()
    await seed(db)
    await seed(db, { demoData: false })
    assert.equal(await demoUserCount(), before, 'repeat seeding must not duplicate users')
    assert.ok(before >= 1, 'the test database must have been seeded by global setup')
  })
})
