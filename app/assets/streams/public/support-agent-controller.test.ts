import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import {
  createSupportAgentStreamController,
  deferPanelFormToRuntime,
  EMPTY_TURN_FALLBACK,
  type SupportAgentUiDelegate,
  type SupportAgentFrame,
} from './support-agent-controller.ts'
import { frames } from '../../../routes.ts'

/** Pure state-machine tests, no DOM: the delegate records every call. */
describe('SupportAgentStreamController', () => {
  function make({
    signal = new AbortController().signal,
    panelFrame = null,
  }: { signal?: AbortSignal; panelFrame?: SupportAgentFrame | null } = {}) {
    let recorded: Array<Record<string, unknown>> = []
    let delegate: SupportAgentUiDelegate = {
      showThinking: () => recorded.push({ op: 'showThinking' }),
      hideThinking: () => recorded.push({ op: 'hideThinking' }),
      appendAgentMessage: () => {
        recorded.push({ op: 'appendAgentMessage' })
        return document.createElement('div')
      },
      updateLastAgentMessage: (text) => recorded.push({ op: 'updateLastAgentMessage', text }),
      finalizeAgentMessage: (fallbackText) =>
        recorded.push({ op: 'finalizeAgentMessage', fallbackText }),
      clearAgentMessageEl: () => recorded.push({ op: 'clearAgentMessageEl' }),
      appendStatusMessage: (text, isError) =>
        recorded.push({ op: 'appendStatusMessage', text, isError }),
      appendUserMessage: (text) => recorded.push({ op: 'appendUserMessage', text }),
      setFormEnabled: (enabled) => recorded.push({ op: 'setFormEnabled', enabled }),
      showErrorWithRetry: (message) => recorded.push({ op: 'showErrorWithRetry', message }),
      setPreviewVisible: (visible, path) =>
        recorded.push({ op: 'setPreviewVisible', visible, path }),
      renderQuestionCard: (mount) => recorded.push({ op: 'renderQuestionCard', mount }),
      renderApprovalCard: (mount) => recorded.push({ op: 'renderApprovalCard', mount }),
      renderToolResult: (result, toolName) =>
        recorded.push({ op: 'renderToolResult', result, toolName }),
      hasQuestionGate: () => false,
      hasApprovalGate: () => false,
      removeQuestionGate: () => recorded.push({ op: 'removeQuestionGate' }),
      removeApprovalGate: () => recorded.push({ op: 'removeApprovalGate' }),
    }
    let framesRequested: Array<string | null> = []
    let getActivePanelFrame = (): SupportAgentFrame | null => {
      framesRequested.push('panel')
      return panelFrame
    }
    let getFrame = (): SupportAgentFrame | null => {
      framesRequested.push('named')
      return null
    }
    let controller = createSupportAgentStreamController(delegate, {
      signal,
      getActivePanelFrame,
      getFrame,
      reconnectHref: '/admin/support-agent/reconnect',
    })
    return { delegate, controller, framesRequested, calls: recorded }
  }

  /**
   * A fetch stub that honors the passed `signal` like a real fetch: rejects
   * with an `AbortError` when the signal aborts (or is already aborted), and
   * otherwise stays pending — so a test controls when the request settles.
   */
  function abortableFetch(requests: string[]): typeof fetch {
    let abortError = () => {
      let err = new Error('The operation was aborted')
      err.name = 'AbortError'
      return err
    }
    return (async (url: RequestInfo | URL, init?: RequestInit) => {
      requests.push(String(url))
      return new Promise<Response>((_, reject) => {
        if (init?.signal?.aborted) {
          reject(abortError())
          return
        }
        init?.signal?.addEventListener('abort', () => reject(abortError()))
      })
    }) as typeof fetch
  }

  function calls(
    state: { calls: Array<Record<string, unknown>> },
    op: string,
  ): Array<Record<string, unknown>> {
    return state.calls.filter((c) => c.op === op)
  }

  function sseResponse(events: Array<{ type: string; data: string }>): Response {
    let encoder = new TextEncoder()
    let body = new ReadableStream({
      start(controller) {
        for (let { type, data } of events) {
          controller.enqueue(encoder.encode(`event: ${type}\ndata: ${data}\n\n`))
        }
        controller.close()
      },
    })
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
  }

  it('failed turns are re-submitted through the retry state machine', async () => {
    let state = make()
    let requests: Array<{ url: string; method: string | null }> = []
    let failResponse = new Response('data: {"error":"kaputt"}\n', {
      status: 500,
      headers: { 'Content-Type': 'text/plain' },
    })
    let originalFetch = globalThis.fetch
    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(url), method: init?.method ?? null })
      if (requests.length === 1) return failResponse
      return sseResponse([{ type: 'complete', data: JSON.stringify({}) }])
    }) as typeof fetch

    try {
      await state.controller.startStream('/admin/support-agent/too', { method: 'POST' })
      let errorRow = calls(state, 'showErrorWithRetry')[0] as Record<string, unknown>
      assert.ok(errorRow, 'a failed turn renders the retriable error row')
      assert.ok(String(errorRow.message).includes('kaputt'))

      state.calls.length = 0
      await state.controller.retry()
      // retry() fire-and-forgets its stream; give the (stubbed) fetch a tick.
      await new Promise((r) => setTimeout(r, 20))
      assert.equal(requests.length, 2, 'retry re-submits')
      assert.deepEqual(
        { url: requests[1]!.url, method: requests[1]!.method },
        {
          url: '/admin/support-agent/too',
          method: 'POST',
        },
      )
      assert.deepEqual(
        calls(state, 'setFormEnabled').map((c) => c.enabled),
        [false, true],
      )
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('a completed turn clears the retry submission and re-enables the composer', async () => {
    let state = make()
    let requests = 0
    let originalFetch = globalThis.fetch
    globalThis.fetch = (async () => {
      requests++
      return sseResponse([
        { type: 'start', data: JSON.stringify({ runId: 'r-2' }) },
        { type: 'message', data: JSON.stringify({ text: 'Etwa so.' }) },
        { type: 'complete', data: JSON.stringify({}) },
      ])
    }) as typeof fetch
    try {
      await state.controller.startStream('/admin/support-agent', { method: 'POST' })
    } finally {
      globalThis.fetch = originalFetch
    }
    // The completion path must not leave a retry candidate for a satisfied turn.
    await state.controller.retry()
    assert.equal(requests, 1, 'retry() after completion submits nothing')
    assert.deepEqual(
      calls(state, 'setFormEnabled').map((c) => c.enabled),
      [true],
    )
  })

  it('passes the tool name through to the result renderer', async () => {
    let state = make()
    let originalFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      sseResponse([
        { type: 'start', data: JSON.stringify({ runId: 'r-tool' }) },
        {
          type: 'tool-result',
          data: JSON.stringify({
            toolName: 'search_tools',
            toolCallId: 't-1',
            result: { results: [], loaded: [] },
          }),
        },
        { type: 'complete', data: JSON.stringify({}) },
      ])) as typeof fetch
    try {
      await state.controller.startStream('/admin/support-agent', { method: 'POST' })
    } finally {
      globalThis.fetch = originalFetch
    }

    assert.deepEqual(calls(state, 'renderToolResult'), [
      {
        op: 'renderToolResult',
        result: { results: [], loaded: [] },
        toolName: 'search_tools',
      },
    ])
  })

  it('ends a tool-only turn with a readable fallback instead of reloading', async () => {
    let reloaded = 0
    let state = make({
      panelFrame: {
        reload: async () => {
          reloaded++
        },
      },
    })
    let originalFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      sseResponse([
        { type: 'start', data: JSON.stringify({ runId: 'r-empty' }) },
        {
          type: 'tool-result',
          data: JSON.stringify({
            toolName: 'get_weather',
            toolCallId: 't-2',
            result: { location: 'Frankfurt', temperature: 9 },
          }),
        },
        { type: 'complete', data: JSON.stringify({}) },
      ])) as typeof fetch
    try {
      await state.controller.startStream('/admin/support-agent', { method: 'POST' })
    } finally {
      globalThis.fetch = originalFetch
    }

    assert.equal(
      calls(state, 'finalizeAgentMessage')[0]?.fallbackText,
      EMPTY_TURN_FALLBACK,
      'the turn needs a visible answer',
    )
    assert.equal(reloaded, 0, 'a fallback must survive as the live transcript')
  })

  it('reloads the panel after a text answer instead of adding a fallback', async () => {
    let reloaded = 0
    let state = make({
      panelFrame: {
        reload: async () => {
          reloaded++
        },
      },
    })
    let originalFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      sseResponse([
        { type: 'start', data: JSON.stringify({ runId: 'r-answer' }) },
        { type: 'message', data: JSON.stringify({ text: 'In Frankfurt sind es 9 °C.' }) },
        { type: 'complete', data: JSON.stringify({}) },
      ])) as typeof fetch
    try {
      await state.controller.startStream('/admin/support-agent', { method: 'POST' })
    } finally {
      globalThis.fetch = originalFetch
    }

    assert.equal(calls(state, 'finalizeAgentMessage')[0]?.fallbackText, undefined)
    assert.equal(reloaded, 1, 'a text answer is re-rendered from the server transcript')
  })

  /**
   * Node has no HTMLFormElement: `new FormData(fakeForm)` throws, so tests
   * that drive `frameFormSubmit` stub the constructor. The aborted paths only
   * construct the FormData — they never mutate it.
   */
  function stubFormData(): () => void {
    let original = globalThis.FormData
    globalThis.FormData = class {
      set(_name: string, _value: unknown) {}
    } as unknown as typeof FormData
    return () => {
      globalThis.FormData = original
    }
  }

  it('frameFormSubmit aborts with the component signal: marker cleared, no error row, no reload', async () => {
    let component = new AbortController()
    let reloaded = 0
    let state = make({
      signal: component.signal,
      panelFrame: {
        reload: async () => {
          reloaded++
        },
      },
    })
    let requests: string[] = []
    let originalFetch = globalThis.fetch
    let restoreFormData = stubFormData()
    globalThis.fetch = abortableFetch(requests)
    try {
      let form = { method: 'POST', action: '/admin/support-agent/panel-action' } as HTMLFormElement

      let pending = state.controller.frameFormSubmit(form)
      await new Promise((r) => setTimeout(r, 5))
      assert.equal(state.controller.frameFormBusy(), true, 'in-flight marker set while pending')
      assert.deepEqual(requests, ['/admin/support-agent/panel-action'])

      component.abort()
      await pending

      assert.equal(state.controller.frameFormBusy(), false, 'in-flight marker cleared after abort')
      assert.equal(reloaded, 0, 'no panel reload after an aborted submission')
      assert.deepEqual(
        calls(state, 'appendStatusMessage').filter((c) => c.isError),
        [],
        'an intentional abort is not reported as a failed submission',
      )
    } finally {
      globalThis.fetch = originalFetch
      restoreFormData()
    }
  })

  it('frameFormSubmit with an already-aborted component signal settles without an error row', async () => {
    let component = new AbortController()
    component.abort()
    let state = make({ signal: component.signal })
    let requests: string[] = []
    let originalFetch = globalThis.fetch
    let restoreFormData = stubFormData()
    globalThis.fetch = abortableFetch(requests)
    try {
      let form = { method: 'POST', action: '/admin/support-agent/panel-action' } as HTMLFormElement

      await state.controller.frameFormSubmit(form)

      assert.equal(state.controller.frameFormBusy(), false, 'in-flight marker cleared')
      assert.deepEqual(
        calls(state, 'appendStatusMessage').filter((c) => c.isError),
        [],
        'no error row when the component was already torn down',
      )
    } finally {
      globalThis.fetch = originalFetch
      restoreFormData()
    }
  })

  it('startStream leaves the UI untouched when the component aborts', async () => {
    let component = new AbortController()
    let state = make({ signal: component.signal })
    let requests: string[] = []
    let originalFetch = globalThis.fetch
    globalThis.fetch = abortableFetch(requests)
    try {
      let pending = state.controller.startStream('/admin/support-agent', { method: 'POST' })
      await new Promise((r) => setTimeout(r, 5))
      assert.deepEqual(requests, ['/admin/support-agent'])
      let beforeAbort = state.calls.length

      component.abort()
      await pending

      assert.equal(
        state.calls.length,
        beforeAbort,
        'an aborted stream must not hide thinking, show an error, or touch the composer',
      )
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('startStream ignores a failed response body aborted by the component signal', async () => {
    let component = new AbortController()
    let state = make({ signal: component.signal })
    let bodyStarted = Promise.withResolvers<void>()
    let originalFetch = globalThis.fetch
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      let body = new ReadableStream({
        start(controller) {
          bodyStarted.resolve()
          init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason), {
            once: true,
          })
        },
      })
      return new Response(body, { status: 500, statusText: 'Internal Server Error' })
    }) as typeof fetch
    try {
      let pending = state.controller.startStream('/admin/support-agent', { method: 'POST' })
      await bodyStarted.promise
      let beforeAbort = state.calls.length

      component.abort()
      await pending

      assert.equal(
        state.calls.length,
        beforeAbort,
        'a failed response body aborted by the component must not touch the UI',
      )
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('reconnect ignores a response that settles after the component aborts', async () => {
    let component = new AbortController()
    let state = make({ signal: component.signal })
    let originalFetch = globalThis.fetch
    let response = Promise.withResolvers<Response>()
    globalThis.fetch = (() => response.promise) as typeof fetch
    try {
      let pending = state.controller.reconnect()
      component.abort()
      response.resolve(
        new Response(
          JSON.stringify({
            status: 'suspended',
            runId: 'run-late',
            gateType: 'question',
            suspendPayload: { question: 'Zu spät?' },
          }),
          { status: 200 },
        ),
      )
      await pending

      assert.deepEqual(calls(state, 'renderQuestionCard'), [], 'no question gate after abort')
      assert.deepEqual(calls(state, 'renderApprovalCard'), [], 'no approval gate after abort')
      assert.deepEqual(calls(state, 'setFormEnabled'), [], 'no composer mutation after abort')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('reconnect aborts with the component signal and renders no gate', async () => {
    let component = new AbortController()
    let state = make({ signal: component.signal })
    let requests: string[] = []
    let originalFetch = globalThis.fetch
    globalThis.fetch = abortableFetch(requests)
    try {
      let pending = state.controller.reconnect()
      await new Promise((r) => setTimeout(r, 5))
      assert.deepEqual(requests, ['/admin/support-agent/reconnect'])

      component.abort()
      await pending

      assert.deepEqual(calls(state, 'renderQuestionCard'), [], 'no question gate after abort')
      assert.deepEqual(calls(state, 'renderApprovalCard'), [], 'no approval gate after abort')
      assert.deepEqual(
        calls(state, 'setFormEnabled'),
        [],
        'the composer is left untouched after an aborted probe',
      )
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

describe('deferPanelFormToRuntime', () => {
  let PANEL = frames.supportAgentPanel

  it('defers when the form targets the support panel and is not agent-aware', () => {
    assert.equal(deferPanelFormToRuntime(PANEL, false, PANEL), true)
  })

  it('replays when the emitted target is not the support panel', () => {
    // admin-content etc. would frame-swap the OUTER admin content frame and
    // tear down the host page — the pre-fix grid-page attribute.
    assert.equal(deferPanelFormToRuntime(frames.adminContent, false, PANEL), false)
  })

  it('replays when the form carries no data-rmx-target', () => {
    assert.equal(deferPanelFormToRuntime(null, false, PANEL), false)
  })

  it('replays an agent-aware create form even when it targets the panel', () => {
    // A runtime frame fetch carries no X-Agent-Thread, so the controller's
    // JSON branch could never answer a pending ask_user gate.
    assert.equal(deferPanelFormToRuntime(PANEL, true, PANEL), false)
  })
})
