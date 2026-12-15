import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'

import { db, initializeAppDatabase } from '../db.ts'
import { decodeInt8Fields } from '../utils/schema-utils.ts'
import { lists, offeringConfigs, resources, users } from './schema.ts'

describe('data-table BIGINT decoding', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('decodeInt8Fields returns a new record without mutating the input', () => {
    let input = { created_at: '1700000000000', name: 'unchanged' }
    let output = decodeInt8Fields(input, 'created_at')
    assert.equal(output.created_at, 1700000000000)
    assert.equal(output.name, 'unchanged')
    assert.equal(input.created_at, '1700000000000', 'the source row must not be mutated')
    assert.ok(output !== input, 'a new record must be returned')
  })

  it('decodes int8 columns to numbers and leaves a null int8 null', async () => {
    let admin = await db.findOne(users, { where: { email: 'admin@newapp.com' } })
    assert.ok(admin, 'seeded admin should exist')
    assert.equal(typeof admin.created_at, 'number', 'created_at must decode to a number')
    assert.equal(typeof admin.updated_at, 'number', 'updated_at must decode to a number')
    assert.equal(typeof admin.token_version, 'number', 'an int4 column must stay a number')
    assert.equal(admin.disabled_at, null, 'a null int8 must stay null')
  })

  it('afterRead leaves projected rows without the JSON column untouched', async () => {
    class Rollback extends Error {}

    try {
      await db.transaction(async (tx) => {
        let now = Date.now()
        let suffix = `${now}-${Math.random()}`
        let resource = await tx.create(
          resources,
          {
            name: `Projection resource ${suffix}`,
            description: `Projection description ${suffix}`,
            capabilities: '',
            created_at: now,
            updated_at: now,
          },
          { returnRow: true },
        )
        let config = await tx.create(
          offeringConfigs,
          {
            resource_id: resource.id,
            rules: { monday: [480, 600] },
            created_at: now,
            updated_at: now,
          },
          { returnRow: true },
        )
        let list = await tx.create(
          lists,
          {
            list: [{ id: 'a', label: 'A' }],
            title: 'Projection list',
            description: `Projection list ${suffix}`,
            created_at: now,
            updated_at: now,
          },
          { returnRow: true },
        )

        let projectedList = await tx
          .query(lists)
          .select('id', 'title')
          .where({ id: list.id })
          .first()
        assert.ok(projectedList)
        assert.equal('list' in projectedList, false, 'lists.afterRead must not add a missing list')
        assert.deepEqual(Object.keys(projectedList).toSorted(), ['id', 'title'])

        let projectedConfig = await tx
          .query(offeringConfigs)
          .select('id', 'resource_id')
          .where({ id: config.id })
          .first()
        assert.ok(projectedConfig)
        assert.equal(
          'rules' in projectedConfig,
          false,
          'offeringConfigs.afterRead must not add missing rules',
        )
        assert.deepEqual(Object.keys(projectedConfig).toSorted(), ['id', 'resource_id'])

        throw new Rollback()
      })
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
  })
})
