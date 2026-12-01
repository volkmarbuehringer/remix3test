import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import {
  dockerfilePinVersion,
  expectedPnpmVersion,
  findPnpmPinMismatches,
  syncPnpmPins,
  workflowFiles,
  workflowPinVersion,
} from './pnpm-pin.ts'

// `pnpm/action-setup@v6` throws when its `version` input differs from the
// `packageManager` field in package.json ("Multiple versions of pnpm
// specified"). The CI workflows pin it explicitly, so a pnpm bump must update
// them in the same commit or the run fails before installation. `npm run
// check:pnpm` runs the same parser without a test harness, and `npm run
// update:deps` syncs the pins after a bump.
//
// The file list is derived from `.github/workflows` rather than restated here:
// `test.yml` shipped with a stale pin precisely because a hand-kept list in
// `pnpm-pin.ts` predated it and this test mirrored that list.

const ROOT = path.resolve(import.meta.dirname, '..')

function read(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8')
}

describe('CI and image pnpm pin', () => {
  let workflowsUsingPnpm = workflowFiles(ROOT).filter((file) =>
    read(file).includes('pnpm/action-setup'),
  )

  it('discovers every workflow that uses pnpm/action-setup', () => {
    // Guard against the glob silently matching nothing (a moved directory or a
    // rename would otherwise make the per-workflow cases below vacuous).
    assert.ok(
      workflowsUsingPnpm.length >= 4,
      `expected at least 4 workflows using pnpm/action-setup, found ${workflowsUsingPnpm.length}`,
    )
    assert.ok(
      workflowsUsingPnpm.some((file) => file.endsWith('/test.yml')),
      'the pull-request test gate must be covered by the pin check',
    )
  })

  for (let file of workflowsUsingPnpm) {
    it(`${file} pins pnpm/action-setup to package.json's packageManager`, () => {
      let version = workflowPinVersion(read(file))
      assert.ok(version, `${file} must use pnpm/action-setup@v6 with an explicit version`)
      assert.equal(version, expectedPnpmVersion(ROOT))
    })
  }

  it("Dockerfile installs package.json's packageManager version", () => {
    let dockerfile = read('Dockerfile')
    let version = dockerfilePinVersion(dockerfile)
    assert.ok(version, 'Dockerfile must install pnpm explicitly (no corepack in node:26-slim)')
    assert.equal(version, expectedPnpmVersion(ROOT))
  })

  it('syncPnpmPins rewrites every consumer from packageManager', () => {
    let root = fs.mkdtempSync(path.join(os.tmpdir(), 'pnpm-pin-'))
    try {
      fs.mkdirSync(path.join(root, '.github/workflows'), { recursive: true })
      fs.writeFileSync(
        path.join(root, 'package.json'),
        JSON.stringify({ packageManager: 'pnpm@12.23.0' }),
      )
      // Includes a workflow the old hand-kept list never knew about, so this
      // fails if the consumer set is hard-coded again.
      for (let workflow of ['ci.yml', 'webkit.yml', 'preflight.yml', 'test.yml']) {
        fs.writeFileSync(
          path.join(root, `.github/workflows/${workflow}`),
          'steps:\n  - uses: pnpm/action-setup@v6\n    with:\n      version: 12.21.0\n',
        )
      }
      fs.writeFileSync(path.join(root, 'Dockerfile'), 'RUN npm install -g pnpm@12.21.0\n')

      assert.equal(findPnpmPinMismatches(root).length, 5)

      let changed = syncPnpmPins(root)
      assert.equal(changed.length, 5, 'all five consumers should be rewritten')
      assert.deepEqual(findPnpmPinMismatches(root), [])
      assert.ok(readFrom(root, 'Dockerfile').includes('pnpm@12.23.0'))
      assert.ok(
        readFrom(root, '.github/workflows/ci.yml').includes('version: 12.23.0'),
        'the workflow version input should be rewritten',
      )
      assert.ok(
        readFrom(root, '.github/workflows/test.yml').includes('version: 12.23.0'),
        'a workflow added to the directory must be synced without editing a list',
      )
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})

function readFrom(root: string, relativePath: string): string {
  return fs.readFileSync(path.join(root, relativePath), 'utf8')
}
