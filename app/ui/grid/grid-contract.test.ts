import * as fs from 'node:fs'
import * as path from 'node:path'

import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

// ---------------------------------------------------------------------------
// Grid contract fitness test (WP1, 2026-12-12 architecture re-review)
//
// Sortable grid headers have one owner: `app/ui/grid/sort-header.tsx`. It owns
// the `<th>`, `aria-sort`, the sort link and the arrow so a page cannot forget
// the accessibility state. Before consolidation, nine pages hand-rolled that
// markup (and drifted: missing captions, inconsistent arrows, forgotten
// aria-sort). This test fails if any component outside the grid primitives
// hand-rolls a sort header again.
//
// Pages still build their own sort `href` (their surrounding state differs) and
// own their cells — the primitive owns only the header contract. See
// AGENTS.md and the SortHeader doc comment.
// ---------------------------------------------------------------------------

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')

function walk(dir: string, out: string[] = []): string[] {
  for (let entry of fs.readdirSync(dir, { withFileTypes: true })) {
    let full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else out.push(path.relative(REPO_ROOT, full).split(path.sep).join('/'))
  }
  return out
}

const COMPONENT_FILES = walk(path.join(REPO_ROOT, 'app')).filter(
  (file) =>
    /\.tsx$/.test(file) &&
    !/\.test[.-]/.test(path.basename(file)) &&
    !file.startsWith('app/ui/grid/'),
)

/** Hand-rolled sort-header markers: the aria attribute or the sortable-th mix. */
const HAND_ROLLED = [/aria-sort=/, /table\.thSortable/]

describe('grid contract', () => {
  it('scans the component tree', () => {
    // Guards against a broken walker passing the rule below.
    assert.ok(
      COMPONENT_FILES.length >= 50,
      `expected >= 50 component modules, found ${COMPONENT_FILES.length}`,
    )
  })

  it('keeps sort headers in app/ui/grid/sort-header.tsx', () => {
    let offenders: string[] = []
    for (let file of COMPONENT_FILES) {
      let source = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8')
      if (HAND_ROLLED.some((pattern) => pattern.test(source))) offenders.push(file)
    }

    assert.deepEqual(
      offenders,
      [],
      `Hand-rolled sort headers outside app/ui/grid/ (${offenders.length}):\n\n  ` +
        offenders.join('\n  ') +
        '\n\nUse SortHeader from app/ui/grid/sort-header.tsx (it owns the <th>, ' +
        'aria-sort, sort link and arrow). The page keeps its href builder and cells.',
    )
  })
})
