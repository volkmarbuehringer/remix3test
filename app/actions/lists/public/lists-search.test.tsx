import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { renderToString } from 'remix/component/server'

import { ListsSearch } from './lists-search.tsx'

// SSR regression guard. During SSR `handle.frame` is a real EventTarget while
// `handle.signal` is a frozen, AbortSignal-shaped stub. Node duck-types the stub,
// but Bun brand-checks the `signal` option and throws `Type error` if a frame
// listener is registered during setup. ListsSearch now registers it in
// `handle.queueTask`, which is a no-op during SSR (guide 04 §"Server and browser
// work"); this render guards the server path directly.
describe('ListsSearch SSR', () => {
  it('server-renders without registering frame listeners', async () => {
    let html = await renderToString(<ListsSearch />)
    assert.ok(html.length > 0, 'server-rendered html is not empty')
  })
})
