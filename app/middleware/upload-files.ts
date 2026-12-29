import { AsyncLocalStorage } from 'node:async_hooks'
import {
  MaxFilesExceededError,
  MaxFileSizeExceededError,
  MaxHeaderSizeExceededError,
  MaxPartsExceededError,
  MaxTotalSizeExceededError,
  type FileUpload,
} from 'remix/form-data-parser/future'
import { formData } from 'remix/middleware/form-data/future'
import { ContentType } from 'remix/headers/content-type'
import type { Middleware } from 'remix/router'

import { db } from '../db.ts'
import {
  deleteUploadFileByStorageKey,
  insertUploadFileWithinUserQuota,
  sumUploadFileBytes,
  sumUploadFileBytesForUser,
  uploadFilesPerUserQuotaBytes,
  uploadFilesTotalQuotaBytes,
} from '../data/upload-files.ts'
import { uploadFiles } from '../storage.ts'
import { getCurrentUserSafely } from '../utils/context.ts'
import { getRequestSignal } from '../utils/request-signal.ts'
import {
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_FILES,
  MAX_UPLOAD_REQUEST_BYTES,
  extensionOf,
  formatBytes,
  normalizeMimeType,
  validateUploadMetadata,
} from '../utils/upload-validation.ts'

/** Form field every file input on the streaming upload page uses. */
export const UPLOAD_FILES_FIELD = 'file'

const STORE_FAILED_MESSAGE = 'Speichern fehlgeschlagen. Bitte versuchen Sie es erneut.'
const CONTENT_MISMATCH_MESSAGE = 'Der Dateiinhalt passt nicht zum Dateityp.'
const QUOTA_EXCEEDED_MESSAGE = 'Das Speicherkontingent für Datei-Uploads ist erschöpft.'
const QUOTA_CHECK_FAILED_MESSAGE =
  'Der belegte Speicher konnte nicht geprüft werden. Bitte versuchen Sie es erneut.'

/**
 * Rejection copy for the configurable per-user cap. Built per call so the
 * message always names the limit actually enforced (the value is read from the
 * environment at request time).
 */
function userQuotaExceededMessage(): string {
  return `Der Upload überschreitet Ihr Speicherkontingent von ${formatBytes(uploadFilesPerUserQuotaBytes())}.`
}

type UploadFilesState = { keys: string[]; error: string | null }

const stateStorage = new AsyncLocalStorage<UploadFilesState>()

/**
 * Establishes the per-request scope the streaming `uploadHandler` records its
 * server-generated storage keys and rejection message in. It MUST run before
 * the parser (see `app/middleware/root.ts`).
 *
 * The action reads keys from this scope instead of trusting the `file` form
 * value: the handler's return value becomes an ordinary form field that a
 * client could also submit by hand, and only keys stored by this request may
 * be reported as uploaded.
 */
export function uploadFilesScope(): Middleware {
  return (_context, next) => stateStorage.run({ keys: [], error: null }, next)
}

/** Drain the storage keys written during this request, in parse order. */
export function takeStoredFileKeys(): string[] {
  let state = stateStorage.getStore()
  if (!state) return []
  let keys = state.keys
  state.keys = []
  return keys
}

/** Drain the rejection message recorded by the upload handler, if any. */
export function takeUploadFilesError(): string | null {
  let state = stateStorage.getStore()
  if (!state) return null
  let error = state.error
  state.error = null
  return error
}

/**
 * Remove files indexed and written during this upload request that the action
 * did not claim. Covers parser limit/malformed-body errors and later middleware
 * short-circuits (CSRF 403, method-override 405) that prevent the action from
 * running; the action drains the scope on success, making this a no-op.
 */
export async function discardStoredFilesCreatedByRequest(): Promise<void> {
  let keys = takeStoredFileKeys()
  for (let key of keys) {
    try {
      await deleteUploadFileByStorageKey(db, key)
    } catch (error) {
      if (process.env.NODE_ENV !== 'test') {
        console.error('Failed to discard stored upload file row', error)
      }
    }
    await removeStoredFile(key)
  }
}

/**
 * Shared `Content-Type` check used by the upload routes and their controller.
 * Uses the vendor parser's media-type parsing so parameters, casing, and
 * whitespace match what `formData()` actually accepts.
 */
export function isMultipartForm(request: Request): boolean {
  let mediaType = ContentType.from(request.headers.get('Content-Type')).mediaType?.toLowerCase()
  return mediaType?.startsWith('multipart/') ?? false
}

/**
 * Map a multipart limit error to the stable code carried in `?uploadError=`.
 * The stable and `/future` parser subpaths re-export the same error classes, so
 * one mapping covers both the `bytea` route and the streaming filesystem route.
 */
export function uploadLimitErrorCode(error: unknown): string | null {
  if (error instanceof MaxFileSizeExceededError) return 'file_too_large'
  if (error instanceof MaxFilesExceededError) return 'too_many_files'
  if (error instanceof MaxTotalSizeExceededError) return 'total_too_large'
  if (error instanceof MaxPartsExceededError) return 'too_many_parts'
  if (error instanceof MaxHeaderSizeExceededError) return 'header_too_large'
  return null
}

/** Build the streaming multipart parser used by the `/admin/uploadnew` action. */
export function createUploadFilesParser(): Middleware<{
  key: typeof FormData
  value: FormData
  property: 'formData'
}> {
  return formData({
    uploadHandler: storeUploadedFile,
    maxFileSize: MAX_UPLOAD_BYTES,
    // The parser's default is `maxFiles * maxFileSize + 1 MiB`; keep the same
    // whole-body budget as the buffered route so multipart framing does not
    // reject a full batch of maximum-size files.
    maxTotalSize: MAX_UPLOAD_REQUEST_BYTES,
    maxFiles: MAX_UPLOAD_FILES,
  })
}

/**
 * Stream a single upload straight to filesystem storage (chapter 13's future
 * `formData()` flow). Returns the storage key for the form, or nothing when the
 * file was rejected.
 *
 * The future `FileUpload` can only be read once and cannot be sliced, so the
 * declared name/type are validated up front and the stored bytes are inspected
 * afterwards. A file that fails the content or quota check is removed again.
 */
async function storeUploadedFile(upload: FileUpload): Promise<string | void> {
  if (upload.fieldName !== UPLOAD_FILES_FIELD) return
  // An empty file input submits a part with an empty name; there is nothing to
  // store and it must not become a rejected "file".
  if (upload.name === '') return

  let rejection = validateUploadMetadata(upload)
  if (rejection != null) {
    setUploadFilesError(rejection)
    return
  }

  // The owner is the quota subject for the per-user limit and the
  // `upload_files.uploaded_by` value; read it once so the pre-check and the
  // insert can never disagree.
  let ownerId = getCurrentUserSafely()?.id ?? null

  // Check both quotas before reading the body. When either is exhausted the
  // handler returns without consuming the part, so nothing is written.
  let usedBytes = await quotaBytesBeforeWrite(ownerId)
  if (usedBytes == null) return

  let extension = extensionOf(upload.name) as string
  let key = crypto.randomUUID()

  try {
    // `set()` streams the upload to disk; nothing is buffered in memory. The
    // cast bridges Bun's global `File` type (which adds `image()`) with the
    // vendor's runtime contract, which only reads metadata and `stream()`.
    await uploadFiles.set(key, upload as unknown as File)
  } catch (error) {
    // A limit violation aborts the stream mid-write and leaves a partial
    // entry behind. Remove it, then rethrow so `uploadFormData()` can turn the
    // parser error into the `?uploadError=` redirect.
    await removeStoredFile(key)
    if (uploadLimitErrorCode(error) != null) throw error
    // A request abort is cancellation; stop the parser instead of turning it
    // into a storage-failure banner on a request nobody is waiting for.
    if (getRequestSignal()?.aborted) throw error
    if (process.env.NODE_ENV !== 'test') {
      console.error('Failed to store uploaded file', error)
    }
    setUploadFilesError(STORE_FAILED_MESSAGE)
    return
  }

  // `set()` fully consumed the stream, so the size is known now. Re-check with
  // the new file included: the pre-check used the total before this write.
  if (usedBytes + upload.size > uploadFilesTotalQuotaBytes) {
    await removeStoredFile(key)
    setUploadFilesError(QUOTA_EXCEEDED_MESSAGE)
    return
  }

  if (!(await storedContentMatches(key, extension))) {
    await removeStoredFile(key)
    setUploadFilesError(CONTENT_MISMATCH_MESSAGE)
    return
  }

  // Index the file in Postgres so listing/quota/audit are queryable without a
  // BYTEA column. The insert re-checks the global total and the per-user quota
  // under the shared global advisory lock, then the per-user lock, so
  // concurrent uploads cannot both pass the pre-check and jointly exceed a
  // cap. A rejected or failed insert must remove the already-written file.
  let inserted: Awaited<ReturnType<typeof insertUploadFileWithinUserQuota>>
  try {
    inserted = await insertUploadFileWithinUserQuota(
      db,
      {
        storageKey: key,
        filename: upload.name,
        mimeType: normalizeMimeType(upload.type),
        size: upload.size,
        uploadedBy: ownerId,
        now: Date.now(),
      },
      uploadFilesPerUserQuotaBytes(),
    )
  } catch (error) {
    await removeStoredFile(key)
    if (getRequestSignal()?.aborted) throw error
    if (process.env.NODE_ENV !== 'test') {
      console.error('Failed to index uploaded file', error)
    }
    setUploadFilesError(STORE_FAILED_MESSAGE)
    return
  }

  if (!inserted.ok) {
    // The authoritative admission check rejected the file: either the owner's
    // or the global quota would be crossed once this file is counted. Drop the
    // stored bytes so a refused upload leaves no orphan.
    await removeStoredFile(key)
    setUploadFilesError(
      inserted.reason === 'per_user_quota' ? userQuotaExceededMessage() : QUOTA_EXCEEDED_MESSAGE,
    )
    return
  }

  addStoredFileKey(key)
  return key
}

/**
 * Read the bytes already recorded and reject when either quota is exhausted.
 * Returns the pre-write global total, or `null` after recording an error.
 * These are SQL aggregates over `upload_files`, not filesystem scans.
 */
async function quotaBytesBeforeWrite(ownerId: number | null): Promise<number | null> {
  let usedBytes = await storedBytes()
  if (usedBytes == null) {
    setUploadFilesError(QUOTA_CHECK_FAILED_MESSAGE)
    return null
  }
  if (usedBytes >= uploadFilesTotalQuotaBytes) {
    setUploadFilesError(QUOTA_EXCEEDED_MESSAGE)
    return null
  }

  if (ownerId != null) {
    let userBytes = await storedBytesForUser(ownerId)
    if (userBytes == null) {
      setUploadFilesError(QUOTA_CHECK_FAILED_MESSAGE)
      return null
    }
    if (userBytes >= uploadFilesPerUserQuotaBytes()) {
      setUploadFilesError(userQuotaExceededMessage())
      return null
    }
  }

  return usedBytes
}

function addStoredFileKey(key: string): void {
  let state = stateStorage.getStore()
  // The parser only runs behind `uploadFilesScope()`; leave the file in place
  // rather than losing data if the scope is ever misconfigured.
  if (state == null) return
  state.keys.push(key)
}

/**
 * Sum the metadata sizes of every stored entry. Returns `null` when storage
 * cannot be read, so the caller rejects the upload instead of writing blind.
 */
async function storedBytes(): Promise<number | null> {
  try {
    return await sumUploadFileBytes(db)
  } catch (error) {
    if (getRequestSignal()?.aborted) throw error
    if (process.env.NODE_ENV !== 'test') {
      console.error('Failed to measure filesystem upload storage', error)
    }
    return null
  }
}

/** Sum the metadata sizes one uploader has recorded; `null` when unreadable. */
async function storedBytesForUser(userId: number): Promise<number | null> {
  try {
    return await sumUploadFileBytesForUser(db, userId)
  } catch (error) {
    if (getRequestSignal()?.aborted) throw error
    if (process.env.NODE_ENV !== 'test') {
      console.error("Failed to measure the uploader's filesystem storage", error)
    }
    return null
  }
}

/** Read the stored file's head back from disk and compare it to its extension. */
async function storedContentMatches(key: string, extension: string): Promise<boolean> {
  try {
    let stored = await uploadFiles.get(key)
    if (stored == null) return false

    // 16 bytes cover the longest signature (RIFF…WEBP at offset 8) with room to
    // spare; the slice is lazy, so only that prefix is read.
    let head = new Uint8Array(await stored.slice(0, 16).arrayBuffer())
    return contentMatchesExtension(head, extension)
  } catch (error) {
    if (process.env.NODE_ENV !== 'test') {
      console.error('Failed to validate uploaded file', error)
    }
    return false
  }
}

function contentMatchesExtension(bytes: Uint8Array, extension: string): boolean {
  switch (extension) {
    case '.pdf':
      return startsWith(bytes, [0x25, 0x50, 0x44, 0x46]) // "%PDF"
    case '.png':
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])
    case '.jpg':
    case '.jpeg':
      return startsWith(bytes, [0xff, 0xd8, 0xff])
    case '.gif':
      return startsWith(bytes, [0x47, 0x49, 0x46, 0x38]) // "GIF8"
    case '.webp':
      return startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && asciiAt(bytes, 8, 'WEBP')
    default:
      // Plain-text families have no magic number; a NUL byte in the head is
      // enough to tell a text file from a binary payload.
      return !bytes.includes(0)
  }
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false
  return signature.every((byte, index) => bytes[index] === byte)
}

function asciiAt(bytes: Uint8Array, offset: number, value: string): boolean {
  if (bytes.length < offset + value.length) return false
  for (let index = 0; index < value.length; index++) {
    if (bytes[offset + index] !== value.charCodeAt(index)) return false
  }
  return true
}

/** Remove a partially written or rejected storage entry, ignoring absences. */
async function removeStoredFile(key: string): Promise<void> {
  try {
    await uploadFiles.remove(key)
  } catch {
    // Nothing was written (or the entry is already gone); the caller only
    // needs the side effect to have been attempted.
  }
}

function setUploadFilesError(message: string): void {
  let state = stateStorage.getStore()
  if (state == null) {
    throw new Error(
      'uploadFilesScope() must run before formData({ uploadHandler }); see app/middleware/root.ts',
    )
  }
  state.error = message
}
