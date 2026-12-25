/**
 * Addressed state for the server-confirmed inline undo rows on the
 * /verwaltung grids (offerings, appointments, offering configurations).
 *
 * The delete handler stores the deleted row here (one-shot, consumed by the
 * redirect's grid render) so the server can render the undo notice without the
 * client reconstructing the row. `flashUntilRead` keeps the value under an
 * ordinary session key, so unrelated frame saves cannot clear it.
 */

export const OFFERING_CONFIGS_UNDO_KEY = 'verwaltung-offering-configs-undo'
export const OFFERINGS_UNDO_KEY = 'verwaltung-offerings-undo'
export const APPOINTMENTS_UNDO_KEY = 'verwaltung-appointments-undo'
export const VERWALTUNG_RESTORE_FOCUS_KEY = 'verwaltung-restore-focus'

/** Default countdown the client entry applies to a rendered undo notice. */
export const VERWALTUNG_UNDO_WINDOW_MS = 5000

/** One-shot id of the row restored by the previous undo POST, consumed by the grid GET. */
export function parsePendingRestoreFocus(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

export interface PendingRowUndo {
  id: number
  label: string
}

export function parsePendingRowUndo(value: unknown): PendingRowUndo | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  let candidate = value as { id?: unknown; label?: unknown }
  if (typeof candidate.id !== 'number' || !Number.isSafeInteger(candidate.id) || candidate.id < 1) {
    return undefined
  }
  if (typeof candidate.label !== 'string' || candidate.label.trim() === '') return undefined
  return { id: candidate.id, label: candidate.label }
}
