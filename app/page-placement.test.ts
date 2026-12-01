import * as fs from 'node:fs'
import * as path from 'node:path'

import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

// ---------------------------------------------------------------------------
// Page placement fitness test
//
// The view layer has one rule: an SSR page module lives in `app/ui/`, even when
// exactly one route imports it. The route directory owns the controller and its
// request handling; it does not own the page component. `app/actions/client/`
// is the Client Lab showcase (README: "a frame-based CRUD demo"), which keeps
// its own three `*-page.tsx` modules next to the demo controller.
//
// The rule is worth pinning because the documented version used to say the
// opposite ("keep route-owned page modules next to the route"), while 30 of the
// app's 33 page modules already lived in `app/ui/`. See AGENTS.md § Route
// Ownership.
// ---------------------------------------------------------------------------

const REPO_ROOT = path.resolve(import.meta.dirname, '..')
const SHOWCASE_PREFIX = 'app/actions/client/'

function walk(dir: string, out: string[] = []): string[] {
  for (let entry of fs.readdirSync(dir, { withFileTypes: true })) {
    let full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else out.push(path.relative(REPO_ROOT, full).split(path.sep).join('/'))
  }
  return out
}

const ACTION_FILES = walk(path.join(REPO_ROOT, 'app/actions')).filter((file) =>
  /\.(ts|tsx)$/.test(file),
)

const PAGE_MODULES = walk(path.join(REPO_ROOT, 'app')).filter(
  (file) => /-page\.tsx$/.test(file) && !/\.test[.-]/.test(path.basename(file)),
)

describe('page placement', () => {
  it('scans the route tree', () => {
    // Guards against a broken walker passing the rule below.
    assert.ok(
      ACTION_FILES.length >= 60,
      `expected >= 60 action modules, found ${ACTION_FILES.length}`,
    )
    assert.ok(
      PAGE_MODULES.length >= 25,
      `expected >= 25 page modules, found ${PAGE_MODULES.length}`,
    )
  })

  it('keeps page modules in app/ui, not next to the controller', () => {
    let offenders = PAGE_MODULES.filter(
      (file) => file.startsWith('app/actions/') && !file.startsWith(SHOWCASE_PREFIX),
    )

    assert.deepEqual(
      offenders,
      [],
      `Page modules under app/actions/ (${offenders.length}):\n\n  ` +
        offenders.join('\n  ') +
        '\n\nMove the page component to app/ui/ (the route keeps only its controller and ' +
        'request handling), or add the route to the showcase exception if it is a self-contained demo.',
    )
  })
})
