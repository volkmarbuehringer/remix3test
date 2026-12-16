import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import * as net from 'node:net'
import * as path from 'node:path'

import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

const ROOT = path.resolve(import.meta.dirname)
// hmr.ts is a Node dev script: `remix/node-tsx` imports `module.registerHooks`,
// which Bun does not implement, so spawning it under Bun cannot reach the setup.
const isBun = typeof (process.versions as { bun?: string }).bun === 'string'

function findBun(): string | undefined {
  if (isBun) return process.execPath
  let probe = spawnSync('bun', ['--version'], { stdio: 'ignore' })
  return probe.status === 0 ? 'bun' : undefined
}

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

// Guards #12543 (same-origin fetch-mode browser HMR stream), #12558
// (serve()/async shutdown in the template), and #12559 (node-hmr child exits
// on graceful shutdown): the proxy must report/use its actual ephemeral port,
// serve both the app and `/__remix_hmr` through it, and release every listener
// on SIGTERM.
describe('HMR graceful shutdown', () => {
  it(
    'serves the app and same-origin HMR stream through an ephemeral proxy port and exits cleanly on SIGTERM',
    { skip: isBun ? 'hmr.ts requires the Node loader hooks, not Bun' : false },
    async () => {
      let [appPort] = await reserveFreePorts(1)
      assert.ok(appPort !== undefined, 'expected one reserved free port')
      let child = spawn(
        process.execPath,
        ['--import', 'remix/node-tsx', path.join(ROOT, 'hmr.ts')],
        {
          cwd: ROOT,
          env: {
            ...process.env,
            PORT: '0',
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

        let eventResponse = await fetch(`http://127.0.0.1:${proxyPort}/__remix_hmr`)
        assert.equal(eventResponse.status, 200)
        assert.equal(eventResponse.headers.get('Content-Type'), 'text/event-stream; charset=utf-8')
        assert.equal(eventResponse.headers.get('Access-Control-Allow-Origin'), null)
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

  it(
    'serves the Bun HMR proxy and same-origin stream, then exits cleanly on SIGTERM',
    { skip: findBun() === undefined ? 'bun is not installed' : false },
    async () => {
      let bun = findBun()
      assert.ok(bun, 'expected a Bun executable')
      let [appPort] = await reserveFreePorts(1)
      assert.ok(appPort !== undefined, 'expected one reserved free port')
      let child = spawn(bun, [path.join(ROOT, 'hmr.bun.ts')], {
        cwd: ROOT,
        env: {
          ...process.env,
          PORT: '0',
          APP_PORT: String(appPort),
          NODE_ENV: 'test',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        timeout: 30_000,
        killSignal: 'SIGKILL',
      })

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
        let deadline = Date.now() + 20_000
        while (Date.now() < deadline) {
          let match = /Server listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(output)
          if (match) {
            proxyPort = Number(match[1])
            break
          }
          await delay(100)
        }

        assert.ok(proxyPort && proxyPort > 0, `bun hmr did not report a proxy port:\n${output}`)

        let response = await fetch(`http://127.0.0.1:${proxyPort}/health`)
        assert.equal(response.status, 200)
        await response.body?.cancel()

        // Bun's automatic JSX import must resolve through the same HMR module
        // graph as the server renderer; otherwise root fragments (e.g. MainNav)
        // vanish and the page renders with no navbar.
        let page = await fetch(`http://127.0.0.1:${proxyPort}/`)
        assert.equal(page.status, 200)
        let html = await page.text()
        assert.ok(html.includes('<header'), 'renders the MainNav header on the home page')
        assert.ok(html.includes('Anmelden'), 'renders the MainNav login action')

        let eventResponse = await fetch(`http://127.0.0.1:${proxyPort}/__remix_hmr`)
        assert.equal(eventResponse.status, 200)
        assert.equal(eventResponse.headers.get('Content-Type'), 'text/event-stream; charset=utf-8')
        assert.equal(eventResponse.headers.get('Access-Control-Allow-Origin'), null)
        await eventResponse.body?.cancel()

        child.kill('SIGTERM')
        let [code, signal] = await closed
        assert.equal(signal, null, 'hmr.bun.ts must exit on its own, not by the test timeout')
        assert.equal(code, 0)
        assert.ok(
          !output.includes('Failed to start Bun HMR'),
          `hmr.bun.ts reported a startup failure:\n${output}`,
        )

        await assertPortCanBind(proxyPort, 'Bun HMR proxy')
        await assertPortCanBind(appPort, 'Bun app server')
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
