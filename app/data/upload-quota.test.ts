import { afterEach, before, describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { db, initializeAppDatabase } from '../db.ts'
import { pool } from '../../test/pool.ts'
import { GLOBAL_UPLOAD_QUOTA_LOCK, lockGlobalUploadQuota } from './upload-quota.ts'
import { insertUploadWithinTotalQuota } from './uploads.ts'
import { insertUploadFileWithinUserQuota } from './upload-files.ts'

const TEST_PREFIX = 'uplquota-'

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function testOwnerId(): Promise<number> {
  let result = await pool.query(
    `INSERT INTO users (email, password_hash, name, role, email_verified, token_version, created_at)
     VALUES ('uplquota-owner@newapp.com', 'x', 'Upload Quota Test', 'customer', 1, 1, $1)
     ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
    [Date.now()],
  )
  return Number(result.rows[0].id)
}

async function globalLockWaiterCount(): Promise<number> {
  let result = await pool.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM pg_locks
     WHERE locktype = 'advisory'
       AND classid = $1
       AND objid = $2
       AND objsubid = 2
       AND NOT granted`,
    [GLOBAL_UPLOAD_QUOTA_LOCK.classId, GLOBAL_UPLOAD_QUOTA_LOCK.objectId],
  )
  return result.rows[0]?.count ?? 0
}

async function waitForGlobalLockWaiters(timeoutMs = 3000): Promise<boolean> {
  let deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if ((await globalLockWaiterCount()) >= 2) return true
    await delay(20)
  }
  return false
}

describe('upload quota admission', () => {
  let ownerId: number

  before(async () => {
    await initializeAppDatabase()
    ownerId = await testOwnerId()
  })

  afterEach(async () => {
    await pool.query(`DELETE FROM uploads WHERE filename LIKE '${TEST_PREFIX}%'`)
    await pool.query(`DELETE FROM upload_files WHERE filename LIKE '${TEST_PREFIX}%'`)
  })

  it('insertUploadWithinTotalQuota rejects a BYTEA upload when the global quota has no room', async () => {
    let filename = `${TEST_PREFIX}rejected.txt`
    let result = await insertUploadWithinTotalQuota(
      db,
      {
        filename,
        mimeType: 'text/plain',
        buffer: Buffer.from('x'),
        size: 1,
        now: Date.now(),
      },
      0,
    )
    assert.equal(result.ok, false)
    if (result.ok) throw new Error('expected the global quota rejection')
    assert.equal(result.reason, 'total_quota')
    assert.equal((await countUploadsByFilename(filename)).length, 0)
  })

  it('insertUploadWithinTotalQuota records ownership and enforces the per-user quota at insert time', async () => {
    let filename = `${TEST_PREFIX}owned.txt`
    let inserted = await insertUploadWithinTotalQuota(
      db,
      {
        filename,
        mimeType: 'text/plain',
        buffer: Buffer.from('x'),
        size: 1,
        uploadedBy: ownerId,
        now: Date.now(),
      },
      1024 * 1024,
      1024 * 1024,
    )
    assert.equal(inserted.ok, true)
    let rows = await pool.query('SELECT uploaded_by FROM uploads WHERE filename = $1', [filename])
    assert.equal(Number(rows.rows[0]?.uploaded_by), ownerId)

    let rejectedFilename = `${TEST_PREFIX}owned-rejected.txt`
    let rejected = await insertUploadWithinTotalQuota(
      db,
      {
        filename: rejectedFilename,
        mimeType: 'text/plain',
        buffer: Buffer.from('x'),
        size: 1,
        uploadedBy: ownerId,
        now: Date.now(),
      },
      1024 * 1024,
      1,
    )
    assert.equal(rejected.ok, false)
    if (!rejected.ok) assert.equal(rejected.reason, 'per_user_quota')
    assert.equal((await countUploadsByFilename(rejectedFilename)).length, 0)
  })

  it('insertUploadFileWithinUserQuota rejects a filesystem upload when the global quota has no room', async () => {
    let filename = `${TEST_PREFIX}rejected.png`
    let result = await insertUploadFileWithinUserQuota(
      db,
      {
        storageKey: `${TEST_PREFIX}key-${crypto.randomUUID()}`,
        filename,
        mimeType: 'image/png',
        size: 6,
        uploadedBy: ownerId,
        now: Date.now(),
      },
      1024 * 1024,
      0,
    )
    assert.equal(result.ok, false)
    if (result.ok) throw new Error('expected the global quota rejection')
    assert.equal(result.reason, 'total_quota')
    assert.equal((await countUploadFilesByFilename(filename)).length, 0)
  })

  it('both upload stacks wait on the shared global quota lock while it is held', async () => {
    let release!: () => void
    let gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let acquired!: () => void
    let acquiredPromise = new Promise<void>((resolve) => {
      acquired = resolve
    })

    let holder = db.transaction(async (tx) => {
      await lockGlobalUploadQuota(tx)
      acquired()
      await gate
    })
    await acquiredPromise

    let uploadPromise = insertUploadWithinTotalQuota(db, {
      filename: `${TEST_PREFIX}lock-upload.bin`,
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('x'),
      size: 1,
      now: Date.now(),
    })
    let filePromise = insertUploadFileWithinUserQuota(
      db,
      {
        storageKey: `${TEST_PREFIX}key-${crypto.randomUUID()}`,
        filename: `${TEST_PREFIX}lock-file.png`,
        mimeType: 'image/png',
        size: 6,
        uploadedBy: ownerId,
        now: Date.now(),
      },
      1024 * 1024,
    )

    let settled = 0
    void uploadPromise.then(() => settled++)
    void filePromise.then(() => settled++)

    try {
      let waiters = await waitForGlobalLockWaiters()
      assert.ok(waiters, 'both inserts must wait on the custom global advisory lock')
      await delay(25)
      assert.equal(settled, 0, 'neither insert may complete while the lock is held')
    } finally {
      release()
      await holder
    }

    let [uploadResult, fileResult] = await Promise.all([uploadPromise, filePromise])
    assert.equal(uploadResult.ok, true)
    assert.equal(fileResult.ok, true)
  })
})

async function countUploadsByFilename(filename: string): Promise<unknown[]> {
  let result = await pool.query('SELECT id FROM uploads WHERE filename = $1', [filename])
  return result.rows
}

async function countUploadFilesByFilename(filename: string): Promise<unknown[]> {
  let result = await pool.query('SELECT id FROM upload_files WHERE filename = $1', [filename])
  return result.rows
}
