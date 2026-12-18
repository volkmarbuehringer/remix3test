import * as fs from 'node:fs'
import { serve, type ClientAddress } from 'remix/node-fetch-server'

import { assetServer } from './app/assets.ts'
import { createNewappRouter } from './app/router.ts'
import { initializeAppDatabase, closeAppDatabase } from './app/db.ts'
import { mastra } from './app/actions/mastra/index.ts'
import { isTest } from './app/config.ts'
import { createServerHandler, handleServerError } from './app/utils/server-handler.ts'
import { configuredPublicOrigin } from './app/utils/public-origin.ts'
import { multiInstanceWarning } from './app/utils/multi-instance.ts'
import { setPendingRequestsSource } from './app/utils/metrics.ts'
import { closeAllSseChannels } from './app/utils/sse.ts'
import { startSessionMaintenance, stopSessionMaintenance } from './app/middleware/session.ts'

await initializeAppDatabase()
if (!isTest) {
  // Mastra does not start its scheduler/worker loop on construction. The
  // booking-reminder workflow's cron only fires (and stopped workflows only
  // recover) once the in-process workers are started.
  await mastra.startWorkers()
}
startSessionMaintenance()

const REQUIRED_ENV = ['SESSION_SECRET', 'DATABASE_URL'] as const
for (let key of REQUIRED_ENV) {
  if (!process.env[key]) {
    throw new Error(`Missing required environment variable: ${key}`)
  }
}

const router = createNewappRouter()

const port = process.env.PORT ? Number.parseInt(process.env.PORT, 10) : 44100
const hmrProxyPort = process.env.HMR_PROXY_PORT
  ? Number.parseInt(process.env.HMR_PROXY_PORT, 10)
  : null
const isHmr = process.env.REMIX_NODE_HMR === '1'

const handleRequest = createServerHandler(router)

const isProduction = process.env.NODE_ENV === 'production'

const multiInstance = multiInstanceWarning()
if (multiInstance) {
  console.warn(multiInstance)
}

if (isProduction && configuredPublicOrigin() === undefined) {
  console.warn(
    '[config] No trusted public origin: set PUBLIC_ORIGIN or write the current URL to ' +
      'tmp/public-origin. Password-reset and verification emails will fail until then ' +
      '(the Host header is never trusted for links).',
  )
}

const host = process.env.HOST || (isProduction ? '0.0.0.0' : 'localhost')

let tls: { key: Buffer; cert: Buffer } | undefined = undefined
if (isProduction) {
  try {
    tls = {
      key: fs.readFileSync('key.pem'),
      cert: fs.readFileSync('cert.pem'),
    }
  } catch {
    console.error('Missing TLS certificate files (key.pem, cert.pem)')
    console.error('Generate self-signed certificates for your VPS IP:')
    console.error('  openssl req -x509 -nodes -days 365 -newkey rsa:2048 \\')
    console.error('    -keyout key.pem -certout cert.pem \\')
    console.error('    -addext "subjectAltName = IP:<VPS_IP_ADDRESS>"')
    process.exit(1)
  }
}

const server = await serve({
  port,
  hostname: host,
  trustProxy: isHmr,
  ...(tls ? { tls } : {}),
  fetch: (request: Request, client: ClientAddress) => handleRequest(request, client.address),
  onError: handleServerError,
})
setPendingRequestsSource(() => server.pendingRequests)

if (isHmr) {
  import('remix/node-hmr/runtime')
    .then((nodeHmr) => nodeHmr.emitServerReady())
    .catch((error) => console.error('Failed to emit server-ready signal', error))
}
console.log(
  `Server listening on ${isProduction ? 'https' : 'http'}://${host}:${hmrProxyPort ?? server.port}`,
)
if (!isProduction) {
  console.log('')
  console.log('Demo accounts (passwords: SEED_ADMIN_PASSWORD / SEED_USER_PASSWORD in .env):')
  console.log('  Admin:    admin@newapp.com')
  console.log('  Customer: user@newapp.com')
  console.log('')
}

const SHUTDOWN_TIMEOUT_MS = 10_000

let shuttingDown = false

async function shutdown(reason: string) {
  if (shuttingDown) {
    await server.stop(true).catch((error) => {
      console.error('[shutdown] failed to force-close connections:', error)
    })
    return
  }
  shuttingDown = true
  console.log(`[shutdown] ${reason}: draining connections`)
  stopSessionMaintenance()
  // End idle SSE responses now: they never finish on their own and would
  // otherwise pin the drain until the force-close timeout on every HMR restart.
  closeAllSseChannels()

  let timer = setTimeout(() => {
    console.warn('[shutdown] drain timed out; closing remaining connections')
    void server.stop(true).catch((error) => {
      console.error('[shutdown] failed to force-close connections:', error)
    })
  }, SHUTDOWN_TIMEOUT_MS)
  timer.unref()

  try {
    await server.stop()
  } catch (error) {
    console.error('[shutdown] failed to drain connections:', error)
  } finally {
    clearTimeout(timer)
  }

  if (!isTest) {
    try {
      await mastra.stopWorkers()
    } catch (error) {
      console.error('[shutdown] failed to stop Mastra workers:', error)
    }
  }

  let results = await Promise.allSettled([assetServer.close(), closeAppDatabase()])
  let failed = results.find((result) => result.status === 'rejected')
  if (failed) {
    console.error('[shutdown] cleanup failed:', failed.reason)
    process.exit(1)
  }
  process.exit(0)
}

process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))

if (isHmr) {
  process.on('disconnect', () => void shutdown('disconnect'))
}
