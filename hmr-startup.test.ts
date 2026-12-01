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

type BusyPort = {
  port: number
  close: () => Promise<void>
}

async function occupyEphemeralPort(): Promise<BusyPort> {
  let blocker = net.createServer()
  blocker.listen(0, '127.0.0.1')
  await once(blocker, 'listening')

  let address = blocker.address()
  assert.ok(address && typeof address === 'object', 'expected the blocker to bind an IP address')

  return {
    port: address.port,
    close: async () => {
      blocker.close()
      await once(blocker, 'close')
    },
  }
}

type HmrRun = {
  code: number | null
  signal: NodeJS.Signals | null
  output: string
}

async function runHmr(port: number): Promise<HmrRun> {
  let child = spawn(process.execPath, ['--import', 'remix/node-tsx', path.join(ROOT, 'hmr.ts')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 15_000,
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

  let [code, signal] = (await once(child, 'close')) as [number | null, NodeJS.Signals | null]
  return { code, signal, output }
}

// Guards #12472: the proxy must own its port before the app runner is spawned,
// so a conflict produces one error and no secondary child EPIPE.
describe('HMR startup ordering', () => {
  it(
    'exits on an occupied proxy port before spawning the app server',
    { skip: isBun ? 'hmr.ts requires the Node loader hooks, not Bun' : false },
    async () => {
      let blocker = await occupyEphemeralPort()
      try {
        let result = await runHmr(blocker.port)

        assert.equal(result.signal, null, 'hmr.ts must exit on its own, not by the test timeout')
        assert.equal(result.code, 1)
        assert.ok(
          result.output.includes(`Failed to start HMR on http://127.0.0.1:${blocker.port}:`),
          'reports one startup error naming the proxy address',
        )
        assert.ok(result.output.includes('EADDRINUSE'), 'reports the address-in-use error')
        assert.ok(!result.output.includes('EPIPE'), 'does not surface a secondary child EPIPE')
        assert.ok(
          !result.output.includes('Failed running server.ts'),
          'does not spawn the app server before the proxy is listening',
        )
      } finally {
        await blocker.close()
      }
    },
  )
})
