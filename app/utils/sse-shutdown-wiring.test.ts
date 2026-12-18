import { readFileSync } from 'node:fs'
import * as path from 'node:path'

import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

const ROOT = path.resolve(import.meta.dirname, '../..')

/**
 * Idle SSE responses never finish by themselves, so both server entrypoints
 * must close their channels before `server.stop()` or every HMR restart (and
 * every graceful shutdown) waits for the full drain timeout.
 */
describe('server entrypoints close SSE channels on shutdown', () => {
  for (let entrypoint of ['server.ts', 'server.bun.ts']) {
    it(`${entrypoint} closes SSE channels before stopping the server`, () => {
      let source = readFileSync(path.join(ROOT, entrypoint), 'utf8')
      let closeIndex = source.indexOf('closeAllSseChannels()')
      let stopIndex = source.indexOf('await server.stop()')
      assert.ok(closeIndex !== -1, `${entrypoint} must call closeAllSseChannels()`)
      assert.ok(
        closeIndex < stopIndex,
        `${entrypoint} must close SSE channels before awaiting server.stop()`,
      )
    })
  }
})
