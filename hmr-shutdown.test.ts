import { spawn } from 'node:child_process'
import { once } from 'node:events'
import * as net from 'node:net'
import * as path from 'node:path'

import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

const ROOT = path.resolve(import.meta.dirname)
// hmr.ts is a Node dev script: `remix/node-tsx` imports `module.registerHooks`,
// which Bun does not implement, so spawning it under Bun cannot reach the setup.
const isBun = typeof (process.versions as { bun?: string }).bun === 'string'

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function reserveFreePorts(count: number): Promise<number[]> {
  let holders: net.Server[] = []
  try {
    for (let index = 0; index < count; index++) {
      let holder = net.createServer()
      holders.push(holder)
      holder.listen(0, '127.0.0.1')
      await once(holder, 'listening')
    }
    return holders.map((holder) => {
      let address = holder.address()
      assert.ok(address && typeof address === 'object', 'expected a bound TCP address')
      return address.port
    })
  } finally {
    await Promise.all(
      holders.map(
        (holder) =>
          new Promise<void>((resolve) => {
            holder.close(() => resolve())
          }),
      ),
    )
  }
}

async function assertPortCanBind(port: number, label: string): Promise<void> {
  let probe = net.createServer()
  try {
    probe.listen(port, '127.0.0.1')
    await once(probe, 'listening')
  } catch (error) {
    assert.fail(
      `${label} port ${port} is still held after shutdown: ` +
        (error instanceof Error ? error.message : String(error)),
    )
  } finally {
    if (probe.listening) {
      await new Promise<void>((resolve) => {
        probe.close(() => resolve())
      })
    }
  }
}

// Guards #12543 (fetch-mode browser HMR event server), #12558 (serve()/async
// shutdown in the template), and #12559 (node-hmr child exits on graceful
// shutdown): the proxy must report/use its actual ephemeral port, serve the app
// through it, and release every listener on SIGTERM.
describe('HMR graceful shutdown', () => {
  it(
    'serves through an ephemeral proxy port and exits cleanly on SIGTERM',
    { skip: isBun ? 'hmr.ts requires the Node loader hooks, not Bun' : false },
    async () => {
      let [hmrEventPort, appPort] = await reserveFreePorts(2)
      assert.ok(
        hmrEventPort !== undefined && appPort !== undefined,
        'expected two reserved free ports',
      )
      let child = spawn(
        process.execPath,
        ['--import', 'remix/node-tsx', path.join(ROOT, 'hmr.ts')],
        {
          cwd: ROOT,
          env: {
            ...process.env,
            PORT: '0',
            HMR_PORT: String(hmrEventPort),
            APP_PORT: String(appPort),
            NODE_ENV: 'test',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
          detached: process.platform !== 'win32',
          timeout: 20_000,
          killSignal: 'SIGKILL',
        },
      )

      let output = ''
      child.stdout?.setEncoding('utf8')
      child.stderr?.setEncoding('utf8')
      child.stdout?.on('data', (chunk: string) => {
        output += chunk
      })
      child.stderr?.on('data', (chunk: string) => {
        output += chunk
      })

      let closed = once(child, 'close') as Promise<[number | null, NodeJS.Signals | null]>

      try {
        let proxyPort: number | undefined
        let deadline = Date.now() + 15_000
        while (Date.now() < deadline) {
          let match = /Server listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(output)
          if (match) {
            proxyPort = Number(match[1])
            break
          }
          await delay(100)
        }

        assert.ok(proxyPort && proxyPort > 0, `hmr did not report a bound proxy port:\n${output}`)

        let response = await fetch(`http://127.0.0.1:${proxyPort}/health`)
        assert.equal(response.status, 200)
        await response.body?.cancel()

        let eventResponse = await fetch(`http://127.0.0.1:${hmrEventPort}/hmr`)
        assert.equal(eventResponse.status, 200)
        assert.equal(eventResponse.headers.get('Content-Type'), 'text/event-stream; charset=utf-8')
        assert.equal(eventResponse.headers.get('Access-Control-Allow-Origin'), '*')
        await eventResponse.body?.cancel()

        child.kill('SIGTERM')
        let [code, signal] = await closed
        assert.equal(signal, null, 'hmr.ts must exit on its own, not by the test timeout')
        assert.equal(code, 0)
        assert.ok(
          !output.includes('Failed to start HMR'),
          `hmr.ts reported a startup failure:\n${output}`,
        )

        await assertPortCanBind(proxyPort, 'HMR proxy')
        await assertPortCanBind(hmrEventPort, 'HMR event')
        await assertPortCanBind(appPort, 'app server')
      } finally {
        if (child.exitCode === null && child.signalCode === null) {
          if (process.platform === 'win32') {
            child.kill('SIGKILL')
          } else if (child.pid !== undefined) {
            try {
              process.kill(-child.pid, 'SIGKILL')
            } catch {
              // Already gone.
            }
          }
          await closed
        }
      }
    },
  )
})
