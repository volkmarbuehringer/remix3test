import * as fs from 'node:fs'
import * as path from 'node:path'

import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { assetServer } from './assets.ts'

// ---------------------------------------------------------------------------
// Asset boundary fitness test
//
// Guide chapter 11 treats `allowFiles` as a security boundary, not build
// configuration: anything it allows can be downloaded by anyone who knows the
// URL. `app/utils/**` used to be allowed wholesale so browser modules could
// share helpers; that made every server utility (`session-secrets.ts`,
// `password-hash.ts`, `api-token.ts`, …) downloadable too. The allowlist now
// names the browser-shared utilities, and this test derives the browser graph
// from the real asset server (the top-level entry plus every module declaring a
// `clientEntry` with `import.meta.url`) so a newly shared helper cannot widen
// the boundary silently.
//
// When this fails: add the missing utility to `remix.json` `allowFiles` if
// browser code legitimately imports it; otherwise remove the import that pulled
// a server module into browser code.
// ---------------------------------------------------------------------------

const APP_ROOT = import.meta.dirname
const REPO_ROOT = path.resolve(APP_ROOT, '..')

/** Same test-file test as app/layering.test.ts: colocated tests may import freely. */
function isTestFile(file: string): boolean {
  return (
    /\.test[.-]/.test(path.basename(file)) || /\.test\.(browser|e2e)\./.test(path.basename(file))
  )
}

function walk(dir: string, out: string[] = []): string[] {
  for (let entry of fs.readdirSync(dir, { withFileTypes: true })) {
    let full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

function repoPath(file: string): string {
  return path.relative(REPO_ROOT, file).split(path.sep).join('/')
}

/** Real client entries only: the dev gallery calls `clientEntry()` with a computed URL. */
const CLIENT_ENTRY = /\bclientEntry\s*\(\s*import\.meta\.url/

function browserEntryModules(): string[] {
  let entries = walk(APP_ROOT).filter(
    (file) => !isTestFile(file) && CLIENT_ENTRY.test(fs.readFileSync(file, 'utf8')),
  )
  entries.push(path.join(APP_ROOT, 'assets', 'entry.tsx'))
  return entries
}

/** `/assets/app/utils/motion.@abc123.ts` → `app/utils/motion.ts`. */
function assetUrlToSource(href: string): string {
  return href.replace(/^\/assets\//, '').replace(/\.@[^./]+\.([a-z]+)$/, '.$1')
}

describe('asset boundary', () => {
  it('only exposes utilities the browser graph imports', async () => {
    let entries = browserEntryModules()
    let browserUtils = new Set<string>()
    for (let file of entries) {
      let entry = await assetServer.getScriptEntry(file)
      for (let href of [entry.href, ...entry.preloads]) {
        let source = assetUrlToSource(href)
        if (source.startsWith('app/utils/')) browserUtils.add(source)
      }
    }

    let allUtils = walk(path.join(APP_ROOT, 'utils'))
      .filter((file) => !isTestFile(file))
      .map(repoPath)
    let reachableUtils = new Set<string>()
    for (let file of allUtils) {
      let details = await assetServer.getAssetDetails(file)
      if (details.status === 'reachable') reachableUtils.add(file)
    }

    // Guard the scan: a broken walk or regex must not pass this test vacuously.
    assert.ok(entries.length >= 50, `expected >= 50 browser entry modules, found ${entries.length}`)
    assert.ok(allUtils.length >= 70, `expected >= 70 app/utils modules, found ${allUtils.length}`)
    assert.ok(browserUtils.size >= 10, `expected >= 10 browser utils, found ${browserUtils.size}`)

    // A browser import of an unlisted util breaks the page at compile time.
    let missing = [...browserUtils].filter((file) => !reachableUtils.has(file)).toSorted()
    assert.deepEqual(
      missing,
      [],
      `browser utilities missing from remix.json allowFiles:\n${missing.join('\n')}`,
    )

    // The security property: no other app/utils module may be downloadable.
    let leaked = [...reachableUtils].filter((file) => !browserUtils.has(file)).toSorted()
    assert.deepEqual(leaked, [], `server utilities must not be downloadable:\n${leaked.join('\n')}`)
  })
})
