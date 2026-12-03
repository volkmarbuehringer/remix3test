/**
 * Resolve a whitelisted ORDER BY expression. The maps are plain object
 * literals, so an inherited key such as `__proto__` or `toString` must not
 * resolve to a prototype member that would then be interpolated into SQL.
 * Only an own string property is a valid sort target.
 */
export function orderByExpression(
  columns: Record<string, string>,
  column: string | undefined,
): string | undefined {
  if (column === undefined || !Object.hasOwn(columns, column)) return undefined

  let expression = columns[column]
  return typeof expression === 'string' ? expression : undefined
}

/**
 * Turn a grid sort direction into the SQL keyword interpolated into ORDER BY.
 * Unknown runtime values still throw instead of reaching SQL, even though every
 * current call site is typed `'asc' | 'desc'`.
 */
export function toSqlOrderDirection(direction: unknown): 'ASC' | 'DESC' {
  let normalized = typeof direction === 'string' ? direction.toLowerCase() : direction

  if (normalized === 'asc') return 'ASC'
  if (normalized === 'desc') return 'DESC'

  throw new TypeError('Invalid order by direction: expected "asc" or "desc"')
}
