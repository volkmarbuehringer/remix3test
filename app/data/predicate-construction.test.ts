import * as fs from 'node:fs'
import * as path from 'node:path'

import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

// ---------------------------------------------------------------------------
// Data-table predicate construction guard
//
// Since remix #12508 (source `5651744e`), `@remix-run/data-table` brands the
// predicates created by its operator helpers in a `WeakSet`. A plain object is
// always treated as a `WhereObject` equality filter, even when it carries a
// `type` key, and `join()`/predicate normalization throw on an unbranded
// predicate. Hand-writing `{ type: 'comparison', … }` therefore either filters
// the wrong thing or throws at runtime.
//
// Build predicates with `eq`/`and`/`or`/`ilike`/`inList`/… from
// `remix/data-table` instead. This guard catches a reintroduction in app code.
// ---------------------------------------------------------------------------

const APP_DIR = path.resolve(import.meta.dirname, '..')
const REPO_ROOT = path.resolve(APP_DIR, '..')
const HAND_BUILT_PREDICATE = /\b['"]?type['"]?\s*:\s*(['"])(?:comparison|between|logical|null)\1/g

/** Production source only: this guard's own fixtures must not count as hits. */
function isTestFile(file: string): boolean {
  return (
    /\.test[.-]/.test(path.basename(file)) || /\.test\.(browser|e2e)\./.test(path.basename(file))
  )
}

function walk(dir: string, out: string[] = []): string[] {
  for (let entry of fs.readdirSync(dir, { withFileTypes: true })) {
    let full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(entry.name) && !isTestFile(entry.name)) out.push(full)
  }
  return out
}

/** One-based line numbers of hand-built predicate literals in `source`. */
export function findHandBuiltPredicates(source: string): number[] {
  let lines: number[] = []
  for (let match of source.matchAll(HAND_BUILT_PREDICATE)) {
    lines.push(source.slice(0, match.index).split('\n').length)
  }
  return lines
}

describe('data-table predicate construction', () => {
  it('detects hand-built predicate literals but not plain where-objects', () => {
    assert.deepEqual(
      findHandBuiltPredicates(
        [
          "let predicate = { type: 'comparison', operator: 'eq', column: 'id', value: 1 }",
          'let filter = { type: "logical", operator: "and", predicates: [] }',
          "let quoted = { 'type': 'between', column: 'id', lower: 1, upper: 2 }",
          "let mime = { type: 'image/png' }",
          'let value = type',
        ].join('\n'),
      ),
      [1, 2, 3],
    )
  })

  it('builds every app predicate through the operator helpers', () => {
    let violations: string[] = []
    for (let file of walk(APP_DIR)) {
      let relative = path.relative(REPO_ROOT, file).split(path.sep).join('/')
      for (let line of findHandBuiltPredicates(fs.readFileSync(file, 'utf8'))) {
        violations.push(`${relative}:${line}`)
      }
    }

    assert.deepEqual(
      violations,
      [],
      'Hand-built data-table predicates found. Use eq/and/or/ilike/inList from remix/data-table instead; ' +
        'remix #12508 only treats operator-created predicates as predicates.',
    )
  })
})
