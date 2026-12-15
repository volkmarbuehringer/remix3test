import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { compressResponse } from 'remix/response/compress'

// The app installs compression() in app/middleware/root.ts. Since remix
// #12271/#12273 Vary keeps the spelling a header name was first given and a
// wildcard stays valid. This guards the Safari-relevant case (Safari varies a
// cached response by cookie only when the name is spelled `Cookie`) if the app
// ever starts setting Vary itself, and the wildcard serialization compression()
// relies on.
function request(): Request {
  return new Request('http://localhost/assets/app.js', {
    headers: { 'Accept-Encoding': 'gzip' },
  })
}

function response(vary: string): Response {
  return new Response('x'.repeat(2048), {
    headers: { 'Content-Type': 'text/plain', Vary: vary },
  })
}

function requestWith(acceptEncoding: string): Request {
  return new Request('http://localhost/assets/app.js', {
    headers: { 'Accept-Encoding': acceptEncoding },
  })
}

describe('compression Vary header', () => {
  it('preserves the spelling of an existing Vary name', async () => {
    let compressed = await compressResponse(response('Cookie'), request())
    assert.equal(compressed.headers.get('Vary'), 'Cookie, Accept-Encoding')
  })

  it('serializes a wildcard Vary as *', async () => {
    let compressed = await compressResponse(response('*'), request())
    assert.equal(compressed.headers.get('Vary'), '*')
  })

  // Since remix #12297 the most specific range wins, so a wildcard with a
  // higher quality no longer overrides an explicit `gzip;q=0`.
  it('does not compress when gzip is explicitly refused behind a wildcard', async () => {
    let compressed = await compressResponse(
      response('Accept-Encoding'),
      requestWith('gzip;q=0, *'),
      {
        encodings: ['gzip'],
      },
    )
    assert.equal(compressed.status, 200)
    assert.equal(compressed.headers.get('Content-Encoding'), null)
    assert.equal(await compressed.text(), 'x'.repeat(2048))
  })

  // remix #12561: a 406 body must quote each supported encoding separately
  // instead of interpolating the supported-encodings array as one string.
  it('quotes each supported encoding in the 406 response body', async () => {
    let compressed = await compressResponse(response('Accept-Encoding'), requestWith('*;q=0'), {
      encodings: ['gzip', 'deflate'],
    })
    assert.equal(compressed.status, 406)
    assert.equal(
      await compressed.text(),
      "Only 'gzip', 'deflate', 'identity' encodings are supported",
    )
  })

  // #12297 also fixed the identity fallback: an Accept-Encoding that omits
  // identity is not a refusal, so the response stays uncompressed instead of
  // returning 406 when the server supports no matching encoding.
  it('falls back to an uncompressed response when identity is unlisted', async () => {
    let compressed = await compressResponse(response('Accept-Encoding'), requestWith('gzip'), {
      encodings: ['br'],
    })
    assert.equal(compressed.status, 200)
    assert.equal(compressed.headers.get('Content-Encoding'), null)
    assert.equal(await compressed.text(), 'x'.repeat(2048))
  })
})
