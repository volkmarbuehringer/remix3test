import { FastResponse } from 'remix/node-fetch-server'
import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { toBunCompatibleResponse } from './bun-response.ts'

describe('toBunCompatibleResponse', () => {
  it('materializes a FastResponse as a native Response without changing it', async () => {
    let fast = new FastResponse('hello', {
      status: 201,
      headers: { 'X-Test': 'yes' },
    })

    let response = toBunCompatibleResponse(fast)

    assert.ok(!(response instanceof FastResponse), 'Bun must receive a native Response')
    assert.ok(response instanceof Response)
    assert.equal(response.status, 201)
    assert.equal(response.headers.get('X-Test'), 'yes')
    assert.equal(await response.text(), 'hello')
  })

  it('returns an ordinary Response unchanged', () => {
    let native = new Response('ok', { status: 202 })
    assert.equal(toBunCompatibleResponse(native), native)
  })
})
