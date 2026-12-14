import type { Database } from 'remix/data-table'

/**
 * Advisory-lock identity for upload quota admission.
 *
 * Both upload stacks perform a global read-then-write (SUM the stored bytes,
 * then insert the new row), so they serialize on this one lock. Without it,
 * two concurrent uploads from different users can both pass the global quota
 * check against the same pre-insert total.
 *
 * This is PostgreSQL's two-int advisory-lock namespace. The per-user quota
 * locks use the single-bigint form (`pg_advisory_xact_lock(user_id)`), a
 * separate namespace, so this key cannot collide with a user id.
 */
export const GLOBAL_UPLOAD_QUOTA_LOCK = { classId: 55_001, objectId: 1 } as const

/**
 * Hold the global upload-quota lock until the surrounding transaction ends.
 * Callers must take it before any per-user quota lock.
 */
export async function lockGlobalUploadQuota(db: Database): Promise<void> {
  await db.exec('SELECT pg_advisory_xact_lock($1::int, $2::int)', [
    GLOBAL_UPLOAD_QUOTA_LOCK.classId,
    GLOBAL_UPLOAD_QUOTA_LOCK.objectId,
  ])
}
