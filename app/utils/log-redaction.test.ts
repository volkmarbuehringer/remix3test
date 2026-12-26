import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { redactSensitivePath, redactSensitiveUrl } from './log-redaction.ts'

describe('redactSensitivePath', () => {
  it('redacts email-verification and password-reset token segments', () => {
    assert.equal(
      redactSensitivePath('/auth/verify/super-secret-verify-token'),
      '/auth/verify/:token',
    )
    assert.equal(
      redactSensitivePath('/auth/forgotten/super-secret-reset-token'),
      '/auth/forgotten/:token',
    )
  })

  it('leaves unrelated and prefix-similar paths untouched', () => {
    for (let pathname of [
      '/',
      '/auth/login',
      '/auth/forgotten',
      '/auth/forgotten-other/secret',
      '/lists/42',
    ]) {
      assert.equal(redactSensitivePath(pathname), pathname)
    }
  })
})

describe('redactSensitiveUrl', () => {
  it('redacts a token path while keeping origin and query', () => {
    assert.equal(
      redactSensitiveUrl('https://remix.run/auth/forgotten/secret-token?sent=1'),
      'https://remix.run/auth/forgotten/:token?sent=1',
    )
  })

  it('leaves URLs without a token path intact', () => {
    let url = 'https://remix.run/admin/messages?filter=a'
    assert.equal(redactSensitiveUrl(url), url)
  })

  it('handles relative paths', () => {
    assert.equal(redactSensitiveUrl('/auth/verify/secret'), '/auth/verify/:token')
  })
})
