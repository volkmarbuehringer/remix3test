import * as path from 'node:path'

import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { isContainedPath } from './skills-sync-lib.ts'

describe('skill sync containment', () => {
  let skillsDirectory = path.resolve('.opencode/skills')

  it('accepts the root and dot-dot-prefixed descendants', () => {
    assert.equal(isContainedPath(skillsDirectory, skillsDirectory), true)
    assert.equal(isContainedPath(skillsDirectory, path.join(skillsDirectory, '..draft')), true)
    assert.equal(
      isContainedPath(skillsDirectory, path.join(skillsDirectory, '..draft', 'SKILL.md')),
      true,
    )
  })

  it('rejects the parent, traversal, and sibling-prefix paths', () => {
    assert.equal(isContainedPath(skillsDirectory, path.dirname(skillsDirectory)), false)
    assert.equal(
      isContainedPath(skillsDirectory, path.join(skillsDirectory, '..', 'outside', 'SKILL.md')),
      false,
    )
    assert.equal(isContainedPath(skillsDirectory, `${skillsDirectory}-other`), false)
  })
})
