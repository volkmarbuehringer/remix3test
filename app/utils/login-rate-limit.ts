import { createRateLimiter } from './rate-limiter.ts'

/**
 * Shared, process-wide login lockout state.
 *
 * Both the browser login (`/auth/login`) and the token API (`/api/login`) draw
 * from the SAME budget. Separate limiter instances used to let an attacker
 * double the guess rate by alternating endpoints, and the API endpoint had no
 * escalating account lockout at all. Keys are normalized here so the two paths
 * cannot diverge (the browser form schema only trims, while the API lowercases).
 *
 * An attempt is **reserved before** the caller does its database lookup and
 * password hash, then refunded when the credentials turn out to be valid. The
 * earlier check → await PBKDF2 → record order let a parallel burst all pass the
 * check and overshoot the window by the number of in-flight requests: 5/15 s
 * became "5 per event-loop turn". Only failures end up consuming the budget,
 * and a successful login also clears the account's prior failures. The IP
 * bucket is deliberately not reset on success.
 *
 * State is in-memory and per-process, like every other limiter in this app.
 * Backing it with a shared store (Redis/PostgreSQL) is a separate follow-up.
 */

const shortLimiter = createRateLimiter({ windowMs: 15_000, perKey: true, maxAttempts: 5 })
const mediumLimiter = createRateLimiter({ windowMs: 5 * 60_000, perKey: true, maxAttempts: 15 })
const longLimiter = createRateLimiter({ windowMs: 60 * 60_000, perKey: true, maxAttempts: 30 })
const ipLimiter = createRateLimiter({ windowMs: 60_000, perKey: true, maxAttempts: 20 })

export type LoginBlockReason = 'short' | 'medium' | 'long' | 'ip'

export interface LoginRateLimitBlock {
  reason: LoginBlockReason
  retryAfterSeconds: number
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

function normalizeIp(ip: string): string {
  // The server boundary stamps X-Client-Ip from the TCP socket; the fallback
  // only catches internal re-entries that skip the boundary. A shared bucket
  // fails toward lockout, never toward bypass.
  return ip || 'unknown'
}

/**
 * Reserves one login attempt, or returns the tier that blocks it.
 *
 * The four checks and the four `set()` calls run in one synchronous block with
 * no `await` between them, so concurrent requests cannot all observe a free
 * slot. Callers must `refundLoginAttempt()` when the credentials verify.
 */
export function reserveLoginAttempt(email: string, ip: string): LoginRateLimitBlock | null {
  let key = normalizeEmail(email)
  let ipKey = normalizeIp(ip)

  let long = longLimiter.check(key)
  if (!long.allowed) {
    return { reason: 'long', retryAfterSeconds: long.retryAfter ?? 3600 }
  }
  let medium = mediumLimiter.check(key)
  if (!medium.allowed) {
    return { reason: 'medium', retryAfterSeconds: medium.retryAfter ?? 300 }
  }
  let short = shortLimiter.check(key)
  if (!short.allowed) {
    return { reason: 'short', retryAfterSeconds: short.retryAfter ?? 15 }
  }
  let ipCheck = ipLimiter.check(ipKey)
  if (!ipCheck.allowed) {
    return { reason: 'ip', retryAfterSeconds: ipCheck.retryAfter ?? 60 }
  }

  shortLimiter.set(key)
  mediumLimiter.set(key)
  longLimiter.set(key)
  ipLimiter.set(ipKey)
  return null
}

/** Gives back the slot taken by {@link reserveLoginAttempt} after a success. */
export function refundLoginAttempt(email: string, ip: string): void {
  let key = normalizeEmail(email)
  shortLimiter.refund(key)
  mediumLimiter.refund(key)
  longLimiter.refund(key)
  ipLimiter.refund(normalizeIp(ip))
}

/** Clear the per-email failure state after a successful login. */
export function resetLoginFailures(email: string): void {
  let key = normalizeEmail(email)
  shortLimiter.reset(key)
  mediumLimiter.reset(key)
  longLimiter.reset(key)
}

/** Test-only: clear every login rate-limit entry, including the IP bucket. */
export function __resetLoginRateLimits(): void {
  shortLimiter.clear()
  mediumLimiter.clear()
  longLimiter.clear()
  ipLimiter.clear()
}
