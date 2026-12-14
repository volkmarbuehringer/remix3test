import type { Database } from 'remix/data-table'

import { apiTokens } from './schema.ts'

/**
 * One user's password transition. The caller owns the transaction so the
 * credential change and its audit/security-event writes commit or roll back
 * together.
 *
 * `bumpTokenVersion: false` exists only for a transaction that already bumps
 * `token_version` through another credential-state transition (the admin
 * combined password + disabled edit). Every standalone password change must
 * leave the default on so old sessions and bearer tokens die with the password.
 */
export interface SetUserPasswordOptions {
  id: number
  passwordHash: string
  now?: number
  bumpTokenVersion?: boolean
}

export type SetUserPasswordResult = { updated: true; tokenVersion: number } | { updated: false }

/**
 * Replace a user's password and invalidate every other credential derived from
 * the old one: outstanding reset links, API bearer tokens, and (unless the
 * caller's transaction already bumps it) `token_version`, which invalidates
 * every live session on its next request.
 *
 * This is the one write policy for password state. Business controllers pass
 * their own hash (computed outside the transaction) and keep deciding which
 * audit/security events to record; they must not write `password_hash` or
 * clear `api_tokens` themselves.
 */
export async function setUserPassword(
  db: Database,
  options: SetUserPasswordOptions,
): Promise<SetUserPasswordResult> {
  let now = options.now ?? Date.now()
  let tokenBump = options.bumpTokenVersion === false ? '' : ', token_version = token_version + 1'

  let result = await db.exec(
    `UPDATE users
     SET password_hash = $1,
         password_reset_token = NULL,
         password_reset_expires = NULL,
         updated_at = $2${tokenBump}
     WHERE id = $3
     RETURNING token_version`,
    [options.passwordHash, now, options.id],
  )

  let updated = result.rows?.[0] as { token_version?: unknown } | undefined
  if (updated === undefined) return { updated: false }

  let tokenVersion = Number(updated.token_version)
  if (!Number.isSafeInteger(tokenVersion)) {
    throw new Error('setUserPassword: UPDATE … RETURNING returned an invalid token_version')
  }

  await db.deleteMany(apiTokens, { where: { user_id: options.id } })
  return { updated: true, tokenVersion }
}
