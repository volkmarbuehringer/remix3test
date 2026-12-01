/**
 * A real PBKDF2 hash of `LEGACY_PASSWORD` minted at the old 100000-iteration
 * work factor.
 *
 * Fixed on purpose: the compatibility path (an old row still verifies) and the
 * upgrade path (a successful sign-in rewrites it at the current work factor)
 * both need a hash that will never be regenerated.
 */
export const LEGACY_PASSWORD = 'legacy-password'

export const LEGACY_PASSWORD_HASH =
  'pbkdf2_sha256$100000$bGVnYWN5LXNhbHQtMTZi$waRfRu2vBNZ_3dHqK0jrOXQ4vhhJoNHawCgvwOuj1xA'
