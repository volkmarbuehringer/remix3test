import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import { createAssetServer } from 'remix/assets'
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

  it('ships the node-hmr server:update top-frame reload handler', async () => {
    let entry = await assetServer.getScriptEntry('app/assets/entry.tsx')
    let updateHref = entry.preloads.find((href) => href.includes('app/assets/server-update'))
    assert.ok(updateHref, 'the browser entry graph must include the server:update helper')

    let response = await assetServer.fetch(new Request(`${BASE}${updateHref}`))
    assert.ok(response, 'the server:update helper should compile')
    assert.equal(response.status, 200)
    let script = await response.text()
    assert.ok(
      script.includes('server:update'),
      'the browser entry must subscribe to node-hmr server updates',
    )
    assert.ok(
      script.includes('frames.top.reload'),
      'a server update must reload the top frame to pick up fresh SSR output',
    )
  })

  it('serves files from a root directory whose name contains glob syntax', async () => {
    // remix #11973 (source `a25228e9`): leading rootDir segments are literal,
    // so parentheses in a checkout path no longer become a glob group.
    let base = fs.mkdtempSync(path.join(os.tmpdir(), 'asset-root-'))
    let root = path.join(base, 'app (copy)')
    fs.mkdirSync(path.join(root, 'public'), { recursive: true })
    fs.writeFileSync(path.join(root, 'public', 'hello.txt'), 'hello')

    let server = createAssetServer({
      rootDir: root,
      basePath: '/assets',
      mounts: { public: 'public' },
      allowFiles: ['public/**'],
      files: { extensions: ['.txt'] },
      watch: false,
    })

    try {
      let response = await server.fetch(new Request('https://remix.run/assets/public/hello.txt'))
      assert.ok(response, 'asset server should answer a configured file')
      assert.equal(response.status, 200)
      assert.equal(await response.text(), 'hello')
    } finally {
      await server.close()
      fs.rmSync(base, { recursive: true, force: true })
    }
  })
})

describe('asset server production-like serving', () => {
  it('serves fingerprinted scripts with immutable caching and stable-to-fingerprinted import maps', async () => {
    let entry = await assetServer.getScriptEntry('app/assets/entry.tsx')
    assert.match(
      entry.href,
      /\/assets\/app\/assets\/entry\.@[^/]+\.tsx$/,
      'non-development entry is fingerprinted',
    )

    let response = await router.fetch(`${BASE}${entry.href}`)
    assert.equal(response.status, 200)
    assert.equal(
      response.headers.get('Cache-Control'),
      'public, max-age=31536000, immutable',
      'fingerprinted scripts are immutable',
    )
    let body = await response.text()
    assert.ok(!body.includes('sourceMappingURL'), 'source maps are development-only')
    assert.equal(body.split('\n').length, 1, 'non-development scripts are minified')
    assert.ok(!body.includes('process.env.NODE_ENV'), 'scripts.define replaces NODE_ENV')

    let head = await router.fetch(`${BASE}${entry.href}`, { method: 'HEAD' })
    assert.equal(head.status, 200)
    assert.equal(head.body, null)
    assert.equal(head.headers.get('Content-Length'), String(Buffer.byteLength(body)))

    let stable = await router.fetch(`${BASE}/assets/app/assets/entry.tsx`)
    assert.equal(stable.status, 404, 'stable URLs are not served outside development')

    let stableModule = '/assets/app/assets/module-policy.ts'
    let mapped = entry.importMap.imports[stableModule]
    assert.ok(mapped, 'the entry import map maps stable module URLs')
    assert.match(mapped, /\/assets\/app\/assets\/module-policy\.@[^/]+\.ts$/)
  })

  it('explains asset boundary decisions through getAssetDetails', async () => {
    let denied = await assetServer.getAssetDetails('app/ui/document-shell.test.ts')
    assert.equal(denied.status, 'denied')
    assert.equal((await router.fetch(`${BASE}/assets/app/ui/document-shell.test.ts`)).status, 404)

    let notAllowed = await assetServer.getAssetDetails('app/utils/session-secrets.ts')
    assert.equal(notAllowed.status, 'not-allowed')
    let actionsModule = await assetServer.getAssetDetails('app/actions/mastra/shared-agent.ts')
    assert.equal(actionsModule.status, 'not-allowed')

    let missing = await assetServer.getAssetDetails('/assets/app/does-not-exist.ts')
    assert.equal(missing.status, 'missing')
    let unmapped = await assetServer.getAssetDetails('/elsewhere/app/routes.ts')
    assert.equal(unmapped.status, 'unmapped')
  })
})
