import { readFileSync } from 'node:fs'
import * as path from 'node:path'

import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

const ROOT = path.resolve(import.meta.dirname, '../..')

/**
 * Both runtime entries share the filesystem session store outside tests, so
 * both must run the retention sweep and stop its timer on shutdown. Pin the
 * wiring so a future entrypoint edit cannot silently drop it on one runtime.
 */
describe('server entrypoints run session maintenance', () => {
  for (let entrypoint of ['server.ts', 'server.bun.ts']) {
    it(`${entrypoint} starts maintenance at boot and stops it on shutdown`, () => {
      let source = readFileSync(path.join(ROOT, entrypoint), 'utf8')
      assert.ok(
        source.includes('startSessionMaintenance()'),
        `${entrypoint} must start maintenance`,
      )
      assert.ok(source.includes('stopSessionMaintenance()'), `${entrypoint} must stop maintenance`)
    })
  }
})
