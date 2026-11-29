import * as fs from 'node:fs'
import * as path from 'node:path'

import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

// ---------------------------------------------------------------------------
// Layering fitness test
//
// The app has one directional dependency story, and nothing but convention
// enforces it:
//
//   actions ──▶ data / utils / ui / middleware      (feature code may use anything)
//   ui ──────▶ utils / data (types) / middleware    (shared view code)
//   data ────▶ data / utils                         (leaf: never imports upward)
//
// Two edges need special handling because they are genuinely browser code:
// `app/actions/**/public/**` and `app/assets/**` may be imported by `app/ui`.
// A `ui` module importing a non-public action module compiles fine but leaves a
// dormant `reachable → not-allowed` edge that only fails at asset-build time
// (`remix.json` `allowFiles`), so it is checked here instead.
//
// The middleware → router rule is the documented AppContext cycle guard: every
// controller's context type derives from `createNewappMiddleware`, so a
// middleware import of a controller or the router closes the loop.
//
// When this test fails, fix the import direction. Do not add the layer to an
// allowlist without updating the dependency story above.
// ---------------------------------------------------------------------------

const APP_ROOT = import.meta.dirname
const REPO_ROOT = path.resolve(APP_ROOT, '..')

/** Production source only: tests and their colocated helpers may import freely. */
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

/** Every relative module specifier in a file: static, re-export, dynamic, and side-effect. */
function moduleSpecifiers(source: string): string[] {
  let specifiers: string[] = []
  for (let match of source.matchAll(/(?:import|export)\s[^'"]*?\bfrom\s*['"]([^'"]+)['"]/g)) {
    specifiers.push(match[1]!)
  }
  for (let match of source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    specifiers.push(match[1]!)
  }
  for (let match of source.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm)) {
    specifiers.push(match[1]!)
  }
  return specifiers
}

/** Repo-relative POSIX path, or null for a package import. */
function resolveSpecifier(file: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null
  return path
    .relative(REPO_ROOT, path.resolve(path.dirname(file), specifier))
    .split(path.sep)
    .join('/')
}

type ImportEdge = { from: string; to: string }

function scanApp(): { files: string[]; edges: ImportEdge[] } {
  let files: string[] = []
  let edges: ImportEdge[] = []
  for (let file of walk(APP_ROOT).filter((candidate) => !isTestFile(candidate))) {
    let from = path.relative(REPO_ROOT, file).split(path.sep).join('/')
    files.push(from)
    for (let specifier of moduleSpecifiers(fs.readFileSync(file, 'utf8'))) {
      let to = resolveSpecifier(file, specifier)
      if (to !== null) edges.push({ from, to })
    }
  }
  return { files, edges }
}

type Rule = {
  /** Failing assertion message: what the rule protects and how to fix a violation. */
  name: string
  /** True when `from` is subject to the rule. */
  from: (file: string) => boolean
  /** True when an edge from a subject file may target `to`. */
  allows: (to: string) => boolean
  guidance: string
}

const RULES: Rule[] = [
  {
    name: 'app/data is a leaf layer',
    from: (file) => file.startsWith('app/data/'),
    allows: (to) => !/^app\/(ui|actions|middleware)\//.test(to) && to !== 'app/router.ts',
    guidance:
      'app/data must not import app/ui, app/actions, app/middleware, or app/router. Move the shared value to app/utils/ and re-export it, or invert the dependency so the consumer imports the data module.',
  },
  {
    name: 'app/ui reaches action code only through public/',
    from: (file) => file.startsWith('app/ui/'),
    allows: (to) => !to.startsWith('app/actions/') || to.includes('/public/'),
    guidance:
      'A ui module may import a browser-safe module under app/actions/**/public/ only. Move the shared value to app/utils/, or colocate the browser module under <route>/public/.',
  },
  {
    name: 'app/assets reaches action code only through public/',
    from: (file) => file.startsWith('app/assets/'),
    allows: (to) => !to.startsWith('app/actions/') || to.includes('/public/'),
    guidance:
      'Browser source under app/assets must import only public/ action modules; the asset server rejects anything else at build time.',
  },
  {
    name: 'app/utils does not import app/ui',
    from: (file) => file.startsWith('app/utils/'),
    allows: (to) => !to.startsWith('app/ui/'),
    guidance:
      'app/utils is a shared helper layer and must not depend on view code. Move the helper into app/ui, or pass the value in.',
  },
  {
    name: 'app/middleware does not import app/actions',
    from: (file) => file.startsWith('app/middleware/'),
    allows: (to) => !to.startsWith('app/actions/'),
    guidance:
      'Middleware runs before routing and owns request-scoped context; depending on a controller would invert the pipeline.',
  },
  {
    name: 'app/middleware does not import app/router',
    from: (file) => file.startsWith('app/middleware/'),
    allows: (to) => to !== 'app/router.ts',
    guidance:
      'AppContext derives from createNewappMiddleware; importing the router from a middleware closes the type-inference cycle. Keep the composition root free of middleware imports.',
  },
]

const { files, edges } = scanApp()

function violations(rule: Rule): string[] {
  return edges
    .filter((edge) => rule.from(edge.from) && !rule.allows(edge.to))
    .map((edge) => `${edge.from} -> ${edge.to}`)
}

describe('layering', () => {
  it('scans the production source tree', () => {
    // Guards against a broken walker or specifier regex silently passing every
    // rule below. Raise these only if the tree genuinely shrinks.
    assert.ok(files.length >= 400, `expected >= 400 production modules, scanned ${files.length}`)
    assert.ok(edges.length >= 1500, `expected >= 1500 relative imports, resolved ${edges.length}`)
  })

  for (let rule of RULES) {
    it(rule.name, () => {
      let offenders = violations(rule)
      assert.deepEqual(
        offenders,
        [],
        `Forbidden imports (${offenders.length}):\n\n  ` +
          offenders.join('\n  ') +
          '\n\n' +
          rule.guidance,
      )
    })
  }
})
