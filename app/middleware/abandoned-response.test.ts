import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { createRouter } from 'remix/router'

// Regression guard for remix #12531 (pin `d0a8767a`): when middleware calls
// `next()` and then throws, the downstream response body nothing will read must
// be cancelled with the same rejection reason. The app's error boundaries rely
// on the router rejecting once, not leaving an abandoned stream open.

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

describe('fetch-router abandoned responses', () => {
  it('cancels a downstream body when middleware throws after next()', async () => {
    let failure = new Error('middleware failed after next')
    let cancelled = Promise.withResolvers<unknown>()
    let router = createRouter({
      middleware: [
        async (_context, next) => {
          await next()
          throw failure
        },
      ],
    })

    router.get(
      '/',
      () =>
        new Response(
          new ReadableStream({
            cancel(reason) {
              cancelled.resolve(reason)
            },
          }),
        ),
    )

    await assert.rejects(router.fetch('https://remix.run/'), /middleware failed after next/)

    let reason = await Promise.race([
      cancelled.promise,
      delay(250).then(() => 'timed out waiting for cancel'),
    ])
    assert.equal(reason, failure, 'the abandoned downstream body is cancelled with the error')
  })
})
