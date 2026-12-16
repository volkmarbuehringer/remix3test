import { createFetchProxy } from 'remix/fetch-proxy'
import { run } from 'remix/node-hmr'
import { serve, type FetchServer } from 'remix/node-fetch-server'

import { createHmrFetch } from './hmr-ready.ts'

const readyTimeoutMs = 30_000

function configuredPort(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback
  let port = Number.parseInt(value, 10)
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new TypeError(`Invalid ${name} port: ${value}`)
  }
  return port
}

const hmrProxyPort = configuredPort('PORT', process.env.PORT, 44100)
const hmrEventPort = configuredPort('HMR_PORT', process.env.HMR_PORT, hmrProxyPort + 1)
const appPort = configuredPort('APP_PORT', process.env.APP_PORT, hmrEventPort + 1)

let shuttingDown = false
let hmrProxyServer: FetchServer | undefined
let hmrEventServer: FetchServer | undefined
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
      if (!hmrProxyFetch) return new Response(null, { status: 503 })
      return hmrProxyFetch(request)
    },
  })

  hmrEventServer = await serve({
    port: hmrEventPort,
    hostname: '127.0.0.1',
    fetch(request) {
      let response = hmrRunner?.fetch?.(request)
      if (!response) return new Response(null, { status: 404 })
      response.headers.set('Access-Control-Allow-Origin', '*')
      return response
    },
  })

  if (!shuttingDown) {
    let eventPort = hmrEventServer.port
    hmrRunner = run('server.ts', {
      env: {
        ...process.env,
        PORT: String(appPort),
        HMR_PROXY_PORT: String(hmrProxyServer.port),
        HMR_EVENT_PORT: String(eventPort),
        HOST: '127.0.0.1',
      },
      nodeArgs: ['--import', 'remix/node-tsx', '--import', 'remix/component-hmr/node'],
      browserHmrChannel: {
        mode: 'fetch',
        pathname: '/hmr',
        publicUrl: `http://127.0.0.1:${eventPort}/hmr`,
      },
    })

    // `createHmrReadyFetch()` waits for `runner.ready()` without a bound. The
    // wrapper bounds that wait so a restart that never becomes ready still yields
    // the 503 below.
    let proxyFetch = createFetchProxy(`http://127.0.0.1:${appPort}`, {
      xForwardedHeaders: true,
    })
    hmrProxyFetch = createHmrFetch(hmrRunner, proxyFetch, { readyTimeoutMs })
  }
} catch (error) {
  console.error(`Failed to start HMR on http://127.0.0.1:${hmrProxyPort}:`, error)
  await shutdown(1)
}

async function shutdown(exitCode = 0) {
  if (shuttingDown) return
  shuttingDown = true

  try {
    await Promise.allSettled([hmrProxyServer?.stop(true), hmrEventServer?.stop(true)])
    await hmrRunner?.close()
  } finally {
    process.exit(exitCode)
  }
}
