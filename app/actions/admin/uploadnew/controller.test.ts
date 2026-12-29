import { afterEach, before, describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { db, initializeAppDatabase } from '../../../db.ts'
import {
  deleteUploadFile,
  listUploadFiles,
  sumUploadFileBytesForUser,
} from '../../../data/upload-files.ts'
import { routes } from '../../../routes.ts'
import { loadUploadQuota } from './controller.tsx'
import { runWithRequestSignal } from '../../../utils/request-signal.ts'
import { uploadFiles } from '../../../storage.ts'
import { router } from '../../../test-router.ts'
import { pool } from '../../../../test/pool.ts'
import {
  createAuthCookieWithCsrf,
  createAuthCookieWithCsrfForUser,
} from '../../../../test/utils.ts'
import { MAX_UPLOAD_FILES } from '../../../utils/upload-validation.ts'

const BASE = 'https://remix.run'
const PAGE_URL = `${BASE}${routes.admin.uploadnew.index.href()}`
const ACTION_URL = `${BASE}${routes.admin.uploadnew.action.href()}`

const TEST_FILE_PREFIX = 'uplnew-'

/** A real 1×1 PNG so the stored-bytes check has a matching signature. */
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

/** Indexed rows created by this suite (filename prefix). */
async function listTestFiles() {
  let files = await listUploadFiles(db, { limit: 1000 })
  return files.filter((file) => file.filename.startsWith(TEST_FILE_PREFIX))
}

/** Remove both the index row and its filesystem object. */
async function removeTestFiles() {
  for (let file of await listTestFiles()) {
    await deleteUploadFile(db, file.id)
    try {
      await uploadFiles.remove(file.storage_key)
    } catch {
      // Already gone; the index row is the authority for cleanup purposes.
    }
  }
}

function storedFileNamed(name: string) {
  return listTestFiles().then((files) => files.find((file) => file.filename === name))
}

function notFoundOrStored(name: string) {
  return storedFileNamed(name).then((file) => file === undefined)
}

describe('Admin UploadNew controller (filesystem bytes + DB metadata)', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  afterEach(async () => {
    await removeTestFiles()
  })

  it('GET /admin/uploadnew redirects unauthenticated users to login', async () => {
    let response = await router.fetch(PAGE_URL, { redirect: 'manual' })

    assert.equal(response.status, 302)
    let location = response.headers.get('Location')
    assert.ok(location?.startsWith(routes.auth.login.index.href()), 'should redirect to login')
  })

  it('GET /admin/uploadnew rejects a non-admin session', async () => {
    let session = await createAuthCookieWithCsrfForUser('user@newapp.com')
    if (!session) throw new Error('Could not create a non-admin session')

    let response = await router.fetch(PAGE_URL, {
      headers: { Cookie: session.cookie },
      redirect: 'manual',
    })

    assert.equal(response.status, 403)
  })

  it('renders the streaming upload form for an admin', async () => {
    let session = await createAuthCookieWithCsrf()
    if (!session) throw new Error('Could not create an admin session')

    let response = await router.fetch(PAGE_URL, { headers: { Cookie: session.cookie } })

    assert.equal(response.status, 200)
    let html = await response.text()
    assert.ok(html.includes('Datei-Upload (Dateisystem)'), 'page should name the route')
    assert.ok(html.includes('name="file"'), 'page should contain the file input')
    assert.ok(html.includes('multiple'), 'file input should allow multiple files')
    assert.ok(html.includes('enctype="multipart/form-data"'), 'form must be multipart')
    assert.ok(
      html.includes('Upload (Dateisystem)'),
      'the sidebar should link the filesystem upload route',
    )
    assert.ok(
      /<a[^>]*href="\/admin\/uploadnew"[^>]*aria-current="page"/.test(html),
      'the new sidebar item should be marked active on its own page',
    )
    assert.ok(
      html.includes('pro Benutzer'),
      'the policy hint should name the configurable per-user limit',
    )
    assert.ok(html.includes('data-uploadnew-quota'), 'the page should show the uploader’s usage')
  })

  it('rethrows a request abort while measuring the page quota instead of hiding it', async (t) => {
    let controller = new AbortController()
    let reason = new DOMException('client disconnected', 'AbortError')
    t.mock.method(db, 'exec', async () => {
      controller.abort(reason)
      return { rows: [{ total: '0' }] } as never
    })

    await assert.rejects(
      runWithRequestSignal(controller.signal, () => loadUploadQuota(db, 1, controller.signal)),
      /client disconnected/,
    )
  })

  it('rejects an unauthenticated multipart upload before parsing it', async () => {
    let name = `${TEST_FILE_PREFIX}unauth.png`
    let formData = new FormData()
    formData.append('file', new File([PNG_BYTES], name, { type: 'image/png' }))

    let response = await router.fetch(ACTION_URL, { method: 'POST', body: formData })

    assert.equal(response.status, 401)
    assert.equal(
      await notFoundOrStored(name),
      true,
      'the rejected upload must not be indexed or stored',
    )
  })

  it('rejects an unauthenticated multipart/mixed upload before parsing it', async () => {
    let name = `${TEST_FILE_PREFIX}unauth-mixed.png`
    let body =
      '--mix\r\n' +
      `Content-Disposition: form-data; name="file"; filename="${name}"\r\n` +
      'Content-Type: image/png\r\n' +
      '\r\n' +
      'nope\r\n' +
      '--mix--\r\n'

    let response = await router.fetch(ACTION_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/mixed; boundary=mix' },
      body,
    })

    assert.equal(response.status, 401)
    assert.equal(
      await notFoundOrStored(name),
      true,
      'the rejected multipart/mixed upload must not be indexed or stored',
    )
  })

  it('rejects a non-admin multipart upload before parsing it', async () => {
    let session = await createAuthCookieWithCsrfForUser('user@newapp.com')
    if (!session) throw new Error('Could not create a non-admin session')

    let name = `${TEST_FILE_PREFIX}nonadmin.png`
    let formData = new FormData()
    formData.set('_csrf', session.csrfToken)
    formData.append('file', new File([PNG_BYTES], name, { type: 'image/png' }))

    let response = await router.fetch(ACTION_URL, {
      method: 'POST',
      headers: { Cookie: session.cookie },
      body: formData,
    })

    assert.equal(response.status, 401, 'only admins may write to the filesystem route')
    assert.equal(
      await notFoundOrStored(name),
      true,
      'a non-admin upload must not be indexed or stored',
    )
  })

  it('rejects a cross-origin authenticated upload before parsing it', async () => {
    let session = await createAuthCookieWithCsrf()
    if (!session) throw new Error('Could not create an admin session')

    let name = `${TEST_FILE_PREFIX}cross-origin.png`
    let formData = new FormData()
    formData.set('_csrf', session.csrfToken)
    formData.append('file', new File([PNG_BYTES], name, { type: 'image/png' }))

    let response = await router.fetch(ACTION_URL, {
      method: 'POST',
      headers: {
        Cookie: session.cookie,
        Origin: 'https://evil.example',
        'Sec-Fetch-Site': 'cross-site',
      },
      body: formData,
    })

    assert.equal(response.status, 403, 'cross-origin uploads must fail before parsing')
    assert.equal(
      await notFoundOrStored(name),
      true,
      'the rejected upload must not be indexed or stored',
    )
  })

  it('discards files written before CSRF validation rejects the request', async () => {
    let session = await createAuthCookieWithCsrf()
    if (!session) throw new Error('Could not create an admin session')

    let name = `${TEST_FILE_PREFIX}invalid-csrf.png`
    let formData = new FormData()
    formData.set('_csrf', 'not-the-session-token')
    formData.append('file', new File([PNG_BYTES], name, { type: 'image/png' }))

    let response = await router.fetch(ACTION_URL, {
      method: 'POST',
      headers: { Cookie: session.cookie, Origin: BASE },
      body: formData,
      redirect: 'manual',
    })

    assert.equal(response.status, 403, 'an invalid CSRF token must still be rejected')
    assert.equal(
      await notFoundOrStored(name),
      true,
      'a file stored before the CSRF rejection must be discarded',
    )
  })

  it('discards files written when a method override prevents the action', async () => {
    let session = await createAuthCookieWithCsrf()
    if (!session) throw new Error('Could not create an admin session')

    let name = `${TEST_FILE_PREFIX}method-override.png`
    let formData = new FormData()
    formData.set('_csrf', session.csrfToken)
    formData.set('_method', 'PATCH')
    formData.append('file', new File([PNG_BYTES], name, { type: 'image/png' }))

    let response = await router.fetch(ACTION_URL, {
      method: 'POST',
      headers: { Cookie: session.cookie, Origin: BASE },
      body: formData,
      redirect: 'manual',
    })

    assert.equal(response.status, 405, 'the overridden method has no route')
    assert.equal(
      await notFoundOrStored(name),
      true,
      'a file stored before the router rejection must be discarded',
    )
  })

  it('never selects the filesystem storage handler for non-POST multipart requests', async () => {
    for (let method of ['PUT', 'PATCH', 'DELETE'] as const) {
      let name = `${TEST_FILE_PREFIX}method-${method.toLowerCase()}.png`
      let formData = new FormData()
      formData.append('file', new File([PNG_BYTES], name, { type: 'image/png' }))

      let response = await router.fetch(ACTION_URL, {
        method,
        body: formData,
        redirect: 'manual',
      })

      assert.equal(response.status, 403, `${method} must be rejected before routing`)
      assert.equal(
        await notFoundOrStored(name),
        true,
        `${method} must not write to filesystem storage before CSRF rejects it`,
      )
    }
  })

  it('POST /admin/uploadnew ignores an empty file input part', async () => {
    let session = await createAuthCookieWithCsrf()
    if (!session) throw new Error('Could not create an admin session')

    let boundary = 'ch11-empty-file'
    let body = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="_csrf"',
      '',
      session.csrfToken,
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename=""',
      'Content-Type: application/octet-stream',
      '',
      '',
      `--${boundary}--`,
      '',
    ].join('\r\n')

    let response = await router.fetch(ACTION_URL, {
      method: 'POST',
      headers: {
        Cookie: session.cookie,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
      },
      body,
    })

    assert.equal(response.status, 400, 'empty file pickers still have nothing to store')
    let html = await response.text()
    assert.ok(
      html.includes('Upload fehlgeschlagen'),
      'an untouched file input should behave like no file being selected',
    )
    assert.ok(
      !html.includes('Dateityp nicht erlaubt'),
      'an empty filename must not be misreported as a disallowed file type',
    )
  })

  it('protects downloads: non-admin 403, anonymous 302, malformed id 404', async () => {
    let adminSession = await createAuthCookieWithCsrf()
    if (!adminSession) throw new Error('Could not create an admin session')

    let name = `${TEST_FILE_PREFIX}download-guard.png`
    let formData = new FormData()
    formData.set('_csrf', adminSession.csrfToken)
    formData.append('file', new File([PNG_BYTES], name, { type: 'image/png' }))
    await router.fetch(ACTION_URL, {
      method: 'POST',
      headers: { Cookie: adminSession.cookie },
      body: formData,
    })

    let stored = await storedFileNamed(name)
    assert.ok(stored, 'the fixture upload should be indexed')
    let downloadUrl = `${BASE}${routes.admin.uploadnew.download.href({ id: stored.id })}`

    let nonAdmin = await createAuthCookieWithCsrfForUser('user@newapp.com')
    if (!nonAdmin) throw new Error('Could not create a non-admin session')
    let forbidden = await router.fetch(downloadUrl, {
      headers: { Cookie: nonAdmin.cookie },
      redirect: 'manual',
    })
    assert.equal(forbidden.status, 403)

    let anonymous = await router.fetch(downloadUrl, { redirect: 'manual' })
    assert.equal(anonymous.status, 302)
    assert.ok(anonymous.headers.get('Location')?.startsWith(routes.auth.login.index.href()))

    let malformed = await router.fetch(
      `${BASE}${routes.admin.uploadnew.download.href({ id: 'not-an-id' })}`,
      { headers: { Cookie: adminSession.cookie } },
    )
    assert.equal(malformed.status, 404)
  })

  it('discards files stored before a too-many-files parser error', async () => {
    let session = await createAuthCookieWithCsrf()
    if (!session) throw new Error('Could not create an admin session')
    let prefix = `${TEST_FILE_PREFIX}overflow-${Date.now()}-`

    let formData = new FormData()
    formData.set('_csrf', session.csrfToken)
    for (let i = 0; i <= MAX_UPLOAD_FILES; i++) {
      formData.append('file', new File([PNG_BYTES], `${prefix}${i}.png`, { type: 'image/png' }))
    }

    let response = await router.fetch(ACTION_URL, {
      method: 'POST',
      headers: { Cookie: session.cookie },
      body: formData,
      redirect: 'manual',
    })
    assert.equal(response.status, 303)
    let location = response.headers.get('Location') ?? ''
    assert.ok(location.includes('uploadError=too_many_files'))

    let files = (await listUploadFiles(db, { limit: 1000 })).filter((file) =>
      file.filename.startsWith(prefix),
    )
    assert.equal(files.length, 0, 'partially parsed files must be discarded')
  })

  it('streams an accepted file to the filesystem and indexes its metadata', async () => {
    let session = await createAuthCookieWithCsrf()
    if (!session) throw new Error('Could not create an admin session')

    let name = `${TEST_FILE_PREFIX}ok.png`
    let formData = new FormData()
    formData.set('_csrf', session.csrfToken)
    formData.append('file', new File([PNG_BYTES], name, { type: 'image/png' }))

    let response = await router.fetch(ACTION_URL, {
      method: 'POST',
      headers: { Cookie: session.cookie },
      body: formData,
    })

    // A stored upload must answer with a PRG redirect (guide 13 §"Validate
    // uploads"), so a refresh cannot re-submit the multipart body.
    assert.equal(response.status, 303, 'a stored upload must redirect')
    let location = response.headers.get('Location') ?? ''
    assert.ok(
      location.startsWith(routes.admin.uploadnew.index.href()),
      'the redirect must land on the upload page',
    )
    assert.match(location, /\?uploaded=1$/, 'the stored count must travel with the redirect')

    let page = await router.fetch(`${BASE}${location}`, {
      headers: { Cookie: session.cookie },
    })
    assert.equal(page.status, 200)
    let html = await page.text()
    assert.ok(
      html.includes('Datei erfolgreich im Dateisystem gespeichert.'),
      'success banner should confirm the filesystem write',
    )
    assert.ok(html.includes(name), 'the stored file should be listed by its original name')
    assert.ok(html.includes('data-download-link'), 'row should use the icon download action')
    assert.ok(html.includes('data-delete-form'), 'row should use the icon delete action')
    assert.ok(
      html.includes(`aria-label="${name} herunterladen"`),
      'the download icon should name the file for assistive tech',
    )
    assert.ok(
      html.includes(`aria-label="${name} löschen"`),
      'the delete icon should name the file for assistive tech',
    )

    let stored = await storedFileNamed(name)
    assert.ok(stored, 'the file should be indexed in upload_files')
    assert.equal(stored.mime_type, 'image/png')
    assert.equal(stored.size, PNG_BYTES.length)
    assert.ok(stored.storage_key.length > 0, 'the index row must carry the filesystem storage key')

    // The bytes live only in filesystem storage; the index row just points at them.
    let file = await uploadFiles.get(stored.storage_key)
    assert.ok(file, 'the storage key should resolve to a stored file')

    let download = await router.fetch(
      `${BASE}${routes.admin.uploadnew.download.href({ id: stored.id })}`,
      { headers: { Cookie: session.cookie } },
    )

    assert.equal(download.status, 200)
    assert.equal(download.headers.get('Content-Type'), 'image/png')
    assert.match(download.headers.get('Content-Disposition') ?? '', /^attachment;/)
    assert.equal(
      download.headers.get('Cache-Control'),
      'private, no-cache',
      'signed-in-only files must not be stored by shared caches',
    )
    assert.equal(download.headers.get('X-Content-Type-Options'), 'nosniff')
    let bytes = Buffer.from(await download.arrayBuffer())
    assert.ok(bytes.equals(PNG_BYTES), 'the download should return the stored bytes')
  })

  it('rejects an upload that would cross the per-user quota', async () => {
    let session = await createAuthCookieWithCsrf()
    if (!session) throw new Error('Could not create an admin session')

    let userResult = await pool.query(
      "SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1",
    )
    let userId = Number(userResult.rows[0]?.id)

    let firstForm = new FormData()
    firstForm.set('_csrf', session.csrfToken)
    firstForm.append(
      'file',
      new File([PNG_BYTES], `${TEST_FILE_PREFIX}quota-first.png`, { type: 'image/png' }),
    )
    await router.fetch(ACTION_URL, {
      method: 'POST',
      headers: { Cookie: session.cookie },
      body: firstForm,
    })

    let usedBytes = await sumUploadFileBytesForUser(db, userId)
    assert.equal(usedBytes, PNG_BYTES.length, 'the first upload should count against the quota')

    // One byte short of room for a second file of the same size: the pre-write
    // check still passes, so the authoritative post-write admission check has
    // to reject the file and remove the bytes it already streamed to disk.
    let previous = process.env.UPLOAD_FILES_PER_USER_QUOTA_BYTES
    process.env.UPLOAD_FILES_PER_USER_QUOTA_BYTES = String(usedBytes + PNG_BYTES.length - 1)
    try {
      let name = `${TEST_FILE_PREFIX}quota-second.png`
      let formData = new FormData()
      formData.set('_csrf', session.csrfToken)
      formData.append('file', new File([PNG_BYTES], name, { type: 'image/png' }))

      let response = await router.fetch(ACTION_URL, {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: formData,
      })

      assert.equal(response.status, 400)
      let html = await response.text()
      assert.ok(
        html.includes('Speicherkontingent'),
        'the rejection should explain the per-user quota',
      )
      assert.equal(
        await notFoundOrStored(name),
        true,
        'an over-quota upload must not be indexed or stored',
      )
      assert.equal(
        await sumUploadFileBytesForUser(db, userId),
        usedBytes,
        'a rejected upload must not grow the recorded usage',
      )
    } finally {
      if (previous === undefined) delete process.env.UPLOAD_FILES_PER_USER_QUOTA_BYTES
      else process.env.UPLOAD_FILES_PER_USER_QUOTA_BYTES = previous
    }
  })

  it('does not index a file when the staged write is interrupted', async (t) => {
    let session = await createAuthCookieWithCsrf()
    if (!session) throw new Error('Could not create an admin session')

    let name = `${TEST_FILE_PREFIX}interrupted.png`
    let formData = new FormData()
    formData.set('_csrf', session.csrfToken)
    formData.append('file', new File([PNG_BYTES], name, { type: 'image/png' }))

    // The real backend stages the bytes and only publishes them with atomic
    // renames; simulate the write dying mid-stream (disk full, process stop).
    t.mock.method(uploadFiles, 'set', async () => {
      throw new Error('simulated interrupted upload')
    })

    let response = await router.fetch(ACTION_URL, {
      method: 'POST',
      headers: { Cookie: session.cookie },
      body: formData,
    })

    assert.equal(response.status, 400)
    let html = await response.text()
    assert.ok(
      html.includes('Speichern fehlgeschlagen. Bitte versuchen Sie es erneut.'),
      'the interrupted write should be reported on the page',
    )
    assert.equal(
      await notFoundOrStored(name),
      true,
      'an interrupted write must not be indexed or published',
    )
  })

  it('removes a file whose bytes do not match its declared type', async () => {
    let session = await createAuthCookieWithCsrf()
    if (!session) throw new Error('Could not create an admin session')

    let name = `${TEST_FILE_PREFIX}mismatch.png`
    let formData = new FormData()
    formData.set('_csrf', session.csrfToken)
    formData.append('file', new File([Buffer.from('not a png')], name, { type: 'image/png' }))

    let response = await router.fetch(ACTION_URL, {
      method: 'POST',
      headers: { Cookie: session.cookie },
      body: formData,
    })

    assert.equal(response.status, 400)
    let html = await response.text()
    assert.ok(
      html.includes('Der Dateiinhalt passt nicht zum Dateityp.'),
      'the rejection should be explained on the page',
    )
    assert.equal(
      await notFoundOrStored(name),
      true,
      'a file that fails content validation must not be indexed or stored',
    )
  })

  it('rejects a file whose extension is not on the allowlist', async () => {
    let session = await createAuthCookieWithCsrf()
    if (!session) throw new Error('Could not create an admin session')

    let name = `${TEST_FILE_PREFIX}script.html`
    let formData = new FormData()
    formData.set('_csrf', session.csrfToken)
    formData.append(
      'file',
      new File([Buffer.from('<script>alert(1)</script>')], name, { type: 'text/html' }),
    )

    let response = await router.fetch(ACTION_URL, {
      method: 'POST',
      headers: { Cookie: session.cookie },
      body: formData,
    })

    assert.equal(response.status, 400)
    let html = await response.text()
    assert.ok(html.includes('Dateityp nicht erlaubt.'), 'the rejection should be explained')
    assert.equal(
      await notFoundOrStored(name),
      true,
      'the disallowed file must not be indexed or stored',
    )
  })

  it('deletes the index row and the filesystem object', async () => {
    let session = await createAuthCookieWithCsrf()
    if (!session) throw new Error('Could not create an admin session')

    let name = `${TEST_FILE_PREFIX}delete.png`
    let uploadForm = new FormData()
    uploadForm.set('_csrf', session.csrfToken)
    uploadForm.append('file', new File([PNG_BYTES], name, { type: 'image/png' }))
    await router.fetch(ACTION_URL, {
      method: 'POST',
      headers: { Cookie: session.cookie },
      body: uploadForm,
    })

    let stored = await storedFileNamed(name)
    assert.ok(stored, 'the fixture upload should be indexed')

    let formData = new FormData()
    formData.set('_csrf', session.csrfToken)

    let response = await router.fetch(
      `${BASE}${routes.admin.uploadnew.destroy.href({ id: stored.id })}`,
      {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: formData,
        redirect: 'manual',
      },
    )

    assert.equal(response.status, 303)
    assert.ok(
      (response.headers.get('Location') ?? '').startsWith(routes.admin.uploadnew.index.href()),
      'delete should redirect back to the upload page',
    )
    assert.equal(await notFoundOrStored(name), true, 'the index row must be deleted')
    assert.equal(
      await uploadFiles.get(stored.storage_key),
      null,
      'the filesystem object must be deleted',
    )
  })
})
