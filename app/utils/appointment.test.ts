import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { formatDateRange } from './appointment.ts'

describe('formatDateRange', () => {
  it('formats a same-year week in the German numeric style', () => {
    assert.equal(
      formatDateRange(Date.UTC(2026, 11, 14)),
      '14.12. – 20.12.2026',
      'the week range must use German numeric dates',
    )
  })

  it('includes both years when the week crosses New Year', () => {
    assert.equal(formatDateRange(Date.UTC(2025, 11, 29)), '29.12.2025 – 04.01.2026')
  })

  it('returns an empty string for a missing start date', () => {
    assert.equal(formatDateRange(0), '')
  })
})
