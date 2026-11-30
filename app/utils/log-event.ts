export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

/** The message-only sink `context.logger` exposes. */
export type LogSink = ((message: string) => void) | undefined

/**
 * Emit one structured log line through the request logger.
 *
 * `requestLogger()` parses a JSON string and preserves its fields, including
 * `level`; a plain string is recorded as `level: 'info'`. Passing an error
 * message as a plain string therefore hid real failures behind an info line.
 * This wrapper keeps the level and event name machine-readable while remaining
 * a no-op when no request logger is installed (unit tests, scripts).
 *
 * `level` and `event` are written last so a caller's `fields` cannot
 * accidentally override them.
 */
export function logEvent(
  logger: LogSink,
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
): void {
  logger?.(JSON.stringify({ ...fields, level, event }))
}
