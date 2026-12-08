import { describe, it, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { render, type RenderResult } from 'remix/component/test'

import { LazyFrame } from './lazy-frame.browser.tsx'

// ---------------------------------------------------------------------------
// LazyFrame — defers a Frame until its host approaches the viewport
//
// The component pools IntersectionObservers by rootMargin, so a long list of
// frames creates one observer instead of one per frame. These tests drive the
// real clientEntry through the component test renderer with a fake observer:
// no Frame (and no request) before intersection, one shared observer per
// margin, and the mounted Frame staying in place afterwards.
// ---------------------------------------------------------------------------

type FakeObserverInstance = {
  callback: IntersectionObserverCallback
  options: IntersectionObserverInit | undefined
  observed: Set<Element>
  disconnected: boolean
}

let instances: FakeObserverInstance[] = []
let originalObserver: typeof IntersectionObserver | undefined
let root: RenderResult | null = null
let resolveCalls: string[] = []

class FakeIntersectionObserver {
  #instance: FakeObserverInstance

  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.#instance = {
      callback,
      options,
      observed: new Set(),
      disconnected: false,
    }
    instances.push(this.#instance)
  }

  observe(target: Element) {
    this.#instance.observed.add(target)
  }

  unobserve(target: Element) {
    this.#instance.observed.delete(target)
  }

  disconnect() {
    this.#instance.disconnected = true
    this.#instance.observed.clear()
  }

  takeRecords(): IntersectionObserverEntry[] {
    return []
  }
}

function installFakeObserver(): void {
  originalObserver ??= window.IntersectionObserver
  instances = []
  window.IntersectionObserver = FakeIntersectionObserver as unknown as typeof IntersectionObserver
}

function intersect(index: number, target: Element, isIntersecting = true): void {
  let instance = instances[index]
  assert.ok(instance, `expected observer #${index}`)
  instance.callback(
    [{ target, isIntersecting } as IntersectionObserverEntry],
    instance as unknown as IntersectionObserver,
  )
}

function frameInit() {
  return {
    src: '/',
    resolveFrame: (src: string) => {
      resolveCalls.push(src)
      return Promise.resolve(`<div id="frame-content">${src}</div>`)
    },
  }
}

afterEach(() => {
  root?.cleanup()
  root = null
  resolveCalls = []
  instances = []
  if (originalObserver) {
    window.IntersectionObserver = originalObserver
    originalObserver = undefined
  }
  document.body.replaceChildren()
  for (let style of document.head.querySelectorAll('style[data-rmx-style]')) style.remove()
})

describe('LazyFrame', () => {
  it('renders the server placeholder without mounting a Frame', () => {
    installFakeObserver()
    root = render(
      <LazyFrame src="/lazy" fallback={<div id="frame-fallback">Wird geladen…</div>}>
        <div id="placeholder">Platzhalter</div>
      </LazyFrame>,
      { frameInit: frameInit() },
    )

    let placeholder = root.container.querySelector('#placeholder')
    assert.ok(placeholder, 'the server-rendered children stay visible')
    let host = placeholder.parentElement
    assert.ok(host, 'the LazyFrame host wraps the placeholder')
    assert.equal(instances.length, 1, 'one observer is created for the host')
    assert.ok(instances[0]!.observed.has(host!), 'the host is observed')
    assert.equal(resolveCalls.length, 0, 'no frame request before intersection')
  })

  it('mounts the Frame and requests its src when the host intersects', async (t) => {
    installFakeObserver()
    root = render(
      <LazyFrame src="/lazy" fallback={<div id="frame-fallback">Wird geladen…</div>}>
        <div id="placeholder">Platzhalter</div>
      </LazyFrame>,
      { frameInit: frameInit() },
    )

    let host = root.container.querySelector('#placeholder')!.parentElement!
    await root.act(() => intersect(0, host))

    assert.deepEqual(resolveCalls, ['/lazy'], 'the frame requests its src once')
    await t.waitFor(() =>
      assert.ok(root!.container.querySelector('#frame-content'), 'the frame content renders'),
    )
  })

  it('pools observers by rootMargin instead of one per frame', () => {
    installFakeObserver()
    root = render(
      <div>
        <LazyFrame src="/a" rootMargin="320px 0px">
          <span id="a">A</span>
        </LazyFrame>
        <LazyFrame src="/b" rootMargin="320px 0px">
          <span id="b">B</span>
        </LazyFrame>
        <LazyFrame src="/c" rootMargin="50px">
          <span id="c">C</span>
        </LazyFrame>
      </div>,
      { frameInit: frameInit() },
    )

    assert.equal(instances.length, 2, 'two rootMargins create two observers')
    assert.equal(instances[0]!.observed.size, 2, 'the shared observer watches both hosts')
    assert.equal(instances[1]!.observed.size, 1, 'the distinct margin has its own observer')
  })

  it('keeps a mounted Frame after it leaves the viewport', async (t) => {
    installFakeObserver()
    root = render(
      <LazyFrame src="/lazy" fallback={<div>Wird geladen…</div>}>
        <div id="placeholder">Platzhalter</div>
      </LazyFrame>,
      { frameInit: frameInit() },
    )

    let host = root.container.querySelector('#placeholder')!.parentElement!
    await root.act(() => intersect(0, host))
    await t.waitFor(() => assert.ok(root!.container.querySelector('#frame-content')))

    await root.act(() => intersect(0, host, false))

    assert.ok(
      root.container.querySelector('#frame-content'),
      'leaving the viewport does not unmount the loaded Frame',
    )
    assert.equal(resolveCalls.length, 1, 'leaving the viewport does not refetch')
  })

  it('disconnects the pooled observer when the host unmounts', () => {
    installFakeObserver()
    root = render(
      <LazyFrame src="/lazy">
        <div id="placeholder">Platzhalter</div>
      </LazyFrame>,
      { frameInit: frameInit() },
    )

    assert.equal(instances[0]!.disconnected, false)
    root.cleanup()
    root = null

    assert.equal(instances[0]!.disconnected, true, 'the last host disconnects the observer')
  })

  it('pauses descendant animations while the host is inactive', async () => {
    installFakeObserver()
    root = render(
      <LazyFrame src="/lazy" pauseAnimationsWhenInactive>
        <div id="animated">Platzhalter</div>
      </LazyFrame>,
      { frameInit: frameInit() },
    )

    let host = root.container.querySelector('#animated')!.parentElement!
    let animated = root.container.querySelector<HTMLElement>('#animated')!
    assert.equal(
      getComputedStyle(animated).animationPlayState,
      'paused',
      'the inactive host pauses descendant animations',
    )

    // The 0px activity observer is created after the 320px loading observer.
    await root.act(() => intersect(1, host))
    assert.equal(
      getComputedStyle(animated).animationPlayState,
      'running',
      'intersecting the host resumes descendant animations',
    )
  })
})
