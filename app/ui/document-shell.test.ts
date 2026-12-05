import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'

import { router } from '../test-router.ts'
import { initializeAppDatabase } from '../db.ts'
import { routes } from '../routes.ts'

const BASE = 'https://remix.run'

// Guide 04 §"Document shells, head content, and HTML responses": the shared
// shell owns the document head, including the managed import map, the module
// preloads, and the browser entry script. The entry script is a module script
// (deferred), so keeping it in <head> starts the module graph before the body
// parses without delaying first paint.
describe('Document shell — head resources', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('renders the managed import map and the browser entry script in <head>', async () => {
    let response = await router.fetch(`${BASE}${routes.auth.login.index.href()}`)
    assert.equal(response.status, 200)
    let html = await response.text()
    let head = /<head>([\s\S]*?)<\/head>/.exec(html)?.[1] ?? ''
    let body = /<body[^>]*>([\s\S]*?)<\/body>/.exec(html)?.[1] ?? ''

    let importMaps = [...html.matchAll(/<script data-rmx-import-map type="importmap"[^>]*>/g)]
    assert.equal(importMaps.length, 1, 'the document must carry exactly one managed import map')
    assert.ok(head.includes(importMaps[0]![0]), 'the managed import map belongs in <head>')

    let entryScripts = [...head.matchAll(/<script\b[^>]*type="module"[^>]*><\/script>/g)]
    assert.equal(entryScripts.length, 1, 'the browser entry script belongs in <head>')
    assert.match(entryScripts[0]![0], /\ssrc="\/assets\//, 'the entry href is asset-resolved')
    assert.match(entryScripts[0]![0], /\snonce="[^"]+"/, 'the entry script carries the CSP nonce')

    assert.ok(!/<script\b[^>]*type="module"/.test(body), 'no module script may sit in <body>')
  })

  it('keeps generated css() rules in <head>', async () => {
    let response = await router.fetch(`${BASE}${routes.auth.login.index.href()}`)
    let html = await response.text()
    let head = /<head>([\s\S]*?)<\/head>/.exec(html)?.[1] ?? ''
    let body = /<body[^>]*>([\s\S]*?)<\/body>/.exec(html)?.[1] ?? ''

    assert.ok(/<style\b[^>]*data-rmx-style/.test(head), 'generated css() rules belong in <head>')
    assert.ok(!/<style\b/.test(body), 'generated css() rules must not leak into <body>')
  })
})
