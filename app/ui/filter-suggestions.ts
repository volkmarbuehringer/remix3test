/**
 * Normalize page-derived filter suggestions without reaching for a global cache
 * or another query: trim, drop blanks, and keep the first occurrence.
 */
export function dedupeFilterSuggestions(values: Iterable<string | null | undefined>): string[] {
  let suggestions: string[] = []
  let seen = new Set<string>()
  for (let raw of values) {
    let value = raw?.trim() ?? ''
    if (!value || seen.has(value)) continue
    seen.add(value)
    suggestions.push(value)
  }
  return suggestions
}

/** Keep capability suggestions short enough for a compact popup while still
 *  being an exact substring of the row's capabilities for the server search. */
const MAX_CAPABILITY_SUGGESTION_LENGTH = 80

export function shortCapabilitySuggestions(capabilities: string | null | undefined): string[] {
  if (!capabilities) return []
  return capabilities
    .split(/\r?\n|[,;]/)
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) =>
      value.length > MAX_CAPABILITY_SUGGESTION_LENGTH
        ? value.slice(0, MAX_CAPABILITY_SUGGESTION_LENGTH).trimEnd()
        : value,
    )
}
