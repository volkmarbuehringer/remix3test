import { afterEach, beforeEach, describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import {
  clearPrefetchedAssets,
  prefetchFrameAssetElements,
  prefetchFrameAssets,
} from './frame-asset-prefetch.browser.ts'
import {
  claimPrefetchedFrame,
  clearPrefetchedFrames,
  prefetchFrame,
} from './frame-prefetch.browser.ts'

// ---------------------------------------------------------------------------
// Prefetch asset discovery
//
// `run({ prefetch })` delegates to the vendor default prefetcher and supplies the
// app's `<link rel="prefetch">` discovery through `processFrame`. These tests drive
// the discovery directly with a real HTML `Response` and through `prefetchFrame`,
// asserting the hints it would add for a warmed frame. The e2e prefetch test
// (admin-lists) still proves the runtime calls the warm hook; this suite isolates
// the HTML parsing, link-only policy, and dedupe rules.
//
// Hints are removed on `load`/`error`, and the test server answers fake asset
// paths with a fast 404. Record insertions with a MutationObserver so the
// assertions do not depend on how long the network takes to settle.
// ---------------------------------------------------------------------------

const SOURCE = new URL('/admin/lists', window.location.origin)

// WebKit (Playwright 27.2) reports no support for `<link rel="prefetch">`;
// Chromium and Firefox do. The app must skip hint creation on engines without
// the hint type, so those tests assert the no-op path instead of timing out.
function supportsPrefetchHints(): boolean {
  return document.createElement('link').relList.supports('prefetch')
}

type HintRecorder = {
  hints: HTMLLinkElement[]
  disconnect: () => void
}

let recorder: HintRecorder | null = null

function startRecording(): HintRecorder {
  let hints: HTMLLinkElement[] = []
  let observer = new MutationObserver((records) => {
    for (let record of records) {
      for (let node of record.addedNodes) {
        if (node instanceof HTMLLinkElement && node.rel === 'prefetch') hints.push(node)
      }
    }
  })
  observer.observe(document.head, { childList: true })

  return {
    hints,
    disconnect: () => observer.disconnect(),
  }
}

function recordedHints(): HTMLLinkElement[] {
  return recorder?.hints ?? []
}

function findHint(href: string): HTMLLinkElement | undefined {
  let absolute = new URL(href, SOURCE).href
  return recordedHints().find((hint) => hint.href === absolute)
}

function htmlResponse(html: string): Response {
  return new Response(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
}

async function warm(html: string): Promise<void> {
  await prefetchFrameAssets(htmlResponse(html), SOURCE)
}

/**
 * Wait for the async discovery chain without a fixed sleep. `response.text()`
 * resolves on a microtask; polling macrotasks keeps the suite independent of CI
 * load and of how fast a fake asset request fails.
 */
async function waitFor(predicate: () => boolean, description: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  assert.ok(predicate(), description)
}

beforeEach(() => {
  recorder = startRecording()
})

afterEach(() => {
  recorder?.disconnect()
  recorder = null
  clearPrefetchedAssets()
  clearPrefetchedFrames()
  for (let hint of document.head.querySelectorAll('link[rel="prefetch"]')) hint.remove()
})

describe('frame asset prefetch discovery', () => {
  it('discovers links and declared preloads but skips script tags', async () => {
    await warm(`
      <base href="/assets/">
      <script type="module" src="app/assets/entry.js"></script>
      <link rel="stylesheet" href="app/styles/app.css">
      <link rel="modulepreload" href="app/assets/chunk.js">
      <link rel="preload" as="script" href="app/classic.js">
      <link rel="preload" as="image" href="app/hero.png">
      <link rel="preload" as="font" href="app/font.woff2" crossorigin>
    `)
    if (!supportsPrefetchHints()) {
      assert.equal(
        recordedHints().length,
        0,
        'an engine without prefetch support must not receive hint elements',
      )
      return
    }
    await waitFor(() => recordedHints().length === 5, 'expected five asset hints')

    assert.equal(
      findHint('/assets/app/assets/entry.js'),
      undefined,
      'frame navigation never loads <script src> from fetched HTML, so it must not be hinted',
    )

    let style = findHint('/assets/app/styles/app.css')
    assert.ok(style)
    assert.equal(style.as, 'style')

    let modulepreload = findHint('/assets/app/assets/chunk.js')
    assert.ok(modulepreload)
    assert.equal(modulepreload.as, 'script')
    assert.equal(
      modulepreload.crossOrigin,
      'anonymous',
      'module preloads are fetched as CORS assets',
    )

    let scriptPreload = findHint('/assets/app/classic.js')
    assert.ok(scriptPreload)
    assert.equal(scriptPreload.as, 'script')

    let image = findHint('/assets/app/hero.png')
    assert.ok(image)
    assert.equal(image.as, 'image')

    let font = findHint('/assets/app/font.woff2')
    assert.ok(font)
    assert.equal(font.as, 'font')
    assert.equal(font.crossOrigin, 'anonymous')
  })

  it('discovers assets inside nested template content and dedupes repeated hints', async () => {
    await warm(`
      <template>
        <link rel="stylesheet" href="/assets/nested.css">
        <template>
          <link rel="modulepreload" href="/assets/deep.js">
          <script src="/assets/ignored.js"></script>
        </template>
      </template>
      <link rel="stylesheet" href="/assets/repeated.css">
      <link rel="stylesheet" href="/assets/repeated.css">
    `)
    if (!supportsPrefetchHints()) {
      assert.equal(
        recordedHints().length,
        0,
        'an engine without prefetch support must not receive hint elements',
      )
      return
    }
    await waitFor(
      () =>
        findHint('/assets/nested.css') !== undefined && findHint('/assets/deep.js') !== undefined,
      'expected nested template hints',
    )
    assert.equal(
      findHint('/assets/ignored.js'),
      undefined,
      'scripts stay undiscovered inside nested templates',
    )
    assert.equal(
      recordedHints().filter((hint) => hint.href === new URL('/assets/repeated.css', SOURCE).href)
        .length,
      1,
      'the same asset must not get two hints',
    )
  })

  it('skips assets the current document already has', async () => {
    if (!supportsPrefetchHints()) {
      await warm(
        '<link rel="stylesheet" href="/assets/existing.css"><link rel="modulepreload" href="/assets/new.js">',
      )
      assert.equal(
        recordedHints().length,
        0,
        'an engine without prefetch support must not receive hint elements',
      )
      return
    }

    let existing = document.createElement('link')
    existing.rel = 'stylesheet'
    existing.href = '/assets/existing.css'
    document.head.append(existing)

    try {
      await warm(`
        <link rel="stylesheet" href="/assets/existing.css">
        <link rel="modulepreload" href="/assets/new.js">
      `)
      await waitFor(() => findHint('/assets/new.js') !== undefined, 'expected the new asset hint')

      assert.equal(findHint('/assets/existing.css'), undefined)
      assert.ok(findHint('/assets/new.js'))
    } finally {
      existing.remove()
    }
  })

  it('skips image/font preloads that cannot be selected and imagesrcset candidates', async () => {
    await warm(`
      <link rel="preload" as="image" href="/assets/wide.png" media="(min-width: 99999px)">
      <link rel="preload" as="image" href="/assets/responsive.png" imagesrcset="/assets/2x.png 2x">
      <link rel="preload" as="image" href="/assets/visible.png">
    `)
    if (!supportsPrefetchHints()) {
      assert.equal(
        recordedHints().length,
        0,
        'an engine without prefetch support must not receive hint elements',
      )
      return
    }
    await waitFor(() => findHint('/assets/visible.png') !== undefined, 'expected the visible hint')

    assert.equal(findHint('/assets/wide.png'), undefined, 'non-matching media is skipped')
    assert.equal(findHint('/assets/responsive.png'), undefined, 'imagesrcset cannot be prefetched')
    assert.ok(findHint('/assets/visible.png'))
  })

  it('re-creates a hint dropped by head reconciliation', async () => {
    let html = '<link rel="modulepreload" href="/assets/reconciled.js">'
    await warm(html)
    if (!supportsPrefetchHints()) {
      assert.equal(
        recordedHints().length,
        0,
        'an engine without prefetch support must not receive hint elements',
      )
      return
    }
    await waitFor(() => findHint('/assets/reconciled.js') !== undefined, 'expected the first hint')

    let first = findHint('/assets/reconciled.js')!
    // Simulate a top-level frame head diff dropping our unmanaged hint. No
    // load/error fires, so the pending entry must be treated as stale.
    first.remove()

    await warm(html)
    await waitFor(
      () =>
        recordedHints().filter(
          (hint) => hint.href === new URL('/assets/reconciled.js', SOURCE).href,
        ).length === 2,
      'a disconnected pending hint must not suppress the asset forever',
    )
  })

  it('still hints a script explicitly selected for a custom framework hook', async () => {
    let template = document.createElement('template')
    template.innerHTML = '<script type="module" src="/assets/manual.js"></script>'
    let script = template.content.querySelector('script')
    assert.ok(script)
    await prefetchFrameAssetElements([script], SOURCE.href)

    if (!supportsPrefetchHints()) {
      assert.equal(recordedHints().length, 0)
      return
    }
    await waitFor(() => findHint('/assets/manual.js') !== undefined, 'expected the manual hint')
    let hint = findHint('/assets/manual.js')
    assert.ok(hint)
    assert.equal(hint.as, 'script')
    assert.equal(hint.crossOrigin, 'anonymous')
  })

  it('ignores non-HTML responses', async () => {
    await prefetchFrameAssets(
      new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } }),
      SOURCE,
    )

    assert.equal(recordedHints().length, 0)
  })

  it('is a no-op for a partial response without clone/text', async () => {
    // Existing prefetch-cache tests use minimal Response-shaped stubs; discovery
    // must not turn those into failures.
    assert.doesNotThrow(() => {
      void prefetchFrameAssets({ ok: true, status: 200 } as Response, SOURCE)
    })
  })

  it('runs after the runtime prefetch hook warms a frame and omits script tags', async () => {
    let originalFetch = window.fetch
    window.fetch = (async () =>
      htmlResponse(`
        <script type="module" src="/assets/wired-through-prefetch.js"></script>
        <link rel="modulepreload" href="/assets/wired-module.js">
        <link rel="stylesheet" href="/assets/wired-style.css">
      `)) as typeof fetch

    try {
      if (!supportsPrefetchHints()) {
        prefetchFrame('/admin/lists', { target: 'admin-content' })
        let response = await claimPrefetchedFrame(
          new URL('/admin/lists', window.location.href),
          'admin-content',
        )
        assert.ok(response, 'the frame warm must still complete without prefetch hints')
        assert.equal(
          recordedHints().length,
          0,
          'an engine without prefetch support must not receive hint elements',
        )
        return
      }

      prefetchFrame('/admin/lists', { target: 'admin-content' })
      await waitFor(
        () =>
          findHint('/assets/wired-module.js') !== undefined &&
          findHint('/assets/wired-style.css') !== undefined,
        'prefetchFrame must feed the warmed links into asset discovery',
      )

      assert.equal(
        findHint('/assets/wired-through-prefetch.js'),
        undefined,
        '#12557: defaultPrefetch omits <script src> elements from context.assets',
      )
    } finally {
      window.fetch = originalFetch
    }
  })
})
