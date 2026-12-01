import { describe, it, beforeEach } from 'remix/test'
import * as assert from 'remix/assert'

import {
  __resetLoginRateLimits,
  refundLoginAttempt,
  reserveLoginAttempt,
  resetLoginFailures,
} from './login-rate-limit.ts'

const EMAIL = 'lockout@example.com'
const IP = '203.0.113.5'

/**
 * The regression these cases pin: the old order was `check()` → await PBKDF2 →
 * `record()`, so a parallel burst all observed a free slot before any failure
 * was written and the 5/15 s window became "5 per event-loop turn". Reserving
 * before the hash makes the fifth attempt the last one that can start.
 */
describe('login rate limit', () => {
  beforeEach(() => {
    __resetLoginRateLimits()
  })

  it('allows five attempts and blocks the sixth', () => {
    for (let i = 0; i < 5; i++) {
      assert.equal(reserveLoginAttempt(EMAIL, IP), null, `attempt ${i + 1} should be allowed`)
    }

    let blocked = reserveLoginAttempt(EMAIL, IP)
    assert.equal(blocked?.reason, 'short')
    assert.ok((blocked?.retryAfterSeconds ?? 0) > 0)
  })

  it('caps a synchronous burst instead of letting every request through', () => {
    // A burst of 20 concurrent logins: all 20 would have passed the old
    // read-only check before the first PBKDF2 finished.
    let allowed = 0
    for (let i = 0; i < 20; i++) {
      if (reserveLoginAttempt(EMAIL, IP) === null) allowed++
    }

    assert.equal(allowed, 5, 'the window must be exhausted by the burst, not by its failures')
  })

  it('keeps the IP bucket busy when the email keeps changing', () => {
    let allowed = 0
    for (let i = 0; i < 25; i++) {
      if (reserveLoginAttempt(`user-${i}@example.com`, IP) === null) allowed++
    }

    assert.equal(allowed, 20, 'the IP tier bounds a spray across accounts')
    assert.equal(reserveLoginAttempt('user-99@example.com', IP)?.reason, 'ip')
    assert.equal(
      reserveLoginAttempt('user-99@example.com', '203.0.113.7'),
      null,
      'the exhausted IP bucket must not block a different client',
    )
  })

  it('refunds a successful attempt so it consumes no budget', () => {
    for (let i = 0; i < 50; i++) {
      assert.equal(reserveLoginAttempt(EMAIL, IP), null, `reservation ${i + 1} should be allowed`)
      refundLoginAttempt(EMAIL, IP)
      resetLoginFailures(EMAIL)
    }

    // Without the refund the fifth reservation would have blocked the sixth.
    assert.equal(reserveLoginAttempt(EMAIL, IP), null)
  })

  it('a refund after failures restores exactly one slot', () => {
    for (let i = 0; i < 4; i++) reserveLoginAttempt(EMAIL, IP)
    assert.equal(reserveLoginAttempt(EMAIL, IP), null, 'the fifth slot is still free')

    refundLoginAttempt(EMAIL, IP)
    assert.equal(reserveLoginAttempt(EMAIL, IP), null, 'the refunded slot is reusable')
    assert.equal(reserveLoginAttempt(EMAIL, IP)?.reason, 'short', 'and only once')
  })

  it('normalizes the email key across casing', () => {
    for (let i = 0; i < 5; i++) reserveLoginAttempt(EMAIL, IP)

    assert.equal(reserveLoginAttempt('LOCKOUT@example.com', IP)?.reason, 'short')
  })
})
