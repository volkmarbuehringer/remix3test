import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { multiInstanceWarning } from './multi-instance.ts'

describe('multi-instance warning', () => {
  it('stays quiet for a single process', () => {
    assert.equal(multiInstanceWarning({}), null)
    assert.equal(multiInstanceWarning({ WEB_CONCURRENCY: '1' }), null)
    assert.equal(multiInstanceWarning({ WEB_CONCURRENCY: '0' }), null)
    assert.equal(multiInstanceWarning({ WEB_CONCURRENCY: 'not-a-number' }), null)
  })

  it('warns when cluster or pm2 would start more than one process', () => {
    assert.match(multiInstanceWarning({ WEB_CONCURRENCY: '2' }) ?? '', /multi-instance/)
    // pm2 sets NODE_APP_INSTANCE even for the first worker.
    assert.match(multiInstanceWarning({ NODE_APP_INSTANCE: '0' }) ?? '', /multi-instance/)
    assert.match(multiInstanceWarning({ NODE_APP_INSTANCE: '3' }) ?? '', /multi-instance/)
  })
})
