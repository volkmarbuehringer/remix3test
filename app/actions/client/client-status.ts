/**
 * Client rows are stored with the canonical `Active`/`Inactive` values, but
 * imported data and the Go service have returned other casings. Normalise at
 * the display/action boundary so "active" cannot render or toggle as inactive.
 */
export function clientStatusIsActive(status: string): boolean {
  return status.trim().toLowerCase() === 'active'
}

export function clientStatusLabel(status: string): string {
  let normalized = status.trim().toLowerCase()
  if (normalized === 'active') return 'Aktiv'
  if (normalized === 'inactive') return 'Inaktiv'
  return status
}
