// Editors only auto-discover a file named tsconfig.json, which excludes this
// entry and its Bun types; tsconfig.bun.json covers the CLI typecheck.
/// <reference types="bun" />

import * as fs from 'node:fs'

import { assetServer } from './app/assets.ts'
import { createNewappRouter } from './app/router.ts'
import { initializeAppDatabase, closeAppDatabase } from './app/db.ts'
import { mastra } from './app/actions/mastra/index.ts'
import { isTest } from './app/config.ts'
import { toBunCompatibleResponse } from './app/utils/bun-response.ts'
import { rewriteTrustedProxyOrigin } from './app/utils/hmr-proxy-origin.ts'
import {
  createServerHandler,
  renderServerError,
  reportServerError,
} from './app/utils/server-handler.ts'
import { configuredPublicOrigin } from './app/utils/public-origin.ts'
import { multiInstanceWarning } from './app/utils/multi-instance.ts'
import { setPendingRequestsSource } from './app/utils/metrics.ts'
import { closeAllSseChannels } from './app/utils/sse.ts'
import { startSessionMaintenance, stopSessionMaintenance } from './app/middleware/session.ts'

await initializeAppDatabase()
if (!isTest) {
  // See server.ts: scheduling and workflow recovery run only after the Mastra
  // workers start.
  await mastra.startWorkers()
}
startSessionMaintenance()

const REQUIRED_ENV = ['SESSION_SECRET', 'DATABASE_URL'] as const
for (let key of REQUIRED_ENV) {
  if (!process.env[key]) {
    throw new Error('Missing required environment variable: ' + key)
  }
}

const router = createNewappRouter()
const handleRequest = createServerHandler(router)

const port = process.env.PORT ? Number.parseInt(process.env.PORT, 10) : 44100
const hmrProxyPort = process.env.HMR_PROXY_PORT
  ? Number.parseInt(process.env.HMR_PROXY_PORT, 10)
  : null
const isHmr = process.env.REMIX_BUN_HMR === '1'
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
const hostname = process.env.HOST || (isProduction ? '0.0.0.0' : 'localhost')

function loadTls() {
  try {
    return {
      key: fs.readFileSync('key.pem'),
      cert: fs.readFileSync('cert.pem'),
    }
  } catch {
    console.error('Missing TLS certificate files (key.pem, cert.pem)')
    console.error('Generate self-signed certificates for your VPS IP:')
    console.error(
      '  openssl req -x509 -nodes -days 365 -newkey rsa:2048 -keyout key.pem -certout cert.pem -addext "subjectAltName = IP:<VPS_IP_ADDRESS>"',
    )
    return process.exit(1)
  }
}

const server = Bun.serve({
  port,
  hostname,
  development: !isProduction,
  // SSE channels (/notifications/events, chat/agent streams) stay open and
  // write a heartbeat every 30s (see app/utils/sse.ts). Bun's default 10s
  // idleTimeout kills such a stream mid-request and logs "Bun.serve() timed
  // out a request after 10 seconds", so give the socket room for the
  // heartbeat plus slow LLM gaps. The Node entry has no equivalent timeout.
  idleTimeout: 60,
  ...(isProduction ? { tls: loadTls() } : {}),
  fetch(request, runtime) {
    // requestIP() is the TCP socket address, so X-Client-Ip stays unspoofable
    // (mirrors the Node entry's serve() client.address).
    let clientIp = runtime.requestIP(request)?.address ?? ''
    let trustedRequest = rewriteTrustedProxyOrigin(request, isHmr)
    return handleRequest(trustedRequest, clientIp).then(toBunCompatibleResponse, (error) => {
      if (!(request.signal.aborted && error === request.signal.reason)) {
        reportServerError(error)
      }
      return toBunCompatibleResponse(renderServerError())
    })
  },
})
setPendingRequestsSource(() => server.pendingRequests)

if (isHmr) {
  import('remix/bun-hmr/runtime')
    .then((bunHmr) => bunHmr.emitServerReady())
    .catch((error) => console.error('Failed to emit server-ready signal', error))
}
console.log(
  'Server listening on ' +
    (isProduction ? 'https' : 'http') +
    '://' +
    hostname +
    ':' +
    (hmrProxyPort ?? server.port),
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

  let results = await Promise.allSettled([closeAppDatabase(), assetServer.close()])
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
