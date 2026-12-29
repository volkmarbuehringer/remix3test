import { before, describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { initializeAppDatabase } from '../db.ts'
import { router } from '../test-router.ts'
import { routes } from '../routes.ts'
import { createAuthCookieWithCsrfForUser } from '../../test/utils.ts'
import { MAX_FORM_BODY_BYTES } from './uploads.ts'
import {
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_FILES,
  MAX_UPLOAD_REQUEST_BYTES,
} from '../utils/upload-validation.ts'

const BASE = 'https://remix.run'

describe('uploadFormData malformed multipart handling', () => {
  before(async () => {
    await initializeAppDatabase()
  })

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

  it('rejects an unauthenticated urlencoded POST to an upload action before parsing', async () => {
    for (let path of [routes.admin.uploads.action.href(), routes.admin.uploadnew.action.href()]) {
      let response = await router.fetch(`${BASE}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'email=user%40example.com',
      })

      assert.equal(response.status, 401, `${path} must reject an unauthenticated form pre-parse`)
    }
  })

  it('does not grant the upload body budget to urlencoded requests on upload paths', async () => {
    for (let path of [routes.admin.uploads.action.href(), routes.admin.uploadnew.action.href()]) {
      let response = await router.fetch(`${BASE}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          // Declared length only: the upload budget (~1 GiB) must not apply to
          // an ordinary form that happens to target an upload action path.
          'Content-Length': String(MAX_FORM_BODY_BYTES + 1),
        },
        body: 'email=user%40example.com',
      })

      assert.equal(response.status, 413, `${path} must use the ordinary form body cap`)
      assert.equal(await response.text(), 'Anfrage zu groß.')
    }
  })

  it('maps a chunked oversized urlencoded upload-path form to 413, not the upload PRG', async () => {
    let session = await createAuthCookieWithCsrfForUser('user@newapp.com')
    if (!session) throw new Error('Could not create auth session')

    let response = await router.fetch(`${BASE}${routes.admin.uploads.action.href()}`, {
      method: 'POST',
      headers: {
        Cookie: session.cookie,
        'Content-Type': 'application/x-www-form-urlencoded',
        // No Content-Length: exercise the parser's maxTotalSize path.
      },
      body: `_csrf=${session.csrfToken}&email=${'x'.repeat(MAX_FORM_BODY_BYTES)}`,
    })

    assert.equal(response.status, 413)
    assert.equal(await response.text(), 'Anfrage zu groß.')
  })

  it('treats any multipart/* body on an upload action as an upload form', async () => {
    let body =
      '--mix\r\n' +
      'Content-Disposition: form-data; name="file"; filename="mixed.txt"\r\n' +
      'Content-Type: text/plain\r\n' +
      '\r\n' +
      'hello\r\n' +
      '--mix--\r\n'

    for (let path of [routes.admin.uploads.action.href(), routes.admin.uploadnew.action.href()]) {
      // The vendor parser accepts every multipart/* media type, so the
      // pre-parse auth guard and Content-Length cap must cover them too.
      let unauth = await router.fetch(`${BASE}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'multipart/mixed; boundary=mix' },
        body,
      })
      assert.equal(
        unauth.status,
        401,
        `${path} must reject an unauthenticated multipart/mixed post`,
      )

      let oversized = await router.fetch(`${BASE}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'multipart/mixed; boundary=mix',
          'Content-Length': String(MAX_UPLOAD_REQUEST_BYTES + 1),
        },
        body,
      })
      assert.equal(
        oversized.status,
        413,
        `${path} must apply the upload body budget to multipart/mixed posts`,
      )
    }
  })

  it('keeps a multipart framing budget above the bare file bytes', () => {
    // Guide 13 §"Limit upload size": the whole-body default is
    // `maxFiles * maxFileSize` plus 1 MiB for part headers and boundaries.
    assert.equal(MAX_UPLOAD_REQUEST_BYTES, MAX_UPLOAD_FILES * MAX_UPLOAD_BYTES + 1024 * 1024)
  })
})
