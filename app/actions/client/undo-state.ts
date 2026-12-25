/**
 * Addressed state for the server-confirmed inline undo row on `/admin/clients`.
 *
 * The delete handler stores the deleted row here (one-shot, consumed by the
 * redirect's grid render) so the server can render the undo notice without the
 * client reconstructing the row. `flashUntilRead` keeps the value under an
 * ordinary session key, so unrelated frame saves cannot clear it.
 */
export const CLIENT_UNDO_KEY = 'admin-clients-undo'

/** Default countdown the client entry applies to a rendered undo notice. */
export const CLIENT_UNDO_WINDOW_MS = 5000

export interface PendingClientUndo {
  id: number
  name: string
}

export function parsePendingClientUndo(value: unknown): PendingClientUndo | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  let candidate = value as { id?: unknown; name?: unknown }
  if (typeof candidate.id !== 'number' || !Number.isSafeInteger(candidate.id) || candidate.id < 1) {
    return undefined
  }
  if (typeof candidate.name !== 'string' || candidate.name.trim() === '') return undefined
  return { id: candidate.id, name: candidate.name }
}
