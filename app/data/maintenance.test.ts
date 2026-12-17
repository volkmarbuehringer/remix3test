import { describe, it, before, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { db, initializeAppDatabase } from '../db.ts'
import { pool } from '../../test/pool.ts'
import {
  deleteExpiredBatched,
  deleteExpiredChatRuns,
  deleteExpiredWebhookRequests,
  deleteExpiredAuditLogs,
  deleteExpiredSecurityEvents,
  deleteExpiredUploads,
  deleteAbandonedUnclaimedUploads,
  deleteAbandonedUnclaimedUploadFileRows,
} from './maintenance.ts'

const HOUR_MS = 60 * 60 * 1000

describe('maintenance', () => {
  let userId: number

  before(async () => {
    await initializeAppDatabase()
    let result = await pool.query("SELECT id FROM users WHERE email = 'admin@newapp.com'")
    userId = result.rows[0].id
  })

  afterEach(async () => {
    await pool.query("DELETE FROM chat_runs WHERE run_id LIKE 'test-maint-%'")
    await pool.query("DELETE FROM webhook_requests WHERE source_ip = 'test-maintenance'")
    await pool.query("DELETE FROM audit_logs WHERE action_type = 'test-maintenance'")
    await pool.query("DELETE FROM security_events WHERE event_type = 'test-maintenance'")
    await pool.query("DELETE FROM uploads WHERE filename LIKE 'test-maint-%'")
    await pool.query("DELETE FROM upload_files WHERE filename LIKE 'test-maint-%'")
  })

  it('deleteExpiredChatRuns deletes rows older than the TTL and keeps fresh rows', async () => {
    await pool.query(
      `INSERT INTO chat_runs (run_id, user_id, thread_id, created_at)
       VALUES ('test-maint-old', $1, 'test-maint-thread-old', $2),
              ('test-maint-new', $1, 'test-maint-thread-new', $3)`,
      [userId, Date.now() - 48 * HOUR_MS, Date.now()],
    )
    let deleted = await deleteExpiredChatRuns(db, 24 * HOUR_MS)
    assert.ok(deleted >= 1)
    let remaining = await pool.query(
      "SELECT run_id FROM chat_runs WHERE run_id LIKE 'test-maint-%'",
    )
    assert.deepEqual(
      remaining.rows.map((r: { run_id: string }) => r.run_id),
      ['test-maint-new'],
    )
  })

  it('deleteExpiredWebhookRequests deletes rows older than the retention window', async () => {
    await pool.query(
      `INSERT INTO webhook_requests (payload, headers, source_ip, created_at)
       VALUES ('{}'::jsonb, '{}'::jsonb, 'test-maintenance', $1)`,
      [Date.now() - 31 * 24 * HOUR_MS],
    )
    let deleted = await deleteExpiredWebhookRequests(db, 30 * 24 * HOUR_MS)
    assert.ok(deleted >= 1)
    let remaining = await pool.query(
      "SELECT id FROM webhook_requests WHERE source_ip = 'test-maintenance'",
    )
    assert.equal(remaining.rows.length, 0)
  })

  it('deleteExpiredAuditLogs deletes rows older than the retention window', async () => {
    await pool.query(
      `INSERT INTO audit_logs (admin_user_id, admin_email, action_type, target_type, created_at)
       VALUES ($1, 'test-maint@example.com', 'test-maintenance', 'test', $2)`,
      [userId, Date.now() - 91 * 24 * HOUR_MS],
    )
    let deleted = await deleteExpiredAuditLogs(db, 90 * 24 * HOUR_MS)
    assert.ok(deleted >= 1)
    let remaining = await pool.query(
      "SELECT id FROM audit_logs WHERE action_type = 'test-maintenance'",
    )
    assert.equal(remaining.rows.length, 0)
  })

  it('deleteExpiredSecurityEvents deletes rows older than the retention window', async () => {
    await pool.query(
      `INSERT INTO security_events (event_type, email, created_at)
       VALUES ('test-maintenance', 'test-maint@example.com', $1),
              ('test-maintenance', 'test-maint@example.com', $2)`,
      [Date.now() - 91 * 24 * HOUR_MS, Date.now()],
    )
    let deleted = await deleteExpiredSecurityEvents(db, 90 * 24 * HOUR_MS)
    assert.ok(deleted >= 1)
    let remaining = await pool.query(
      "SELECT id FROM security_events WHERE event_type = 'test-maintenance'",
    )
    assert.equal(remaining.rows.length, 1, 'only the expired event is removed; the fresh one stays')
  })

  it('deleteExpiredUploads deletes rows older than the retention window', async () => {
    await pool.query(
      `INSERT INTO uploads (filename, mime_type, data, size, created_at)
       VALUES ('test-maint-old.txt', 'text/plain', 'x', 1, $1)`,
      [Date.now() - 91 * 24 * HOUR_MS],
    )
    let deleted = await deleteExpiredUploads(db, 90 * 24 * HOUR_MS)
    assert.ok(deleted >= 1)
    let remaining = await pool.query("SELECT id FROM uploads WHERE filename LIKE 'test-maint-%'")
    assert.equal(remaining.rows.length, 0)
  })

  it('deleteAbandonedUnclaimedUploads removes only old ownerless rows', async () => {
    let now = Date.now()
    await pool.query(
      `INSERT INTO uploads (filename, mime_type, data, size, uploaded_by, created_at)
       VALUES ('test-maint-unclaimed-old.txt', 'text/plain', 'x', 1, NULL, $1),
              ('test-maint-unclaimed-new.txt', 'text/plain', 'x', 1, NULL, $2),
              ('test-maint-owned-old.txt', 'text/plain', 'x', 1, $3, $1)`,
      [now - 2 * HOUR_MS, now, userId],
    )
    let deleted = await deleteAbandonedUnclaimedUploads(db, HOUR_MS)
    assert.ok(deleted >= 1)
    let remaining = await pool.query(
      "SELECT filename FROM uploads WHERE filename LIKE 'test-maint-%' ORDER BY filename",
    )
    assert.deepEqual(
      remaining.rows.map((r: { filename: string }) => r.filename),
      ['test-maint-owned-old.txt', 'test-maint-unclaimed-new.txt'],
    )
  })

  it('deleteAbandonedUnclaimedUploadFileRows removes old ownerless index rows', async () => {
    let now = Date.now()
    await pool.query(
      `INSERT INTO upload_files (storage_key, filename, mime_type, size, uploaded_by, created_at)
       VALUES ('test-maint-file-old-key', 'test-maint-file-old.png', 'image/png', 1, NULL, $1),
              ('test-maint-file-new-key', 'test-maint-file-new.png', 'image/png', 1, NULL, $2),
              ('test-maint-file-owned-key', 'test-maint-file-owned.png', 'image/png', 1, $3, $1)`,
      [now - 2 * HOUR_MS, now, userId],
    )
    let deleted = await deleteAbandonedUnclaimedUploadFileRows(db, HOUR_MS)
    assert.ok(deleted >= 1)
    let remaining = await pool.query(
      "SELECT filename FROM upload_files WHERE filename LIKE 'test-maint-%' ORDER BY filename",
    )
    assert.deepEqual(
      remaining.rows.map((r: { filename: string }) => r.filename),
      ['test-maint-file-new.png', 'test-maint-file-owned.png'],
    )
  })

  it('deleteExpiredBatched drains across multiple small batches', async () => {
    let now = Date.now()
    let runIds = [
      'test-maint-b1',
      'test-maint-b2',
      'test-maint-b3',
      'test-maint-b4',
      'test-maint-b5',
    ]
    await pool.query(
      `INSERT INTO chat_runs (run_id, user_id, thread_id, created_at)
       VALUES ${runIds.map((_, i) => `('test-maint-b${i + 1}', $1, $2, ${now - 48 * HOUR_MS})`).join(', ')}`,
      [userId, 'test-maint-batch-thread'],
    )

    // batchSize 2 with a 5-row backlog forces three statements: two full
    // batches plus one short closing batch (the old single-statement sweep
    // never exercised a second iteration).
    let deleted = await deleteExpiredBatched(db, 'chat_runs', 'run_id', now - HOUR_MS, 2)
    assert.equal(deleted, 5, 'every expired row must be counted exactly once')

    let remaining = await pool.query(
      "SELECT run_id FROM chat_runs WHERE run_id LIKE 'test-maint-b%'",
    )
    assert.equal(remaining.rows.length, 0, 'no expired row may survive a full sweep')
  })

  it('deleteExpiredBatched stops at a short first batch', async () => {
    await pool.query(
      `INSERT INTO chat_runs (run_id, user_id, thread_id, created_at)
       VALUES ('test-maint-solo', $1, 'test-maint-solo-thread', $2)`,
      [userId, Date.now() - 48 * HOUR_MS],
    )
    // batchSize far above the row count: one statement, no second iteration.
    let deleted = await deleteExpiredBatched(db, 'chat_runs', 'run_id', Date.now() - HOUR_MS, 100)
    assert.equal(deleted, 1)
  })
})
