import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { orderByExpression, toSqlOrderDirection } from './order-by.ts'

const COLUMNS = {
  id: 'a.id',
  created_at: 'a.created_at',
} as const

describe('orderByExpression', () => {
  it('resolves only own string entries from the whitelist', () => {
    assert.equal(orderByExpression(COLUMNS, 'id'), 'a.id')
    assert.equal(orderByExpression(COLUMNS, 'created_at'), 'a.created_at')
    assert.equal(orderByExpression(COLUMNS, 'unknown'), undefined)
    assert.equal(orderByExpression(COLUMNS, undefined), undefined)
  })

  it('does not resolve inherited object members', () => {
    for (let column of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      assert.equal(orderByExpression(COLUMNS, column), undefined)
    }
  })
})

describe('toSqlOrderDirection', () => {
  it('maps both directions to their SQL keywords', () => {
    assert.equal(toSqlOrderDirection('asc'), 'ASC')
    assert.equal(toSqlOrderDirection('desc'), 'DESC')
  })

  it('accepts case-insensitive directions', () => {
    assert.equal(toSqlOrderDirection('ASC'), 'ASC')
    assert.equal(toSqlOrderDirection('Desc'), 'DESC')
  })

  it('rejects anything that is not a direction instead of interpolating it', () => {
    for (let value of ['', 'sideways', 'asc; drop table users', null, undefined, 1]) {
      assert.throws(
        () => toSqlOrderDirection(value),
        /Invalid order by direction: expected "asc" or "desc"/,
      )
    }
  })
})
