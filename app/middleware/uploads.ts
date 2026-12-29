import { formData } from 'remix/middleware/form-data'
import { FormDataParseError, type FileUpload } from 'remix/form-data-parser'
import { ContentType } from 'remix/headers/content-type'
import { redirect } from 'remix/response/redirect'
import type { Middleware } from 'remix/router'

import { db } from '../db.ts'
import { deleteUploads, insertUploadWithinTotalQuota } from '../data/uploads.ts'
import { getCurrentUserSafely } from '../utils/context.ts'
import { getRequestSignal } from '../utils/request-signal.ts'
import { addUploadedId, setUploadError, takeUploadedIds } from './upload-claim.ts'
import {
  createUploadFilesParser,
  discardStoredFilesCreatedByRequest,
  isMultipartForm,
  uploadLimitErrorCode,
} from './upload-files.ts'
import { isAllowedCsrfOrigin } from './skip-csrf.ts'
import { routes } from '../routes.ts'
import {
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_FILES,
  MAX_UPLOAD_REQUEST_BYTES,
  UPLOAD_TOO_LARGE_MESSAGE,
  normalizeMimeType,
  validateUploadMetadata,
} from '../utils/upload-validation.ts'

export { uploadLimitErrorCode }

/**
 * Body cap for ordinary (non-upload) form posts.
 *
 * The form parser is global because every urlencoded form reads
 * `context.formData`, and its default `maxTotalSize` is
 * `maxFiles * maxFileSize + 1 MiB` (~1 GiB with the upload constants). Without
 * an explicit cap, any unauthenticated multipart/urlencoded POST can make the
 * server buffer a gigabyte before routing, auth or CSRF run. Ordinary forms are
 * a few KiB, so 2 MiB is a generous ceiling.
 */
export const MAX_FORM_BODY_BYTES = 2 * 1024 * 1024

/**
 * A request body that the global form parser would read (method + media type).
 *
 * Mirrors the vendor `formData()` dispatch exactly: it parses `multipart/*`
 * (not only `multipart/form-data`) and urlencoded bodies. Checking the parsed
 * media type keeps the pre-parse guard/budget predicates in step with the
 * parser, so a `multipart/mixed` (or other `multipart/*`) POST to an upload
 * action cannot select the storage parser while skipping the Content-Length
 * cap, auth check, and origin guard.
 */
function isFormRequest(request: Request): boolean {
  if (request.method === 'GET' || request.method === 'HEAD') return false
  let mediaType = ContentType.from(request.headers.get('Content-Type')).mediaType?.toLowerCase()
  return (
    mediaType?.startsWith('multipart/') === true ||
    mediaType === 'application/x-www-form-urlencoded'
  )
}

/** Declared body length, or null when it is absent/not a non-negative integer. */
function declaredContentLength(request: Request): number | null {
  let value = request.headers.get('Content-Length')
  if (value == null) return null
  let length = Number(value)
  return Number.isFinite(length) && length >= 0 ? length : null
}

/** Reject before the parser allocates anything for the body. */
function payloadTooLargeResponse(): Response {
  return new Response('Anfrage zu groß.', {
    status: 413,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/plain; charset=utf-8',
    },
  })
}

/** A malformed form body is a client error; keep it out of the 500 boundary. */
function invalidFormDataResponse(): Response {
  let headers = new Headers({
    'Cache-Control': 'no-store',
    'Content-Type': 'text/html; charset=utf-8',
  })
  return new Response(
    `<!doctype html>
<html lang="de">
  <head><meta charset="utf-8"><title>Ungültige Formulardaten</title></head>
  <body>
    <h1>Ungültige Formulardaten</h1>
    <p>Die übermittelten Formulardaten konnten nicht gelesen werden. Bitte versuchen Sie es erneut.</p>
  </body>
</html>`,
    { status: 400, headers },
  )
}

/**
 * Validate a single upload without throwing. Returns a German rejection message
 * when the file must be declined, or `null` to accept it. The handler records
 * the message through the request scope instead of throwing, so a bad file
 * renders the banner on the uploads page rather than an uncaught exception.
 */
function fileUploadErrorMessage(file: FileUpload): string | null {
  return validateUploadMetadata(file)
}

async function uploadHandler(file: FileUpload): Promise<string | void> {
  // A browser submits an untouched <input type="file"> as a file part with an
  // empty filename. Guide 13 §"Accept file uploads" says to ignore empty file
  // inputs; treating it as an unknown extension reports a false type error.
  if (file.fieldName !== 'file' || file.name === '') return

  let validationError = fileUploadErrorMessage(file)
  if (validationError != null) {
    setUploadError(validationError)
    return
  }

  let chunks: Buffer[] = []
  let totalBytes = 0
  // `for await` yields `Uint8Array` chunks and cancels the stream on early
  // return, so no non-null assertion on a possibly-done read is needed.
  for await (let value of file.stream()) {
    let chunk = Buffer.from(value)
    totalBytes += chunk.length
    if (totalBytes > MAX_UPLOAD_BYTES) {
      setUploadError(UPLOAD_TOO_LARGE_MESSAGE)
      return
    }
    chunks.push(chunk)
  }
  let data = Buffer.concat(chunks)

  // Global and per-user storage quota. The checks and insert share one
  // transaction under the quota advisory locks; returning without storing (and
  // without throwing — a throw inside the handler rejects formData() and
  // becomes a 500) leaves uploadedId unset, so the uploads action renders the
  // banner. The owner is recorded at insert time so a file cannot consume the
  // global quota unowned if parsing aborts before the action runs.
  let ownerId = getCurrentUserSafely()?.id ?? null
  let inserted: Awaited<ReturnType<typeof insertUploadWithinTotalQuota>>
  try {
    inserted = await insertUploadWithinTotalQuota(db, {
      filename: file.name,
      mimeType: normalizeMimeType(file.type),
      buffer: data,
      size: data.length,
      uploadedBy: ownerId,
      now: Date.now(),
    })
  } catch (error) {
    // A request abort is cancellation, not a storage failure; let the parser
    // stop and the router settle the aborted request.
    if (getRequestSignal()?.aborted) throw error
    if (process.env.NODE_ENV !== 'test') {
      console.error('Failed to store uploaded file', error)
    }
    setUploadError('Upload fehlgeschlagen. Bitte versuchen Sie es erneut.')
    return
  }
  if (!inserted.ok) {
    setUploadError('Das Speicherkontingent für Datei-Uploads ist erschöpft.')
    return
  }
  addUploadedId(inserted.id)
  return inserted.id
}

/**
 * Remove rows stored during this upload request that the action did not claim.
 * The parse can fail mid-body, or a later middleware can short-circuit before
 * the action runs (CSRF 403, method-override 405); without this, accepted parts
 * stay as owner-scoped rows consuming quota until the retention sweep.
 */
async function discardUploadsCreatedByRequest(): Promise<void> {
  let ids = takeUploadedIds()
    .map(Number)
    .filter((id) => Number.isSafeInteger(id) && id > 0)
  if (ids.length === 0) return
  try {
    await deleteUploads(db, ids)
  } catch (error) {
    if (process.env.NODE_ENV !== 'test') {
      console.error('Failed to discard uploads from rejected request', error)
    }
  }
}

const uploadsActionPath = routes.admin.uploads.action.href()
const uploadsIndexUrl = routes.admin.uploads.index.href()
const uploadNewActionPath = routes.admin.uploadnew.action.href()
const uploadNewIndexUrl = routes.admin.uploadnew.index.href()

/**
 * Read the auth state resolved by `loadAuth()` earlier in the root chain. The
 * guard fails closed when the auth middleware is absent (for example when a
 * unit test composes `uploadFormData()` on its own).
 */
function hasAuthenticatedUser(): boolean {
  try {
    return getCurrentUserSafely() != null
  } catch {
    return false
  }
}

/**
 * The filesystem streaming route is admin-only. Its auth check runs at the
 * action, but the parser runs globally and before it, so an authenticated
 * non-admin must be rejected here before a byte is written to disk.
 */
function hasAuthenticatedAdmin(): boolean {
  try {
    return getCurrentUserSafely()?.role === 'admin'
  } catch {
    return false
  }
}

/**
 * Pre-parse cross-origin guard for uploads. `skipCsrf()` still validates the
 * synchronizer token after parsing, but a cross-site form can carry the
 * victim's session cookie and would otherwise reach `uploadHandler` first.
 */
function isAllowedUploadOrigin(context: { url: URL; request: Request }): boolean {
  let fetchSite = context.request.headers.get('Sec-Fetch-Site')?.trim()
  if (
    fetchSite != null &&
    fetchSite !== '' &&
    fetchSite !== 'same-origin' &&
    fetchSite !== 'none'
  ) {
    return false
  }

  let origin = context.request.headers.get('Origin')
  if (origin != null) return isAllowedCsrfOrigin(origin, context)

  // Match csrf()'s fallback when browser provenance headers omit Origin: an
  // invalid Referer is rejected before the multipart parser writes anything.
  let referer = context.request.headers.get('Referer')
  if (referer != null && referer.trim() !== '') {
    try {
      return isAllowedCsrfOrigin(new URL(referer).origin, context)
    } catch {
      return false
    }
  }

  return true
}

/**
 * The upload-aware FormData middleware. It runs the streaming `formData()`
 * parser, but converts a multipart limit error (a file larger than the per-file
 * cap, too many files, etc.) on the uploads POST into a Post/Redirect/Get to
 * the uploads index carrying an `uploadError` code — instead of letting the
 * exception bubble to the top level as an uncaught 500.
 *
 * @returns A middleware compatible with the global chain.
 */
export function uploadFormData(): Middleware<{
  key: typeof FormData
  value: FormData
  property: 'formData'
}> {
  let parseUploadForm = formData({
    uploadHandler,
    maxFileSize: MAX_UPLOAD_BYTES,
    maxTotalSize: MAX_UPLOAD_REQUEST_BYTES,
    // Explicit so the advertised "bis zu 20 Dateien" and the parser's limit
    // cannot drift apart if the shared constant changes.
    maxFiles: MAX_UPLOAD_FILES,
  })

  // Non-upload multipart bodies (for example a JavaScript `fetch(FormData)`
  // against a regular form action) still need parsing, but must never reach
  // the storage handler. Only the uploads action gets the parser that writes
  // accepted files.
  let parseForm = formData({
    maxFileSize: MAX_UPLOAD_BYTES,
    maxFiles: MAX_UPLOAD_FILES,
    // See MAX_FORM_BODY_BYTES: never inherit the parser's ~1 GiB default.
    maxTotalSize: MAX_FORM_BODY_BYTES,
  })

  // Guide chapter 13, future entrypoint: each upload streams from the request
  // into the filesystem `uploadHandler`, so a large file is never buffered.
  let parseUploadNewForm = createUploadFilesParser()

  return async (context, next) => {
    let pathname = context.url.pathname
    let isUploadPath = pathname === uploadsActionPath || pathname === uploadNewActionPath
    // Only a multipart POST to an upload action may select a parser with a
    // storage `uploadHandler`. The router runs root middleware before dispatch,
    // so a PUT/PATCH/DELETE to the same pathname would otherwise reach storage
    // before CSRF/route matching rejects it. A urlencoded POST to the same
    // pathname is an ordinary form: it carries no file parts, so it keeps the
    // small body budget and never gets the upload-path auth/origin shortcut.
    let isForm = isFormRequest(context.request)
    let isMultipart = isMultipartForm(context.request)
    let isUploadRequest = context.method === 'POST' && isUploadPath
    let isUploadFileRequest = isUploadRequest && isMultipart
    let isUploadAction = isUploadFileRequest && pathname === uploadsActionPath
    let isUploadNewAction = isUploadFileRequest && pathname === uploadNewActionPath

    // Fast, pre-allocation rejection for a lying (or merely huge) Content-Length.
    // The parser's maxTotalSize still enforces the real size for chunked bodies.
    // Only multipart requests on an upload action may use the upload budget.
    if (isForm) {
      let limit = isUploadFileRequest ? MAX_UPLOAD_REQUEST_BYTES : MAX_FORM_BODY_BYTES
      let declared = declaredContentLength(context.request)
      if (declared != null && declared > limit) {
        return payloadTooLargeResponse()
      }
    }

    // The parser is global because it also feeds `context.formData` to every
    // urlencoded form. On an upload action, reject an unauthenticated form
    // request before `formData()` reads the body so it cannot fill storage or
    // make the parser buffer a large request. Auth runs earlier in the root
    // chain for exactly this guard; route-level requireAuth still owns the
    // normal login redirect.
    if (
      isForm &&
      isUploadRequest &&
      (!hasAuthenticatedUser() || (pathname === uploadNewActionPath && !hasAuthenticatedAdmin()))
    ) {
      return new Response('Unauthorized', {
        status: 401,
        headers: { 'Cache-Control': 'no-store' },
      })
    }

    // Guard every form request to an upload pathname, including non-POST
    // methods, so cross-site provenance can never reach any parser.
    if (isForm && isUploadPath && !isAllowedUploadOrigin(context)) {
      return new Response('Forbidden', {
        status: 403,
        headers: { 'Cache-Control': 'no-store' },
      })
    }

    let parse = parseForm
    if (isUploadNewAction) {
      parse = parseUploadNewForm
    } else if (isUploadAction) {
      parse = parseUploadForm
    }

    let discardUnclaimedUploads = isUploadFileRequest
      ? isUploadNewAction
        ? discardStoredFilesCreatedByRequest
        : discardUploadsCreatedByRequest
      : undefined

    try {
      let response = await parse(context, next)
      // The action drains the upload scope when it runs. Anything still in the
      // scope means a later middleware short-circuited before the action (for
      // example csrf() 403 or methodOverride() 405), so discard what the parser
      // already stored instead of returning a rejection with orphaned bytes.
      await discardUnclaimedUploads?.()
      return response
    } catch (error) {
      let limitCode = uploadLimitErrorCode(error)
      // Also covers parser errors after earlier files were accepted, plus any
      // downstream throw before the action could claim the stored entries.
      await discardUnclaimedUploads?.()
      if (isUploadFileRequest && limitCode != null) {
        // A file parsed before the offending part was stored, but its row was
        // just discarded above so no unclaimed upload consumes the quota.
        // Redirect so the banner is rendered on a GET — the same path the
        // frame reloads after a submitted form action.
        let indexUrl = isUploadNewAction ? uploadNewIndexUrl : uploadsIndexUrl
        return redirect(`${indexUrl}?uploadError=${limitCode}`, 303)
      }
      // A limit error on a non-upload form is a client error, not a malformed
      // body. `uploadLimitErrorCode` maps every parser limit error the vendor
      // throws. Guide 13 §"Limit upload size" classifies a file/total size cap
      // as 413, while too many files/parts or an oversized part header is a
      // malformed request (400).
      if (limitCode != null) {
        return limitCode === 'file_too_large' || limitCode === 'total_too_large'
          ? payloadTooLargeResponse()
          : invalidFormDataResponse()
      }
      // `parseFormData()` wraps an invalid multipart stream in a
      // `FormDataParseError` (the underlying `MultipartParseError` is its
      // cause). A malformed body is untrusted-input feedback, not a server
      // failure, so render a localized 400 rather than letting it hit onError
      // as a 500. Upload-handler errors are not wrapped and still surface.
      if (error instanceof FormDataParseError) {
        return invalidFormDataResponse()
      }
      throw error
    }
  }
}
