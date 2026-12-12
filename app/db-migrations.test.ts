import * as fs from 'node:fs'
import * as path from 'node:path'

import { loadConfig } from 'remix/cli'
import { loadMigrations } from 'remix/data-table/migrations/node'
import { before, describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { db, initializeAppDatabase, migrationsJournalTable } from './db.ts'
import { hashToken } from './utils/api-token.ts'
import { isUniqueViolation } from './utils/db-errors.ts'

const MIGRATIONS_DIR = path.join(import.meta.dirname, '../db/migrations')

// ---------------------------------------------------------------------------
// The app adopts the remix/data-table migration runner with a single idempotent
// baseline. These tests pin the journal wiring: every file in db/migrations is
// applied under the app-owned journal table, and the baseline created the core
// tables. A stale `data_table_migrations` row from the pre-2026-08 runner must
// never be consulted again (the app used a distinct journal for that reason).
// ---------------------------------------------------------------------------

describe('app database migrations', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('journals every migration in db/migrations as applied', async () => {
    let migrations = await loadMigrations(MIGRATIONS_DIR)
    assert.ok(migrations.length >= 1, 'at least the baseline migration should exist')

    let status = await db.migrationStatus(migrations, {
      journalTable: migrationsJournalTable,
    })

    assert.equal(status.length, migrations.length, 'every migration should be reported')
    assert.ok(
      status.every((entry) => entry.status === 'applied'),
      'every migration should be applied',
    )
  })

  it('creates the core tables from the baseline', async () => {
    assert.equal(await db.hasTable({ name: 'users' }), true, 'users should exist')
    assert.equal(await db.hasTable({ name: 'appointments' }), true, 'appointments should exist')
    assert.equal(
      await db.hasTable({ name: 'webhook_requests' }),
      true,
      'webhook_requests should exist',
    )
  })

  it('ignores an orphaned legacy data_table_migrations journal', async () => {
    assert.equal(migrationsJournalTable, 'app_migrations')

    // Simulate the old runner's journal: a table with a row whose migration
    // file no longer exists. The new runner must not consult it at all.
    await db.executeScript(`
      CREATE TABLE IF NOT EXISTS data_table_migrations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL,
        batch INTEGER NOT NULL,
        applied_at BIGINT NOT NULL
      );
      INSERT INTO data_table_migrations (id, name, checksum, batch, applied_at)
      VALUES ('20260101000000_removed', 'removed', 'legacy', 1, 0)
      ON CONFLICT (id) DO NOTHING;
    `)

    try {
      await initializeAppDatabase()

      let migrations = await loadMigrations(MIGRATIONS_DIR)
      let status = await db.migrationStatus(migrations, {
        journalTable: migrationsJournalTable,
      })
      assert.ok(
        status.every((entry) => entry.status === 'applied'),
        'the app journal should stay applied despite the legacy orphan',
      )
    } finally {
      await db.executeScript('DROP TABLE IF EXISTS data_table_migrations')
    }
  })

  it('keeps remix.json pointed at the same journal and migration directory', async () => {
    let config = await loadConfig(path.join(import.meta.dirname, '..'))

    assert.equal(
      config.db?.migrations?.journalTable,
      migrationsJournalTable,
      'the CLI journal and the boot journal must match',
    )
    assert.equal(
      path.resolve(import.meta.dirname, '..', config.db?.migrations?.directory ?? ''),
      MIGRATIONS_DIR,
      'the CLI migration directory and the boot directory must match',
    )
  })

  // -------------------------------------------------------------------------
  // Data-repair migrations
  //
  // The repair migration runs unattended at boot, and a fresh test database has
  // no rows for it to touch, so nothing else exercises its SQL. Run the actual
  // up.sql body against seeded poison rows and roll the whole thing back:
  // committing would leak fixtures (and the scan touches every double-encoded
  // row, including rows another test worker owns).
  // -------------------------------------------------------------------------

  it('repairs double-encoded json rows and skips unreadable text', async () => {
    let upSql = fs.readFileSync(
      path.join(MIGRATIONS_DIR, '20261119120000_unwrap_double_encoded_json', 'up.sql'),
      'utf8',
    )
    let stamp = 1_700_000_000_000
    let prefix = `test-repair-migration-${Date.now()}`
    let encodedList = '[{"id":"a","label":"Repair me"}]'

    class Rollback extends Error {}

    try {
      await db.transaction(async (tx) => {
        await tx.exec(
          `INSERT INTO lists (description, list, created_at, updated_at)
           VALUES
             ($1, to_jsonb($4::text), $5, $5),
             ($2, to_jsonb('[not json'::text), $5, $5),
             ($3, '{"nope":true}'::jsonb, $5, $5)`,
          [`${prefix}-encoded`, `${prefix}-broken`, `${prefix}-object`, encodedList, stamp],
        )

        let resource = (
          (await tx.exec(
            `INSERT INTO resources (name, description, created_at, updated_at)
             VALUES ($1, 'repair migration test', $2, $2)
             RETURNING id`,
            [`${prefix}-resource`, stamp],
          )) as { rows: Array<{ id: number }> }
        ).rows[0]!
        let config = (
          (await tx.exec(
            `INSERT INTO offering_configs (resource_id, rules, created_at, updated_at)
             VALUES ($1, to_jsonb($2::text), $3, $3)
             RETURNING id`,
            [resource.id, '{"maxBookings":3}', stamp],
          )) as { rows: Array<{ id: number }> }
        ).rows[0]!

        await tx.executeScript(upSql)

        let repaired = (
          (await tx.exec(
            `SELECT description, jsonb_typeof(list) AS type, list, created_at, updated_at
             FROM lists WHERE description LIKE $1`,
            [`${prefix}%`],
          )) as { rows: Array<Record<string, unknown>> }
        ).rows
        let byDescription = new Map(repaired.map((row) => [String(row.description), row]))

        let encoded = byDescription.get(`${prefix}-encoded`)!
        assert.equal(encoded?.type, 'array', 'a JSONB string containing an array must be unwrapped')
        assert.deepEqual(encoded?.list, [{ id: 'a', label: 'Repair me' }])
        assert.equal(Number(encoded?.created_at), stamp, 'created_at must not change')
        assert.equal(Number(encoded?.updated_at), stamp, 'updated_at must not change')

        let broken = byDescription.get(`${prefix}-broken`)!
        assert.equal(broken?.type, 'string', 'unparseable text must be left alone')
        assert.equal(broken?.list, '[not json')

        let untouched = byDescription.get(`${prefix}-object`)!
        assert.equal(untouched?.type, 'object', 'an already-object payload must not change')

        let configs = (
          (await tx.exec(
            `SELECT jsonb_typeof(rules) AS type, rules FROM offering_configs WHERE id = $1`,
            [config.id],
          )) as { rows: Array<{ type: string; rules: unknown }> }
        ).rows
        assert.equal(configs[0]?.type, 'object', 'a JSONB string containing an object is unwrapped')
        assert.deepEqual(configs[0]?.rules, { maxBookings: 3 })

        // Boot retries after a failed deploy must be safe: a second run neither
        // changes the repaired value nor its timestamps, and only warns on the
        // unreadable row.
        await tx.executeScript(upSql)
        let rerun = (
          (await tx.exec(
            `SELECT jsonb_typeof(list) AS type, list, updated_at
             FROM lists WHERE description = $1`,
            [`${prefix}-encoded`],
          )) as { rows: Array<Record<string, unknown>> }
        ).rows[0]!
        assert.equal(rerun?.type, 'array')
        assert.deepEqual(rerun?.list, [{ id: 'a', label: 'Repair me' }])
        assert.equal(Number(rerun?.updated_at), stamp)

        throw new Rollback()
      })
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
  })

  it('hashes plaintext verification/reset tokens and skips already-hashed ones (M1)', async () => {
    let upSql = fs.readFileSync(
      path.join(MIGRATIONS_DIR, '20261119130000_hash_auth_tokens', 'up.sql'),
      'utf8',
    )
    let prefix = `test-hash-migration-${Date.now()}`
    let rawVerify = 'raw-verify-token-' + Date.now()
    let rawReset = 'raw-reset-token-' + Date.now()
    let alreadyHashed = hashToken('already-hashed-' + Date.now())

    class Rollback extends Error {}

    try {
      await db.transaction(async (tx) => {
        await tx.exec(
          `INSERT INTO users (email, password_hash, name, role, email_verified, created_at, verification_token, password_reset_token)
           VALUES
             ($1, 'x', 'Hash Migration A', 'customer', 1, $4, $5, $6),
             ($2, 'x', 'Hash Migration B', 'customer', 1, $4, $7, NULL),
             ($3, 'x', 'Hash Migration C', 'customer', 1, $4, NULL, NULL)`,
          [
            `${prefix}-a`,
            `${prefix}-b`,
            `${prefix}-c`,
            Date.now(),
            rawVerify,
            rawReset,
            alreadyHashed,
          ],
        )

        await tx.executeScript(upSql)

        let a = (
          (await tx.exec(
            'SELECT verification_token, password_reset_token FROM users WHERE email = $1',
            [`${prefix}-a`],
          )) as { rows: Array<{ verification_token: string; password_reset_token: string }> }
        ).rows[0]!
        assert.equal(a.verification_token, hashToken(rawVerify), 'raw verify token must be hashed')
        assert.equal(a.password_reset_token, hashToken(rawReset), 'raw reset token must be hashed')

        let b = (
          (await tx.exec('SELECT verification_token FROM users WHERE email = $1', [
            `${prefix}-b`,
          ])) as {
            rows: Array<{ verification_token: string }>
          }
        ).rows[0]!
        assert.equal(
          b.verification_token,
          alreadyHashed,
          'an already-hashed value must not be re-hashed',
        )

        let c = (
          (await tx.exec(
            'SELECT verification_token, password_reset_token FROM users WHERE email = $1',
            [`${prefix}-c`],
          )) as {
            rows: Array<{ verification_token: string | null; password_reset_token: string | null }>
          }
        ).rows[0]!
        assert.equal(c.verification_token, null, 'NULL tokens stay NULL')
        assert.equal(c.password_reset_token, null, 'NULL tokens stay NULL')

        // A boot retry must be idempotent: the 64-hex guard prevents double-hashing.
        await tx.executeScript(upSql)
        let rerun = (
          (await tx.exec(
            'SELECT verification_token, password_reset_token FROM users WHERE email = $1',
            [`${prefix}-a`],
          )) as { rows: Array<{ verification_token: string; password_reset_token: string }> }
        ).rows[0]!
        assert.equal(rerun.verification_token, hashToken(rawVerify))
        assert.equal(rerun.password_reset_token, hashToken(rawReset))

        throw new Rollback()
      })
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
  })

  // -------------------------------------------------------------------------
  // WP3 (2026-12-12 architecture re-review): webhook delivery-id idempotency
  // and the whitelisted-sort indexes. Index existence alone is not proof the
  // planner can use them, so the sort test also EXPLAINs the grid queries with
  // seq scans disabled inside a rolled-back transaction.
  // -------------------------------------------------------------------------

  it('enforces unique webhook delivery ids while allowing NULL duplicates', async () => {
    let deliveryId = `test-migration-delivery-${Date.now()}`
    class Rollback extends Error {}

    try {
      await db.transaction(async (tx) => {
        await tx.exec(
          `INSERT INTO webhook_requests (payload, headers, source_ip, created_at, delivery_id)
           VALUES ('{}'::jsonb, '{}'::jsonb, 'test-migration', $1, $2)`,
          [Date.now(), deliveryId],
        )

        // The index is partial: rows without a delivery id (legacy senders,
        // admin composer) must not collide with each other. Run this before the
        // intentional conflict below, which aborts the Postgres transaction.
        await tx.exec(
          `INSERT INTO webhook_requests (payload, headers, source_ip, created_at)
           VALUES ('{}'::jsonb, '{}'::jsonb, 'test-migration', $1),
                  ('{}'::jsonb, '{}'::jsonb, 'test-migration', $1)`,
          [Date.now()],
        )

        // Last statement: the unique violation aborts the transaction, which is
        // fine because we roll the whole thing back immediately after.
        await assert.rejects(
          () =>
            tx.exec(
              `INSERT INTO webhook_requests (payload, headers, source_ip, created_at, delivery_id)
               VALUES ('{}'::jsonb, '{}'::jsonb, 'test-migration', $1, $2)`,
              [Date.now(), deliveryId],
            ),
          (error: unknown) => isUniqueViolation(error),
          'a repeated delivery id must violate the unique index',
        )

        throw new Rollback()
      })
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
  })

  it('creates usable indexes for every whitelisted admin grid sort', async () => {
    // users.email is excluded: its UNIQUE constraint already provides a btree.
    let indexes = [
      'users_name_idx',
      'users_role_idx',
      'users_created_at_idx',
      'users_disabled_at_idx',
      'uploads_filename_idx',
      'uploads_mime_type_idx',
      'uploads_size_idx',
      'webhook_requests_hermes_status_idx',
    ]
    for (let name of indexes) {
      let result = (await db.exec(`SELECT to_regclass($1) AS oid`, [name])) as {
        rows: Array<{ oid: string | null }>
      }
      assert.ok(result.rows[0]?.oid != null, `index ${name} must exist`)
    }

    class Rollback extends Error {}
    try {
      await db.transaction(async (tx) => {
        // Force the planner off seq scans so the EXPLAIN proves the new index
        // is usable for the grid's ORDER BY, not merely present.
        await tx.exec('SET LOCAL enable_seqscan = off')
        let plans: Array<[string, string]> = [
          ['SELECT id FROM users ORDER BY name LIMIT 15', 'users_name_idx'],
          ['SELECT id FROM users ORDER BY created_at DESC LIMIT 15', 'users_created_at_idx'],
          ['SELECT id FROM uploads ORDER BY size DESC LIMIT 15', 'uploads_size_idx'],
          [
            'SELECT id FROM webhook_requests ORDER BY hermes_status LIMIT 15',
            'webhook_requests_hermes_status_idx',
          ],
        ]
        for (let [query, indexName] of plans) {
          let explain = (await tx.exec(`EXPLAIN ${query}`)) as {
            rows: Array<{ 'QUERY PLAN': string }>
          }
          let plan = explain.rows.map((row) => row['QUERY PLAN']).join('\n')
          assert.ok(plan.includes(indexName), `plan for "${query}" must use ${indexName}:\n${plan}`)
        }
        throw new Rollback()
      })
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
  })
})
