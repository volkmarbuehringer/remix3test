/**
 * Addressed state for the server-confirmed inline undo row on `/admin/messages`.
 *
 * The delete handler stores the deleted row here (one-shot, consumed by the
 * redirect's grid render) so the server can render the undo notice without the
 * client reconstructing the row. `flashUntilRead` keeps the value under an
 * ordinary session key, so unrelated frame saves cannot clear it.
 */
export const MESSAGES_UNDO_KEY = 'admin-messages-undo'

/** Default countdown the client entry applies to a rendered undo notice. */
export const MESSAGES_UNDO_WINDOW_MS = 5000

/** Fallback displayed for a message whose sender account was deleted. */
const DELETED_SENDER_LABEL = 'Gelöschter Nutzer'

export interface PendingMessageUndo {
  id: number
  preview: string
  senderLabel: string
}

/** Short preview shared by the grid row, delete action and undo notice. */
export function messagePreview(content: string): string {
  return content.length > 60 ? `${content.slice(0, 60)}\u2026` : content
}

/** Sender label shared by the grid row and the undo notice. */
export function messageSenderLabel(senderName: string | null | undefined): string {
  return senderName ?? DELETED_SENDER_LABEL
}

export function parsePendingMessageUndo(value: unknown): PendingMessageUndo | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  let candidate = value as { id?: unknown; preview?: unknown; senderLabel?: unknown }
  if (typeof candidate.id !== 'number' || !Number.isSafeInteger(candidate.id) || candidate.id < 1) {
    return undefined
  }
  if (typeof candidate.preview !== 'string' || typeof candidate.senderLabel !== 'string') {
    return undefined
  }
  return { id: candidate.id, preview: candidate.preview, senderLabel: candidate.senderLabel }
}
