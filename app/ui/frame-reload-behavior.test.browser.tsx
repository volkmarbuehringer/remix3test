import * as assert from 'remix/assert'
import {
  Frame,
  clientEntry,
  createRoot,
  run,
  type FrameHandle,
  type FrameReloadStartEvent,
  type Handle,
} from 'remix/component'
import { renderToStream } from 'remix/component/server'
import { afterEach, describe, it } from 'remix/test'

// Guards for the two #12274 frame behaviors the app depends on:
//
// - `app/assets/entry.tsx` changes a frame's `src` after an in-frame redirect
//   (`reconcileFrameRedirect`), and route frames can change their `src` prop.
//   A frame that has already committed content must reload in
//   place while nested frames or client entries are still loading, instead of
//   remounting with its fallback. This is the regression test for #12274: it
//   fails on the previous `0cab1903` pin.
// - Lists/admin entries listen for `reloadStart`/`reloadComplete` to show a
//   loading state and flush pending edits. Since #12183 (pin `848e2fbe`) each
//   direct `frame.reload()` announces its own `reloadStart`; a superseded
//   reload finishes aborted without a `reloadComplete`, and only the active
//   reload completes. This pins that contract against future regressions.

function withResolvers<T>() {
  let resolve!: (value: T) => void
  let promise = new Promise<T>((res) => {
    resolve = res
  })
  return [promise, resolve] as const
}

async function drain(stream: ReadableStream<Uint8Array>): Promise<string> {
  return await new Response(stream).text()
}

async function* readChunks(stream: ReadableStream<Uint8Array>): AsyncGenerator<string, void, void> {
  let reader = stream.getReader()
  let decoder = new TextDecoder()
  while (true) {
    let { done, value } = await reader.read()
    if (done) break
    yield decoder.decode(value)
  }
}

function streamFromChunks(chunks: Array<string | Promise<string>>): ReadableStream<Uint8Array> {
  let encoder = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      for (let chunk of chunks) {
        controller.enqueue(encoder.encode(typeof chunk === 'string' ? chunk : await chunk))
      }
      controller.close()
    },
  })
}

function frameMarkerId(chunk: string): string {
  let match = chunk.match(/<!--\s*rmx:f:([^ ]+)\s*-->/)
  if (!match) throw new Error('Expected a frame marker in the streamed chunk')
  return match[1]!
}

async function waitForFrameMarker(chunk: string): Promise<void> {
  let marker = new RegExp(`<!--\\s*rmx:f:${frameMarkerId(chunk)}\\s*-->`)
  await waitFor(() => marker.test(document.documentElement.innerHTML), 'the frame marker')
}

async function waitFor(check: () => boolean, message: string): Promise<void> {
  let deadline = Date.now() + 2_000
  while (Date.now() < deadline) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`Timed out waiting for ${message}`)
}

let dispose: (() => void) | null = null

afterEach(() => {
  dispose?.()
  dispose = null
  document.body.replaceChildren()
})

type ReloadReentryHarness = {
  events: string[]
  reloadStartEvents: FrameReloadStartEvent[]
  reload: () => Promise<AbortSignal>
  resolveFirstReload: (content: string) => void
  resolveSecondReload: (content: string) => void
  resolveCalls: () => number
  src: () => string
  dispose: () => void
}

async function mountReloadReentry(): Promise<ReloadReentryHarness> {
  let frameHandle: FrameHandle | undefined
  let events: string[] = []
  let reloadStartEvents: FrameReloadStartEvent[] = []
  let callCount = 0
  let [firstReload, resolveFirstReload] = withResolvers<string>()
  let [secondReload, resolveSecondReload] = withResolvers<string>()

  let ReloadButton = clientEntry(
    '/assets/reload-reentry.js#ReloadReentry',
    function ReloadReentry(handle: Handle) {
      frameHandle = handle.frame
      return () => <button id="reload-reentry">Reload</button>
    },
  )

  let html = await drain(
    renderToStream(
      <main>
        <Frame src="/reload-reentry" fallback={<div id="reload-fallback">Loading…</div>} />
      </main>,
      {
        resolveFrame: async () =>
          await drain(
            renderToStream(
              <section>
                <p id="reload-value">Initial</p>
                <ReloadButton />
              </section>,
            ),
          ),
      },
    ),
  )
  document.body.innerHTML = html

  let app = run({
    loadModule(moduleUrl, exportName) {
      if (moduleUrl === '/assets/reload-reentry.js' && exportName === 'ReloadReentry') {
        return ReloadButton
      }
      throw new Error(`Unexpected module: ${moduleUrl}#${exportName}`)
    },
    resolveFrame(src: string) {
      if (src !== '/reload-reentry') throw new Error(`Unexpected frame src: ${src}`)
      callCount++
      if (callCount === 1) return firstReload
      if (callCount === 2) return secondReload
      throw new Error(`Unexpected reload call count: ${callCount}`)
    },
  })
  dispose = () => app.dispose()
  await app.ready()

  assert.ok(frameHandle, 'the frame handle is available after hydration')
  frameHandle.addEventListener('reloadStart', (event) => {
    events.push('start')
    reloadStartEvents.push(event)
  })
  frameHandle.addEventListener('reloadComplete', () => events.push('complete'))
  let hydratedFrameHandle = frameHandle

  return {
    events,
    reloadStartEvents,
    reload: () => hydratedFrameHandle.reload(),
    resolveFirstReload,
    resolveSecondReload,
    resolveCalls: () => callCount,
    src: () => hydratedFrameHandle.src,
    dispose: () => {
      dispose?.()
      dispose = null
    },
  }
}

describe('frame reload behavior', () => {
  it('keeps committed content when src changes while a sub-frame client entry loads', async () => {
    let rootContainer = document.createElement('div')
    document.body.append(rootContainer)

    let SlowEntry = clientEntry('/assets/slow-entry.js#SlowEntry', function SlowEntry() {
      return () => <p id="slow">Slow</p>
    })
    let firstContent = await drain(
      renderToStream(
        <section id="first">
          <Frame src="/sub" />
        </section>,
        { resolveFrame: async () => await drain(renderToStream(<SlowEntry />)) },
      ),
    )
    let [slowModule, resolveSlowModule] = withResolvers<Function>()
    let [slowModuleRequested, markSlowModuleRequested] = withResolvers<void>()
    let [secondContent, resolveSecondContent] = withResolvers<string>()
    let root = createRoot(rootContainer, {
      frameInit: {
        resolveFrame(src) {
          if (src === '/first') return firstContent
          if (src === '/second') return secondContent
          throw new Error(`Unexpected frame src: ${src}`)
        },
        loadModule() {
          markSlowModuleRequested()
          return slowModule
        },
      },
    })
    dispose = () => root.dispose()

    let fallback = <p id="fallback">Loading...</p>
    root.render(<Frame src="/first" fallback={fallback} />)
    root.flush()
    await slowModuleRequested
    assert.ok(
      rootContainer.querySelector('#first'),
      'the parent frame commits before its sub-frame client entry loads',
    )

    let sawFallback = false
    let observer = new MutationObserver(() => {
      if (rootContainer.querySelector('#fallback')) sawFallback = true
    })
    observer.observe(rootContainer, { childList: true, subtree: true })

    root.render(<Frame src="/second" fallback={fallback} />)
    root.flush()
    resolveSecondContent('<p id="second">Second</p>')
    await waitFor(() => rootContainer.querySelector('#second') !== null, 'the second frame content')

    observer.disconnect()
    assert.equal(sawFallback, false, 'the fallback must not flash while the sub-frame is loading')
    assert.equal(rootContainer.querySelector('#first'), null, 'the first content is replaced')
    resolveSlowModule(SlowEntry)
  })

  it('announces each re-entered reload and completes only the active one', async () => {
    let harness = await mountReloadReentry()
    let firstReloadPromise = harness.reload()
    let secondReloadPromise = harness.reload()

    harness.resolveFirstReload('<section><p id="reload-value">Stale</p></section>')
    await firstReloadPromise
    assert.deepEqual(
      harness.events,
      ['start', 'start'],
      'each direct reload announces its own start',
    )

    harness.resolveSecondReload('<section><p id="reload-value">Fresh</p></section>')
    await secondReloadPromise
    assert.deepEqual(
      harness.events,
      ['start', 'start', 'complete'],
      'only the active reload completes',
    )
    assert.equal(
      (await harness.reloadStartEvents[1]!.finished).aborted,
      false,
      'the active reloadStart finishes with its own signal',
    )
    assert.equal(document.querySelector('#reload-value')?.textContent, 'Fresh')
  })

  it('finishes a superseded reload aborted without rendering its response', async () => {
    let harness = await mountReloadReentry()
    let firstReloadPromise = harness.reload()
    let secondReloadPromise = harness.reload()

    harness.resolveFirstReload('<section><p id="reload-value">Stale</p></section>')
    let firstSignal = await firstReloadPromise
    assert.equal(firstSignal.aborted, true, 'the superseded reload finishes aborted')
    assert.equal(
      (await harness.reloadStartEvents[0]!.finished).aborted,
      true,
      'the superseded reloadStart finishes aborted',
    )
    assert.deepEqual(
      harness.events,
      ['start', 'start'],
      'the superseded reload must not dispatch reloadComplete',
    )
    assert.equal(
      document.querySelector('#reload-value')?.textContent,
      'Initial',
      'the superseded response must never render',
    )

    harness.resolveSecondReload('<section><p id="reload-value">Fresh</p></section>')
    await secondReloadPromise
    assert.equal(document.querySelector('#reload-value')?.textContent, 'Fresh')
  })

  it('returns an aborted signal without side effects when reloading a disposed frame', async () => {
    let harness = await mountReloadReentry()
    let srcBefore = harness.src()
    let resolveCallsBefore = harness.resolveCalls()

    harness.dispose()
    let signal = await harness.reload()

    assert.equal(signal.aborted, true, 'a disposed frame must finish reload aborted')
    assert.deepEqual(harness.events, [], 'a disposed frame must not dispatch reload events')
    assert.equal(
      harness.resolveCalls(),
      resolveCallsBefore,
      'a disposed frame must not call resolveFrame()',
    )
    assert.equal(harness.src(), srcBefore, 'a disposed frame must not mutate its src')
  })

  it('leaves a pending nested lazy frame alone when an ancestor reload is already aborted', async () => {
    // Ported from the vendor `frame-reload-model` pre-aborted case (#12530). A
    // reload whose signal aborts while its response is rendering must not
    // start (or re-start) a nested lazy frame with that already-aborted signal:
    // the fallback stays, no request goes out, and no reloadStart is announced.
    let container = document.createElement('div')
    document.body.append(container)

    let frames: Handle['frames'] | undefined
    let ancestorCalls = 0
    let lazyRequests: string[] = []
    let lazyReloadStarts = 0
    let abortTriggered = false
    let secondAncestorResponse = Promise.withResolvers<string>()
    let lazyResponse = Promise.withResolvers<string>()

    function AbortDuringRender(handle: Handle<{ active: boolean }>) {
      return () => {
        if (handle.props.active && !abortTriggered) {
          abortTriggered = true
          // Public frame handle: this starts a newer reload and aborts the
          // ancestor response currently being rendered.
          let ancestor = handle.frames.get('ancestor')
          if (ancestor) void ancestor.reload().catch(() => {})
        }
        return <span data-abort-sentinel="" />
      }
    }

    function AncestorContent(handle: Handle<{ active: boolean }>) {
      return () => (
        <div>
          <AbortDuringRender active={handle.props.active} />
          <Frame
            name="lazy"
            src="/lazy"
            loading="lazy"
            fallback={<span id="lazy-fallback">Lazy waiting</span>}
          />
        </div>
      )
    }

    function Harness(handle: Handle) {
      frames = handle.frames
      return () => (
        <Frame
          name="ancestor"
          src="/ancestor"
          fallback={<p id="ancestor-fallback">Ancestor waiting</p>}
        />
      )
    }

    let root = createRoot(container, {
      frameInit: {
        src: '/',
        resolveFrame(src) {
          switch (src) {
            case '/ancestor':
              ancestorCalls++
              if (ancestorCalls === 1) return <AncestorContent active={false} />
              if (ancestorCalls === 2) return <AncestorContent active />
              return secondAncestorResponse.promise
            case '/lazy':
              lazyRequests.push(src)
              return lazyResponse.promise
            default:
              throw new Error(`Unexpected frame src: ${src}`)
          }
        },
      },
    })
    dispose = () => root.dispose()

    root.render(<Harness />)
    root.flush()

    await waitFor(() => lazyRequests.length === 1, 'the nested lazy frame to start its request')
    let lazyFrame = frames!.get('lazy')
    assert.ok(lazyFrame, 'the nested lazy frame is addressable')
    lazyFrame.addEventListener('reloadStart', (event) => {
      if (event.src === '/lazy') lazyReloadStarts++
    })
    let fallback = container.querySelector('#lazy-fallback')
    assert.ok(fallback, 'the lazy fallback renders while its request is pending')

    let ancestor = frames!.get('ancestor')
    assert.ok(ancestor, 'the ancestor frame is addressable')
    let ancestorReload = await ancestor.reload()

    assert.equal(abortTriggered, true, 'the reload was aborted while its response rendered')
    assert.equal(ancestorReload.aborted, true, 'the superseded ancestor reload finishes aborted')
    assert.equal(lazyRequests.length, 1, 'the pre-aborted ancestor must not request the lazy src')
    assert.equal(
      lazyReloadStarts,
      0,
      'the pre-aborted ancestor must not announce a reload for the lazy src',
    )
    assert.equal(
      container.querySelector('#lazy-fallback'),
      fallback,
      'the lazy frame stays in its pending fallback instead of flipping out of it',
    )
  })

  it('pairs child reload events when a top-frame reload takes over', async () => {
    // Ported from the vendor frame test at d4a24d56. The reload-pair state
    // machine landed in #12200, so this also passes on the previous 0cab1903
    // pin; it pins the one-pair contract against future regressions. The
    // #12274 regression guard is the src-change case above (it fails on
    // 0cab1903).
    let childReloadStartEvents = 0
    let childReloadCompleteEvents = 0
    let [childReloadCompleted, markChildReloadCompleted] = withResolvers<void>()
    let reloadTopFromChild: undefined | (() => Promise<unknown>)

    let ChildReloadObserver = clientEntry(
      '/assets/child-reload-observer.js#ChildReloadObserver',
      function ChildReloadObserver(handle: Handle) {
        reloadTopFromChild = async () => {
          handle.frame.addEventListener(
            'reloadStart',
            () => {
              childReloadStartEvents++
            },
            { once: true },
          )
          handle.frame.addEventListener(
            'reloadComplete',
            () => {
              childReloadCompleteEvents++
              markChildReloadCompleted()
            },
            { once: true },
          )
          return await handle.frames.top.reload()
        }

        return () => <button id="reload-top-from-child">Reload top</button>
      },
    )

    async function renderChildFrame(label: string) {
      return await drain(
        renderToStream(
          <section id="event-child-frame-content">
            <p id="event-child-frame-label">{label}</p>
            <ChildReloadObserver />
          </section>,
        ),
      )
    }

    function renderDocument(childContent: string | Promise<string>) {
      return renderToStream(
        <html>
          <head />
          <body>
            <main>
              <p id="event-top-frame-label">Top frame</p>
              <Frame
                name="event-child"
                src="/event-child"
                fallback={<span id="event-child-frame-fallback">Loading child...</span>}
              />
            </main>
          </body>
        </html>,
        {
          resolveFrame(src: string) {
            if (src === '/event-child') return childContent
            throw new Error(`Unexpected frame src: ${src}`)
          },
        },
      )
    }

    let initialDocument = new DOMParser().parseFromString(
      await drain(renderDocument(renderChildFrame('Initial child'))),
      'text/html',
    )
    document.documentElement.innerHTML = initialDocument.documentElement.innerHTML

    let [childReloadPromise, resolveChildReload] = withResolvers<string>()
    let streamedReload = renderDocument(childReloadPromise)
    let streamedChunks = readChunks(streamedReload)
    let firstChunk = await streamedChunks.next()
    if (firstChunk.done) throw new Error('the top-frame shell must stream first')
    resolveChildReload(await renderChildFrame('Reloaded child'))
    let secondChunk = await streamedChunks.next()
    if (secondChunk.done) throw new Error('the child frame must stream next')
    let [secondChunkPromise, releaseSecondChunk] = withResolvers<string>()

    let app = run({
      loadModule(moduleUrl, exportName) {
        if (
          moduleUrl === '/assets/child-reload-observer.js' &&
          exportName === 'ChildReloadObserver'
        ) {
          return ChildReloadObserver
        }
        throw new Error(`Unexpected module: ${moduleUrl}#${exportName}`)
      },
      resolveFrame(src) {
        if (src === document.location.href) {
          return streamFromChunks(['<!DOCTYPE html>', firstChunk.value, secondChunkPromise])
        }
        throw new Error(`Unexpected frame src: ${src}`)
      },
    })
    dispose = () => app.dispose()
    await app.ready()

    assert.equal(document.getElementById('event-child-frame-label')?.textContent, 'Initial child')

    assert.ok(reloadTopFromChild, 'the child entry must expose the top-frame reload')
    let reloadPromise = reloadTopFromChild()
    await waitForFrameMarker(firstChunk.value)

    assert.equal(childReloadStartEvents, 1)
    assert.equal(childReloadCompleteEvents, 0)
    assert.equal(document.getElementById('event-child-frame-fallback'), null)
    assert.equal(
      document.getElementById('event-child-frame-label')?.textContent,
      'Initial child',
      'the old child content stays visible while the top reload is in flight',
    )

    releaseSecondChunk(secondChunk.value)
    await Promise.all([reloadPromise, childReloadCompleted])

    assert.equal(childReloadStartEvents, 1)
    assert.equal(childReloadCompleteEvents, 1, 'exactly one reloadComplete for the child')
    assert.equal(document.getElementById('event-child-frame-fallback'), null)
    assert.equal(document.getElementById('event-child-frame-label')?.textContent, 'Reloaded child')
  })
})
