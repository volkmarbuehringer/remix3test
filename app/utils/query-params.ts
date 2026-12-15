/**
 * Parsers for untrusted pagination values.
 *
 * Grids pass these straight into `LIMIT`/`OFFSET`. `Number('1e30')` is finite
 * and `Number('1.5')` is a number, but neither is a safe integer and Postgres
 * rejects both as a bigint (`invalid input syntax for type bigint`), turning
 * `?offset=1e30` into a 500. `Number.isFinite` is therefore not a sufficient
 * guard here: only a non-negative safe integer is accepted.
 */

/** Parse an integer query parameter; blank, fractional, and unsafe values are undefined. */
export function parseIntegerParam(raw: string | null | undefined): number | undefined {
  if (raw == null || raw.trim() === '') return undefined
  let value = Number(raw)
  return Number.isSafeInteger(value) ? value : undefined
}

/** Parse a grid offset; anything that is not a non-negative safe integer is 0. */
export function parseOffsetParam(raw: string | null | undefined): number {
  let value = parseIntegerParam(raw)
  return value !== undefined && value > 0 ? value : 0
}

/** Parse a 1-based page number; anything that is not a safe integer ≥ 1 is 1. */
export function parsePageParam(raw: string | null | undefined): number {
  let value = parseIntegerParam(raw)
  return value !== undefined && value >= 1 ? value : 1
}

/**
 * Parse a row-limit query parameter; anything that is not a positive safe
 * integer falls back to `defaultValue`, and larger values clamp to `max`.
 */
export function parseLimitParam(
  raw: string | null | undefined,
  defaultValue: number,
  max: number,
): number {
  let value = parseIntegerParam(raw)
  if (value === undefined || value < 1) return Math.min(defaultValue, max)
  return Math.min(value, max)
}

/**
 * Parse an epoch-millisecond query parameter. The value must be a safe integer
 * that survives `new Date(value)` (otherwise `toISOString()` throws); anything
 * else is ignored rather than reaching SQL as `NaN` or an out-of-range bigint.
 */
export function parseTimestampParam(raw: string | null | undefined): number | undefined {
  let value = parseIntegerParam(raw)
  if (value === undefined) return undefined
  return Number.isNaN(new Date(value).getTime()) ? undefined : value
}
