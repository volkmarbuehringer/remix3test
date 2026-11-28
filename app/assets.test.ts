import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { assetServer } from './assets.ts'
import { router } from './test-router.ts'

const BASE = 'https://remix.run'

describe('asset server conditional requests', () => {
  it('matches a strong If-None-Match validator against the weak asset ETag', async () => {
    let entry = await assetServer.getScriptEntry('app/assets/entry.tsx')
    let url = `${BASE}${entry.href}`

    let first = await router.fetch(url)
    assert.equal(first.status, 200, 'asset should be served')
    let etag = first.headers.get('ETag')
    assert.ok(etag, 'asset server should emit an ETag')
    assert.ok(etag.startsWith('W/"'), 'asset server should emit a weak ETag')

    let strongTag = etag.slice(2)
    let revalidated = await router.fetch(url, {
      headers: { 'If-None-Match': strongTag },
    })

    assert.equal(revalidated.status, 304, 'strong validator should match the weak ETag')
    assert.equal(revalidated.headers.get('ETag'), etag, '304 should echo the asset ETag')
    let cacheControl = first.headers.get('Cache-Control')
    assert.ok(cacheControl, 'asset server should emit a cache policy')
    assert.equal(
      revalidated.headers.get('Cache-Control'),
      cacheControl,
      '304 should repeat the cache policy from the 200 response',
    )
  })

  it('advertises the emitted body length on GET and HEAD responses', async () => {
    let entry = await assetServer.getScriptEntry('app/assets/entry.tsx')
    let url = `${BASE}${entry.href}`

    let get = await router.fetch(url)
    assert.equal(get.status, 200, 'asset should be served')
    let contentLength = get.headers.get('Content-Length')
    assert.ok(contentLength, 'asset 200 response should emit Content-Length')
    let body = new Uint8Array(await get.arrayBuffer())
    assert.equal(
      Number(contentLength),
      body.byteLength,
      'Content-Length should describe the emitted asset bytes',
    )

    let head = await router.fetch(url, { method: 'HEAD' })
    assert.equal(head.status, 200, 'asset HEAD should be served')
    assert.equal(head.body, null, 'HEAD should not include a body')
    assert.equal(
      head.headers.get('Content-Length'),
      contentLength,
      'HEAD should advertise the same asset length as GET',
    )
  })
})
