import { describe, it, before, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { db, initializeAppDatabase } from '../db.ts'
import { pool } from '../../test/pool.ts'
import {
  countOfferingConfigs,
  listOfferingConfigs,
  getOfferingConfig,
  listOfferingConfigResources,
} from './offering-configs-queries.ts'
import { getConfig, upsertConfig } from './offering-configs.ts'

describe('offering-configs-queries', () => {
  let testResourceId: number

  before(async () => {
    await initializeAppDatabase()
    let resourceResult = await pool.query('SELECT id, name FROM resources LIMIT 1')
    testResourceId = resourceResult.rows[0].id
  })

  afterEach(async () => {
    await pool.query('DELETE FROM offering_configs WHERE resource_id = $1 AND resource_id > 100', [
      testResourceId,
    ])
  })

  it('listOfferingConfigResources returns resource options', async () => {
    let rows = await listOfferingConfigResources(db)
    assert.ok(rows.length >= 1)
    assert.ok(rows.some((r) => r.id === testResourceId))
  })

  it('countOfferingConfigs returns total count', async () => {
    let count = await countOfferingConfigs(db, {})
    assert.ok(typeof count === 'number')
    assert.ok(count >= 0)
  })

  it('getOfferingConfig returns row for existing id', async () => {
    let configResult = await pool.query('SELECT id FROM offering_configs WHERE resource_id = $1', [
      testResourceId,
    ])
    if (configResult.rows.length > 0) {
      let configId = configResult.rows[0].id
      let row = await getOfferingConfig(db, configId)
      assert.ok(row !== undefined)
      assert.equal(row!.resource_id, testResourceId)
      assert.ok(typeof row!.rules === 'object')
      // The edit row loads its resource through `db.find(..., { with })`; the
      // joined name/description must come from that relation, not a fixture.
      let resource = await pool.query('SELECT name, description FROM resources WHERE id = $1', [
        testResourceId,
      ])
      assert.equal(row!.resource_name, resource.rows[0].name)
      assert.equal(row!.resource_description, resource.rows[0].description)
    }
  })

  it('getOfferingConfig returns undefined for nonexistent id', async () => {
    let row = await getOfferingConfig(db, -1)
    assert.equal(row, undefined)
  })

  it('listOfferingConfigs returns rows', async () => {
    let rows = await listOfferingConfigs(db, {
      offset: 0,
      pageSize: 100,
      column: 'id',
      direction: 'asc',
    })
    assert.ok(rows.length >= 1)
    assert.ok(typeof rows[0]!.rules === 'object')
    assert.ok(typeof rows[0]!.id === 'number')
  })

  it('listOfferingConfigs returns empty for id < 0', async () => {
    let rows = await listOfferingConfigs(db, {
      offset: 0,
      pageSize: 100,
      column: 'id',
      direction: 'asc',
      filter: 'NONEXISTENT_RESOURCE_NAME_ZZZZ',
    })
    assert.equal(rows.length, 0)
  })

  it('hides tombstones from the grid, lookups, and resource options while allowing a replacement', async () => {
    let suffix = `tombstone-${Date.now()}`
    let now = Date.now()
    let resource = await pool.query(
      'INSERT INTO resources (name, description, created_at, updated_at) VALUES ($1, $2, $3, $3) RETURNING id',
      [`OC ${suffix}`, `Beschreibung ${suffix}`, now],
    )
    let resourceId = resource.rows[0].id as number
    let tombstone = await pool.query(
      `INSERT INTO offering_configs (resource_id, rules, created_at, updated_at, deleted_at)
       VALUES ($1, $2::jsonb, $3, $3, $3) RETURNING id`,
      [resourceId, JSON.stringify({ monday: [480, 1020] }), now],
    )
    let tombstoneId = tombstone.rows[0].id as number

    try {
      let row = await getOfferingConfig(db, tombstoneId)
      assert.equal(row, undefined, 'the edit lookup hides the tombstone')
      let rows = await listOfferingConfigs(db, {
        offset: 0,
        pageSize: 100,
        column: 'id',
        direction: 'asc',
        filter: suffix,
      })
      assert.equal(rows.length, 0, 'the grid hides the tombstone')
      let count = await countOfferingConfigs(db, { filter: suffix })
      assert.equal(count, 0, 'the count hides the tombstone')
      let options = await listOfferingConfigResources(db)
      let option = options.find((o) => o.id === resourceId)
      assert.equal(option?.has_config, false, 'a tombstone does not mark the resource configured')

      await upsertConfig(db, resourceId, { tuesday: [540, 1020] })
      let activeRow = await getConfig(db, resourceId)
      assert.ok(activeRow, 'a replacement config may be created while the tombstone exists')
      assert.notEqual(Number(activeRow!.id), tombstoneId, 'the replacement is a new row')
      let activeRows = await listOfferingConfigs(db, {
        offset: 0,
        pageSize: 100,
        column: 'id',
        direction: 'asc',
        filter: suffix,
      })
      assert.equal(activeRows.length, 1, 'only the active replacement is listed')
      assert.equal(activeRows[0]!.resource_id, resourceId)
    } finally {
      await pool.query('DELETE FROM offering_configs WHERE resource_id = $1', [resourceId])
      await pool.query('DELETE FROM resources WHERE id = $1', [resourceId])
    }
  })
})
