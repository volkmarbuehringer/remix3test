import { spawn } from 'node:child_process'
import { once } from 'node:events'
import * as path from 'node:path'

import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

const ROOT = path.resolve(import.meta.dirname)
// Both entries are Node/Bun scripts: `remix/node-tsx` needs Node loader hooks,
// which Bun does not implement, so each test spawns the matching runtime.
const isBun = typeof (process.versions as { bun?: string }).bun === 'string'

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function expectGracefulShutdown(args: string[]): Promise<void> {
  let child = spawn(process.execPath, args, {
    cwd: ROOT,
    env: { ...process.env, PORT: '0', HOST: '127.0.0.1', NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 20_000,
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
    let match: RegExpExecArray | null = null
    let deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      match = /Server listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(output)
      if (match) break
      await delay(100)
    }

    let port = match?.[1]
    assert.ok(port, `server did not report a listening address:\n${output}`)

    let response = await fetch(`http://127.0.0.1:${port}/`)
    assert.equal(response.status, 200)
    await response.body?.cancel()

    let metrics = await fetch(`http://127.0.0.1:${port}/metrics`)
    assert.equal(metrics.status, 200)
    let metricsText = await metrics.text()
    assert.match(metricsText, /# TYPE http_server_pending_requests gauge/)
    assert.match(metricsText, /http_server_pending_requests [1-9]\d*/)

    child.kill('SIGTERM')
    let [code, signal] = await closed
    assert.equal(signal, null, 'server must exit on its own, not by the test timeout')
    assert.equal(code, 0)
    assert.ok(
      output.includes('[shutdown] SIGTERM: draining connections'),
      `server did not run its shutdown path:\n${output}`,
    )
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await closed
    }
  }
}

describe('server startup', () => {
  it(
    'starts the Node entry through serve() and shuts down gracefully on SIGTERM',
    { skip: isBun ? 'server.ts requires the Node loader hooks, not Bun' : false },
    () => expectGracefulShutdown(['--import', 'remix/node-tsx', path.join(ROOT, 'server.ts')]),
  )

  it(
    'starts the Bun entry and mirrors the Node shutdown policy',
    { skip: isBun ? false : 'server.bun.ts requires the Bun runtime' },
    () => expectGracefulShutdown([path.join(ROOT, 'server.bun.ts')]),
  )
})
