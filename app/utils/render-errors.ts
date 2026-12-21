/**
 * Tracks render failures already reported by `render({ onError })`.
 *
 * A pre-shell render failure reaches both hooks by design: `render()` reports
 * it to `onError` and then rejects `router.fetch()`, so the server boundary's
 * `onError` receives the same error object. Guide 14 §"Report streaming render
 * failures" warns against double-alerting on that error; the server boundary
 * consumes this marker before deciding whether to log again, while still
 * answering with the app 500 card.
 */
const reportedRenderErrors = new WeakSet<object>()

function isTrackable(value: unknown): value is object {
  return (typeof value === 'object' && value !== null) || typeof value === 'function'
}

/** Report a render failure through the render middleware's `onError` hook. */
export function reportRenderError(error: unknown): void {
  if (isTrackable(error)) reportedRenderErrors.add(error)
  console.error(error)
}

/**
 * Returns true once for an error already reported by the render hook, removing
 * the marker so the same object can be reported again if it is ever reused.
 */
export function consumeReportedRenderError(error: unknown): boolean {
  if (!isTrackable(error) || !reportedRenderErrors.has(error)) return false
  reportedRenderErrors.delete(error)
  return true
}
