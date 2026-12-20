/**
 * Shared appointment utility functions.
 *
 * Consolidates duplicated `readData()` and `formatDateRange()` logic
 * used by multiple appointment UI components.
 */

/**
 * Read appointment page data from the embedded JSON script tag.
 * Falls back to empty object if the element or content is missing.
 */
export function readAppointmentData(): Record<string, unknown> {
  try {
    let el = document.getElementById('appointment-data')
    if (!el) return {}
    return JSON.parse(el.textContent || '{}')
  } catch {
    return {}
  }
}

/**
 * Format a Monday-to-Sunday range of a given ISO week in the app's German
 * numeric date style.
 *
 * @param mondayMs - Epoch ms for Monday 00:00 UTC
 * @returns Formatted range like "14.12. – 20.12.2026"
 */
export function formatDateRange(mondayMs: number): string {
  if (!mondayMs) return ''
  let monday = new Date(mondayMs)
  let sunday = new Date(mondayMs + 6 * 86_400_000)
  let sameYear = monday.getUTCFullYear() === sunday.getUTCFullYear()
  let formatMonday = new Intl.DateTimeFormat('de-DE', {
    day: '2-digit',
    month: '2-digit',
    ...(sameYear ? {} : { year: 'numeric' as const }),
    timeZone: 'UTC',
  })
  let formatSunday = new Intl.DateTimeFormat('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  })
  return `${formatMonday.format(monday)} – ${formatSunday.format(sunday)}`
}
