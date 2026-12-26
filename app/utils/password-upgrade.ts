import type { Database } from 'remix/data-table'

import { users } from '../data/schema.ts'
import { hashPassword, passwordNeedsRehash } from './password-hash.ts'

/**
 * Re-hashes a password after a successful sign-in when the stored hash was
 * minted with a weaker work factor than `hashPassword()` uses now.
 *
 * Best-effort by design: the caller has already authenticated the request, so a
 * failed write must not fail the login. The next sign-in retries the upgrade.
 */
export async function upgradePasswordHash(
  db: Database,
  user: { id: number; password_hash: string },
  password: string,
): Promise<void> {
  if (!passwordNeedsRehash(user.password_hash)) return

  try {
    await db.updateMany(
      users,
      { password_hash: await hashPassword(password) },
      // Only upgrade the exact hash we verified. A password reset or admin
      // password change that raced this sign-in must not be overwritten.
      { where: { id: user.id, password_hash: user.password_hash } },
    )
  } catch (error) {
    // Logged rather than swallowed: a silent failure would leave the account on
    // the old work factor with no signal that the upgrade path is broken.
    console.error(
      JSON.stringify({
        event: 'auth.password_rehash_failed',
        user_id: user.id,
        error: error instanceof Error ? error.message : String(error),
      }),
    )
  }
}
