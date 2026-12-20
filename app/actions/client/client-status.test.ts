import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { clientStatusIsActive, clientStatusLabel } from './client-status.ts'

describe('client status normalisation', () => {
  it('treats Active in any casing as active', () => {
    assert.equal(clientStatusIsActive('Active'), true)
    assert.equal(clientStatusIsActive('active'), true)
    assert.equal(clientStatusIsActive(' ACTIVE '), true)
    assert.equal(clientStatusIsActive('Inactive'), false)
    assert.equal(clientStatusIsActive('inactive'), false)
  })

  it('localizes known statuses and preserves unknown service values', () => {
    assert.equal(clientStatusLabel('Active'), 'Aktiv')
    assert.equal(clientStatusLabel('active'), 'Aktiv')
    assert.equal(clientStatusLabel('Inactive'), 'Inaktiv')
    assert.equal(clientStatusLabel('INACTIVE'), 'Inaktiv')
    assert.equal(clientStatusLabel('Pending'), 'Pending')
  })
})
