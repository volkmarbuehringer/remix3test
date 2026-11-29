/**
 * Detects a runtime that would run more than one app process.
 *
 * The deployment is intentionally single-process: sessions, SSE subscribers,
 * rate limits and uploads are process-local (see
 * `docs/adr-004-single-node-deployment.md`). A second worker is a correctness
 * bug, so surface it at boot instead of letting it fail subtly at runtime.
 */
export function multiInstanceWarning(env: NodeJS.ProcessEnv = process.env): string | null {
  let concurrency = Number(env.WEB_CONCURRENCY ?? '1')
  let pm2Instance = env.NODE_APP_INSTANCE
  let manyWorkers = Number.isFinite(concurrency) && concurrency > 1
  if (!manyWorkers && pm2Instance === undefined) return null

  return (
    '[config] multi-instance runtime detected (WEB_CONCURRENCY/NODE_APP_INSTANCE): ' +
    'sessions, SSE, rate limits and uploads are process-local, so run exactly one ' +
    'app process. See docs/adr-004-single-node-deployment.md.'
  )
}
