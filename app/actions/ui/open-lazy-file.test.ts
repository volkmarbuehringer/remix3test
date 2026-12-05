import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import * as assert from 'remix/assert'
import { openLazyFile } from 'remix/fs'
import { createFileResponse } from 'remix/response/file'
import { afterEach, describe, it } from 'remix/test'

// remix #12507 (source `5651744e`): openLazyFile() opens the descriptor on the
// first pull and destroy()s the read stream on cancel. Before that fix a
// response body that had started streaming kept its descriptor until GC.
//
// The gallery route uses the same `openLazyFile()` + `createFileResponse()`
// pair, but its checked-in fragments are small enough to drain on the first
// pull, so this guard uses a 1 MiB temp file and reads one chunk before
// canceling to keep the descriptor demonstrably open.

const tempDirs: string[] = []

afterEach(() => {
  for (let dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('openLazyFile streaming', () => {
  it(
    'releases file descriptors when a started response body is canceled',
    { ...(process.platform !== 'linux' ? { skip: 'requires /proc/self/fd' } : {}) },
    async () => {
      let dir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-lazy-file-'))
      tempDirs.push(dir)
      let file = path.join(dir, 'fragment.html')
      fs.writeFileSync(file, Buffer.alloc(1024 * 1024, 0x61))

      let openFileDescriptors = () => fs.readdirSync('/proc/self/fd').length
      let baseline = openFileDescriptors()
      let readers: Array<ReadableStreamDefaultReader<Uint8Array>> = []

      for (let i = 0; i < 40; i++) {
        let response = await createFileResponse(
          openLazyFile(file),
          new Request('http://test/fragment.html'),
          { cacheControl: 'no-store' },
        )
        let body = response.body
        assert.ok(body, 'GET file responses are streamed')
        readers.push(body.getReader())
      }

      // The first read opens the descriptor; a 1 MiB file is not drained by
      // one chunk, so every stream holds one until it is canceled.
      for (let reader of readers) await reader.read()
      let opened = openFileDescriptors() - baseline
      assert.ok(opened >= 20, `expected started streams to open descriptors (opened ${opened})`)

      for (let reader of readers) await reader.cancel()
      let leaked = openFileDescriptors() - baseline
      assert.ok(leaked <= 4, `canceled streams leaked file descriptors (${leaked} still open)`)
    },
  )
})
