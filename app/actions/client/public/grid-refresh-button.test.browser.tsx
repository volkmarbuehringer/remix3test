import { afterEach, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { render, type RenderResult } from 'remix/component/test'
import type { Handle, RemixNode } from 'remix/component'

import { FrameRefreshButton } from './grid-refresh-button.tsx'

// FrameRefreshButton owns its pending state in a Mixable controller and calls
// `handle.frame.reload()`. The component test harness's root frame reload
// throws, so drive a synthetic handle whose reload is a controllable spy.
// Covers the pending label/busy state, duplicate-click suppression, rejected
// reload reset, and aborted-reload reset through the real controller mix path.

let dispose: (() => void) | null = null

afterEach(() => {
  dispose?.()
  dispose = null
  document.body.replaceChildren()
})

interface Mounted {
  result: RenderResult
  reloads: () => number
  resolveReload: (signal?: AbortSignal) => void
  rejectReload: (error: Error) => void
}

function mount(): Mounted {
  let controller = new AbortController()
  let reloads = 0
  let pending: Array<{
    resolve: (signal: AbortSignal) => void
    reject: (error: Error) => void
  }> = []
  let inner: (() => RemixNode) | null = null
  let resultRef: RenderResult | null = null

  let handle = {
    props: {},
    signal: controller.signal,
    frame: {
      reload: () => {
        reloads++
        return new Promise<AbortSignal>((resolve, reject) => pending.push({ resolve, reject }))
      },
    },
    update: () => {
      if (resultRef && inner) resultRef.root.render(<div>{inner()}</div>)
    },
    queueTask: (task: () => void) => task(),
  } as unknown as Handle

  inner = FrameRefreshButton(handle) as unknown as () => RemixNode
  resultRef = render(<div>{inner()}</div>)
  let result = resultRef

  dispose = () => {
    controller.abort()
    result.cleanup()
  }

  return {
    result,
    reloads: () => reloads,
    resolveReload: (signal = new AbortController().signal) => {
      let call = pending.shift()
      assert.ok(call, 'an in-flight reload should be waiting')
      call!.resolve(signal)
    },
    rejectReload: (error) => {
      let call = pending.shift()
      assert.ok(call, 'an in-flight reload should be waiting')
      call!.reject(error)
    },
  }
}

function button(result: RenderResult): HTMLButtonElement {
  let element = result.container.querySelector('button')
  assert.ok(element, 'refresh button should render')
  return element!
}

describe('FrameRefreshButton', () => {
  it('shows pending state while reloading and suppresses a duplicate click', async (t) => {
    let mounted = mount()
    let el = button(mounted.result)

    assert.equal(el.textContent?.trim(), '↻ Aktualisieren')
    assert.equal(el.getAttribute('aria-busy'), 'false')

    await mounted.result.act(() => el.click())
    await t.waitFor(() => {
      assert.equal(button(mounted.result).textContent?.trim(), '⟳ Aktualisieren…')
      assert.equal(button(mounted.result).getAttribute('aria-busy'), 'true')
    })
    assert.equal(mounted.reloads(), 1)

    await mounted.result.act(() => button(mounted.result).click())
    assert.equal(mounted.reloads(), 1, 'a duplicate click while pending must be ignored')

    mounted.resolveReload()
    await t.waitFor(() => {
      assert.equal(button(mounted.result).textContent?.trim(), '↻ Aktualisieren')
      assert.equal(button(mounted.result).getAttribute('aria-busy'), 'false')
    })
  })

  it('resets pending state after a rejected reload', async (t) => {
    let mounted = mount()
    await mounted.result.act(() => button(mounted.result).click())
    await t.waitFor(() => assert.equal(mounted.reloads(), 1))

    mounted.rejectReload(new Error('offline'))
    await t.waitFor(() => {
      assert.equal(button(mounted.result).textContent?.trim(), '↻ Aktualisieren')
      assert.equal(button(mounted.result).getAttribute('aria-busy'), 'false')
    })
  })

  it('resets pending state when the reload signal is aborted', async (t) => {
    let mounted = mount()
    await mounted.result.act(() => button(mounted.result).click())
    await t.waitFor(() => assert.equal(mounted.reloads(), 1))

    let aborted = new AbortController()
    aborted.abort()
    mounted.resolveReload(aborted.signal)
    await t.waitFor(() => {
      assert.equal(button(mounted.result).textContent?.trim(), '↻ Aktualisieren')
      assert.equal(button(mounted.result).getAttribute('aria-busy'), 'false')
    })
  })
})
