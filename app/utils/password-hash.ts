import { timingSafeEqual } from 'node:crypto'

const HASH_PREFIX = 'pbkdf2_sha256'
// OWASP's PBKDF2-HMAC-SHA256 guidance (600k). Cost is ~60 ms per hash on the
// deployment host, so login latency stays well under the 500 ms budget while a
// stolen dump costs ~6x more to attack than the previous 100k.
const ITERATIONS = 600_000
const SALT_LENGTH = 16
const KEY_LENGTH = 32

export async function hashPassword(password: string): Promise<string> {
  let salt = crypto.getRandomValues(new Uint8Array(SALT_LENGTH))
  let hash = await derivePasswordHash(password, salt, ITERATIONS)

  return [
    HASH_PREFIX,
    String(ITERATIONS),
    Buffer.from(salt).toString('base64url'),
    Buffer.from(hash).toString('base64url'),
  ].join('$')
}

/**
 * True when a stored hash was produced with weaker parameters than
 * `hashPassword()` uses now. Callers re-hash after a successful verification so
 * an old row upgrades silently on its owner's next login.
 */
export function passwordNeedsRehash(encodedHash: string): boolean {
  let [prefix, iterationsText] = encodedHash.split('$')
  if (prefix !== HASH_PREFIX) return false
  return Number(iterationsText) < ITERATIONS
}

/**
 * Spends one verification's worth of PBKDF2 without checking a password.
 *
 * The unknown-email login path must not return faster than a real check, or
 * response time becomes an account-enumeration oracle. Deriving here keeps the
 * cost tied to the current work factor instead of a stored fixture that goes
 * stale on the next bump.
 */
export async function spendPasswordCheckTime(password: string): Promise<void> {
  await derivePasswordHash(
    password,
    crypto.getRandomValues(new Uint8Array(SALT_LENGTH)),
    ITERATIONS,
  )
}

export async function verifyPassword(password: string, encodedHash: string): Promise<boolean> {
  let [prefix, iterationsText, saltText, hashText] = encodedHash.split('$')
  if (prefix !== HASH_PREFIX) return false

  let iterations = Number(iterationsText)
  if (!Number.isInteger(iterations) || iterations < 1) return false

  try {
    let salt = Buffer.from(saltText ?? '', 'base64url')
    let expectedHash = Buffer.from(hashText ?? '', 'base64url')
    if (salt.length === 0 || expectedHash.length === 0) return false

    let actualHash = Buffer.from(await derivePasswordHash(password, salt, iterations))
    return actualHash.length === expectedHash.length && timingSafeEqual(actualHash, expectedHash)
  } catch {
    return false
  }
}

async function derivePasswordHash(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  let key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  let bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: Buffer.from(salt),
      iterations,
    },
    key,
    KEY_LENGTH * 8,
  )

  return new Uint8Array(bits)
}
