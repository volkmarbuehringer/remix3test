import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { router } from '../test-router.ts'
import { MAX_FORM_BODY_BYTES } from './uploads.ts'
import {
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_FILES,
  MAX_UPLOAD_REQUEST_BYTES,
} from '../utils/upload-validation.ts'

const BASE = 'https://remix.run'

describe('uploadFormData malformed multipart handling', () => {
  it('returns a localized 400 for a raw malformed multipart body', async () => {
    let rawBody =
      '--broken\r\n' +
      'Content-Disposition: form-data; name="email"\r\n' +
      '\r\n' +
      'user@example.com\r\n'

    let response = await router.fetch(`${BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data; boundary=broken' },
      body: rawBody,
    })

    assert.equal(response.status, 400, 'a malformed multipart body must not become a 500')
    assert.match(response.headers.get('Content-Type') ?? '', /text\/html/)
    let html = await response.text()
    assert.ok(
      html.includes('Ungültige Formulardaten'),
      'the 400 response must carry a localized error message',
    )
  })

  it('rejects an oversized ordinary form before the body is parsed', async () => {
    let response = await router.fetch(`${BASE}/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        // Declared length only: the request must be rejected without reading
        // (or allocating) the actual body.
        'Content-Length': String(MAX_FORM_BODY_BYTES + 1),
      },
      body: 'email=user%40example.com&password=secret',
    })

    assert.equal(response.status, 413)
    assert.equal(await response.text(), 'Anfrage zu groß.')
  })

  it('answers a too-long multipart part header with a 400, not 413', async () => {
    let boundary = 'x'
    let pad = 'a'.repeat(9000)
    let body =
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="email"; X-Pad="${pad}"\r\n` +
      `\r\n` +
      'user@example.com\r\n' +
      `--${boundary}--\r\n`
    let response = await router.fetch(`${BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
      body,
    })

    assert.equal(response.status, 400, 'a part-header limit is a malformed request')
    assert.ok((await response.text()).includes('Ungültige Formulardaten'))
  })

  it('keeps a multipart framing budget above the bare file bytes', () => {
    // Guide 11 §"Limit upload size": the whole-body default is
    // `maxFiles * maxFileSize` plus 1 MiB for part headers and boundaries.
    assert.equal(MAX_UPLOAD_REQUEST_BYTES, MAX_UPLOAD_FILES * MAX_UPLOAD_BYTES + 1024 * 1024)
  })
})
