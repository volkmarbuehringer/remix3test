import { readFileSync } from 'node:fs'
import * as path from 'node:path'

import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

const ROOT = path.resolve(import.meta.dirname, '../../..')

/**
 * The Mastra instance does not start its scheduler/workflow workers on
 * construction. Without these two calls the booking-reminder cron never fires
 * and interrupted workflow runs are never recovered. Pin the entrypoint wiring
 * so a later server refactor cannot silently drop it again.
 */
describe('server entrypoints start Mastra workers', () => {
  for (let entrypoint of ['server.ts', 'server.bun.ts']) {
    it(`${entrypoint} starts workers at boot and stops them on shutdown`, () => {
      let source = readFileSync(path.join(ROOT, entrypoint), 'utf8')
      assert.ok(source.includes('mastra.startWorkers()'), `${entrypoint} must start workers`)
      assert.ok(source.includes('mastra.stopWorkers()'), `${entrypoint} must stop workers`)
    })
  }
})
