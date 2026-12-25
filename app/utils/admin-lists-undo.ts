/**
 * Addressed state for the server-confirmed inline undo row on `/admin/lists`.
 *
 * The delete handler stores the deleted row here (one-shot, consumed by the
 * redirect's grid render) so the server can render the undo notice without the
 * client reconstructing the row. `flashUntilRead` keeps the value under an
 * ordinary session key, so unrelated frame saves cannot clear it.
 */
export const LISTS_UNDO_KEY = 'admin-lists-undo'

/** Default countdown the client entry applies to a rendered undo notice. */
export const LISTS_UNDO_WINDOW_MS = 5000

export interface PendingListUndo {
  id: number
  title: string
}

export function parsePendingListUndo(value: unknown): PendingListUndo | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  let candidate = value as { id?: unknown; title?: unknown }
  if (typeof candidate.id !== 'number' || !Number.isSafeInteger(candidate.id) || candidate.id < 1) {
    return undefined
  }
  if (typeof candidate.title !== 'string') return undefined
  return { id: candidate.id, title: candidate.title }
}
