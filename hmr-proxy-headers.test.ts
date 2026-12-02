import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { createFetchProxy } from 'remix/fetch-proxy'

/**
 * Guards the app's HMR proxy against leaking connection-specific response
 * headers from the app server to the browser.
 *
 * `hmr.ts` forwards browser requests through `createFetchProxy()`. Upstream
 * #12484 (preview pin `89de1e2b`) made the proxy strip hop-by-hop fields from
 * upstream responses as well as requests. This test pins the behavior at the
 * app's configured proxy seam so a future vendor or wiring change cannot
 * reintroduce connection/framing headers that the browser should never see.
 */
describe('HMR proxy response headers', () => {
  it('strips connection-specific headers from app responses', async () => {
    let proxy = createFetchProxy('http://127.0.0.1:44102', {
      xForwardedHeaders: true,
      fetch: async () =>
        new Response('<!doctype html>', {
          headers: [
            ['Connection', 'X-App-Hop, invalid field name, X-Other-Hop'],
            ['Connection', 'X-Second-Hop'],
            ['Keep-Alive', 'timeout=5'],
            ['Proxy-Connection', 'keep-alive'],
            ['X-App-Hop', 'hidden'],
            ['X-Other-Hop', 'hidden'],
            ['X-Second-Hop', 'hidden'],
            ['X-End-To-End', 'visible'],
          ],
        }),
    })

    let response = await proxy(new Request('http://127.0.0.1:44100/admin/lists'))

    assert.equal(response.headers.get('Connection'), null)
    assert.equal(response.headers.get('Keep-Alive'), null)
    assert.equal(response.headers.get('Proxy-Connection'), null)
    assert.equal(response.headers.get('X-App-Hop'), null)
    assert.equal(response.headers.get('X-Other-Hop'), null)
    assert.equal(response.headers.get('X-Second-Hop'), null)
    assert.equal(
      response.headers.get('X-End-To-End'),
      'visible',
      'end-to-end response headers must survive normalization',
    )
    assert.equal(await response.text(), '<!doctype html>')
  })
})
