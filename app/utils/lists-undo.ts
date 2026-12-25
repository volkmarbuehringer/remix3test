/**
 * Addressed state for the server-confirmed inline undo notice in the `/lists`
 * sidebar.
 *
 * The delete handler stores the deleted list here (one-shot, consumed by the
 * redirect's `/lists` render) so the server can render the undo notice without
 * the client reconstructing the row. `flashUntilRead` keeps the value under an
 * ordinary session key, so unrelated frame saves cannot clear it.
 */
export const LISTS_SIDEBAR_UNDO_KEY = 'lists-sidebar-undo'

/** Default countdown the client entry applies to a rendered undo notice. */
export const LISTS_SIDEBAR_UNDO_WINDOW_MS = 5000

export interface PendingSidebarListUndo {
  id: number
  title: string
  description: string
}

export function parsePendingSidebarListUndo(value: unknown): PendingSidebarListUndo | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  let candidate = value as { id?: unknown; title?: unknown; description?: unknown }
  if (typeof candidate.id !== 'number' || !Number.isSafeInteger(candidate.id) || candidate.id < 1) {
    return undefined
  }
  if (typeof candidate.title !== 'string' || typeof candidate.description !== 'string') {
    return undefined
  }
  return { id: candidate.id, title: candidate.title, description: candidate.description }
}
