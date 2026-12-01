import * as fs from 'node:fs'
import * as path from 'node:path'

import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

// ADR-004 keeps session files and uploaded bytes on disk. Inside a container
// that only works when both directories are mounted from a volume: otherwise a
// redeploy logs every user out and leaves the database's upload index pointing
// at files that no longer exist — the precondition that lets the orphan sweep
// delete surviving rows. Textual assertions, matching the other workflow
// tests, because the repo carries no YAML parser.

const ROOT = path.resolve(import.meta.dirname, '..')
const COMPOSE = fs.readFileSync(path.join(ROOT, 'docker-compose.yml'), 'utf8')
const DOCKERFILE = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8')

const VOLUMES = [
  { name: 'app-sessions', mount: '/app/tmp/sessions' },
  { name: 'app-uploads', mount: '/app/tmp/uploads' },
] as const

describe('docker-compose persistent state', () => {
  let topLevelVolumes = COMPOSE.split(/^volumes:$/m)
    .slice(1)
    .join('\n')

  for (let { name, mount } of VOLUMES) {
    it(`mounts a named volume at ${mount}`, () => {
      assert.ok(
        COMPOSE.includes(`- ${name}:${mount}`),
        `docker-compose.yml must mount a volume at ${mount}; the container's tmp is not persistent`,
      )
    })

    it(`declares ${name} as a top-level volume`, () => {
      assert.ok(topLevelVolumes, 'docker-compose.yml must declare a top-level `volumes:` block')
      assert.ok(
        topLevelVolumes.includes(`\n  ${name}:`),
        `${name} must be declared, not left to an anonymous volume`,
      )
    })
  }

  it('pre-creates both directories as the runtime user', () => {
    // Docker seeds a fresh named volume with the image directory's ownership.
    // Without this the app runs as `node` against a root-owned mount and every
    // session read/write fails at boot.
    assert.match(DOCKERFILE, /mkdir -p tmp\/sessions tmp\/uploads/)
    assert.match(DOCKERFILE, /chown -R node:node tmp/)
  })
})
