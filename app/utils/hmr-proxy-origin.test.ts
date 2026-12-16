import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { rewriteTrustedProxyOrigin } from './hmr-proxy-origin.ts'

describe('HMR proxy request origin', () => {
  it('leaves requests untouched when proxy trust is disabled', () => {
    let request = new Request('http://127.0.0.1:44101/admin', {
      headers: { 'X-Forwarded-Host': '127.0.0.1:44100' },
    })

    let result = rewriteTrustedProxyOrigin(request, false)

    assert.equal(result, request)
  })

  it('rewrites the Bun child URL from forwarded proto and host headers', async () => {
    let request = new Request('http://127.0.0.1:44101/admin/lists?sort=name', {
      method: 'POST',
      headers: {
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-Host': 'app.example.test:8443',
        'X-Test': 'kept',
      },
      body: 'payload',
    })

    let result = rewriteTrustedProxyOrigin(request, true)

    assert.equal(result.url, 'https://app.example.test:8443/admin/lists?sort=name')
    assert.equal(result.method, 'POST')
    assert.equal(result.headers.get('X-Test'), 'kept')
    assert.equal(await result.text(), 'payload')
  })

  it('keeps the original URL when forwarded headers are absent or malformed', () => {
    let original = new Request('http://127.0.0.1:44101/health')
    assert.equal(rewriteTrustedProxyOrigin(original, true), original)

    let malformed = new Request('http://127.0.0.1:44101/health', {
      headers: { 'X-Forwarded-Host': 'not a host', 'X-Forwarded-Proto': 'ftp' },
    })
    assert.equal(rewriteTrustedProxyOrigin(malformed, true), malformed)
  })
})
