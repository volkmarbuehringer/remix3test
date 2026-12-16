import { createFetchProxy } from 'remix/fetch-proxy'
import { createHmrReadyFetch, run } from 'remix/node-hmr'
import { serve, type FetchServer } from 'remix/node-fetch-server'

import { HMR_READY_TIMEOUT_MS, configuredPort } from './hmr-config.ts'
import { createHmrFetch } from './hmr-ready.ts'

const readyTimeoutMs = HMR_READY_TIMEOUT_MS

const hmrProxyPort = configuredPort('PORT', process.env.PORT, 44100)
const appPort = configuredPort('APP_PORT', process.env.APP_PORT, hmrProxyPort + 1)

let shuttingDown = false
let hmrProxyServer: FetchServer | undefined
let hmrRunner: ReturnType<typeof run> | undefined

process.on('SIGINT', () => {
  void shutdown()
})
process.on('SIGTERM', () => {
  void shutdown()
})

// Listen before spawning the app server so an occupied proxy port fails with
// one clear error instead of also failing the child with EPIPE.
try {
  let hmrProxyFetch: ((request: Request) => Promise<Response>) | undefined

  hmrProxyServer = await serve({
    port: hmrProxyPort,
    hostname: '127.0.0.1',
    fetch(request) {
      // Serve the same-origin EventSource directly from the runner so streams
      // attach before the child is ready and without a second loopback port.
      let eventResponse = hmrRunner?.fetch?.(request)
      if (eventResponse) return eventResponse
      if (!hmrProxyFetch) return new Response(null, { status: 503 })
      return hmrProxyFetch(request)
    },
  })

  if (!shuttingDown) {
    hmrRunner = run('server.ts', {
      env: {
        ...process.env,
        PORT: String(appPort),
        HMR_PROXY_PORT: String(hmrProxyServer.port),
        HOST: '127.0.0.1',
      },
      nodeArgs: ['--import', 'remix/node-tsx', '--import', 'remix/component-hmr/node'],
      browserHmrChannel: 'fetch',
    })

    // `createHmrReadyFetch()` waits for `runner.ready()` without a bound. The
    // wrapper bounds that wait so a restart that never becomes ready still yields
    // the 503 below.
    let proxyFetch = createFetchProxy(`http://127.0.0.1:${appPort}`, {
      xForwardedHeaders: true,
    })
    hmrProxyFetch = createHmrFetch(createHmrReadyFetch, hmrRunner, proxyFetch, { readyTimeoutMs })
  }
} catch (error) {
  console.error(`Failed to start HMR on http://127.0.0.1:${hmrProxyPort}:`, error)
  await shutdown(1)
}

async function shutdown(exitCode = 0) {
  if (shuttingDown) return
  shuttingDown = true

  try {
    await hmrProxyServer?.stop(true)
    await hmrRunner?.close()
  } finally {
    process.exit(exitCode)
  }
}
