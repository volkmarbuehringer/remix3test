import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import {
  createAgentEventsStreamController,
  type AgentEventsUiDelegate,
  type AgentEventsFrame,
} from './agent-events-controller.ts'

/** Pure state-machine tests, no DOM: the delegate records every call. */
describe('AgentEventsStreamController', () => {
  function make({ pipelineFrame = false }: { pipelineFrame?: boolean } = {}) {
    let recorded: Array<Record<string, unknown>> = []
    let replaced: string[] = []
    let delegate: AgentEventsUiDelegate = {
      showInfo: (text, opts) => recorded.push({ op: 'showInfo', text, kind: opts?.kind }),
      hideConfirmGate: () => recorded.push({ op: 'hideConfirmGate' }),
      renderConfirmGate: (payload, onConfirm, onCancel) =>
        recorded.push({ op: 'renderConfirmGate', payload, onConfirm, onCancel }),
      setFormEnabled: (enabled) => recorded.push({ op: 'setFormEnabled', enabled }),
      clearStatusBar: () => recorded.push({ op: 'clearStatusBar' }),
    }
    let dummyFrame: AgentEventsFrame = {
      replace: async (html) => {
        replaced.push(String(html))
      },
      reload: async () => {},
    }
    let lifecycle = new AbortController()
    let controller = createAgentEventsStreamController(delegate, {
      signal: lifecycle.signal,
      getPipelineFrame: (): AgentEventsFrame | null => (pipelineFrame ? dummyFrame : null),
      getFrame: (): AgentEventsFrame | null => null,
      resumeHref: '/admin/agent-events/resume',
      reconnectHref: '/admin/agent-events/reconnect',
    })
    return { recorded, controller, replaced, lifecycle }
  }

  function calls(state: { recorded: Array<Record<string, unknown>> }, op: string) {
    return state.recorded.filter((c) => c.op === op)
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

  it('beginCommand resets run state and announces the run', async () => {
    let state = make()
    let formData = new FormData()
    let requests: Array<{ url: string; body: FormData | null }> = []
    let originalFetch = globalThis.fetch
    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(url), body: (init?.body as FormData) ?? null })
      return sseResponse([{ type: 'complete', data: JSON.stringify({}) }])
    }) as typeof fetch
    try {
      state.controller.beginCommand('/admin/agent-events/command', formData)
      await new Promise((r) => setTimeout(r, 20))
      assert.equal(requests[0]!.url, '/admin/agent-events/command')
      assert.equal(requests[0]!.body, formData, 'the submitted FormData is the request body')
    } finally {
      globalThis.fetch = originalFetch
    }

    assert.deepEqual(
      state.recorded.slice(0, 4).map((c) => c.op),
      ['setFormEnabled', 'hideConfirmGate', 'clearStatusBar', 'showInfo'],
    )
    assert.deepEqual(state.recorded[0], { op: 'setFormEnabled', enabled: false })
    assert.deepEqual(state.recorded[3], {
      op: 'showInfo',
      text: 'Verarbeitung…',
      kind: 'active',
    })
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(state.controller.hasRunPending(), false, 'complete clears the run')
  })

  it('beginCommand starts the stream; workflow-finish reports completion', async () => {
    let state = make({ pipelineFrame: true })
    let originalFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      sseResponse([
        { type: 'start', data: JSON.stringify({ runId: 'r-1', workflowId: 'w-1' }) },
        { type: 'status', data: JSON.stringify({ text: 'validating', kind: 'info' }) },
        { type: 'workflow-finish', data: JSON.stringify({ success: true }) },
      ])) as typeof fetch
    try {
      state.controller.beginCommand('/admin/agent-events', new FormData())
      await new Promise((r) => setTimeout(r, 20))
    } finally {
      globalThis.fetch = originalFetch
    }
    assert.ok(
      state.replaced[0]!.includes('Verarbeitung…'),
      'the Verarbeitung row is buffered into the pipeline frame',
    )
    assert.ok(state.replaced[1]!.includes('validating'), 'status rows buffer into the frame')
    let finished = calls(state, 'showInfo')[0] as Record<string, unknown>
    assert.deepEqual(finished, { op: 'showInfo', text: 'Aktion abgeschlossen', kind: 'success' })
    assert.ok(calls(state, 'hideConfirmGate').length >= 1)
  })

  it('resume posts the adopted run/workflow ids and the decision', async () => {
    let state = make({ pipelineFrame: true })
    let requests: Array<{ url: string; body: FormData | null }> = []
    let originalFetch = globalThis.fetch
    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(url), body: (init?.body as FormData) ?? null })
      return sseResponse([{ type: 'complete', data: JSON.stringify({}) }])
    }) as typeof fetch
    try {
      state.controller.beginCommand('/admin/agent-events', new FormData())
      await new Promise((r) => setTimeout(r, 20))

      // Adopt a suspended run via reconnect (idle now, so the gate renders).
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            status: 'suspended',
            runId: 'run-q',
            workflowId: 'wf-q',
            suspendPayload: { question: 'Confirm?' },
          }),
          { status: 200 },
        )) as typeof fetch
      await state.controller.reconnect(new AbortController().signal)
      let gate = calls(state, 'renderConfirmGate')[0] as {
        payload: Record<string, unknown>
      }
      assert.deepEqual(gate.payload, { question: 'Confirm?' })

      globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
        requests.push({ url: String(url), body: (init?.body as FormData) ?? null })
        return sseResponse([{ type: 'complete', data: JSON.stringify({}) }])
      }) as typeof fetch
      state.controller.resume(true)
      await new Promise((r) => setTimeout(r, 20))
    } finally {
      globalThis.fetch = originalFetch
    }

    let resume = requests[1]!
    assert.equal(resume.url, '/admin/agent-events/resume')
    assert.equal(resume.body!.get('runId'), 'run-q')
    assert.equal(resume.body!.get('workflowId'), 'wf-q')
    assert.equal(resume.body!.get('confirmed'), 'true')
    // The resume call re-disables the composer while the resumed turn streams.
    let gateIndex = state.recorded.findIndex((c) => c.op === 'renderConfirmGate')
    let nextEnabled = state.recorded.slice(gateIndex + 1).find((c) => c.op === 'setFormEnabled')
    assert.deepEqual(nextEnabled, { op: 'setFormEnabled', enabled: false })
  })

  it('reconnect is skipped while a stream is still in flight', async () => {
    let state = make()
    let streamController: ReadableStreamDefaultController | undefined
    let originalFetch = globalThis.fetch
    globalThis.fetch = (async (url: RequestInfo | URL) => {
      if (String(url).includes('/reconnect')) {
        return new Response(
          JSON.stringify({
            status: 'suspended',
            runId: 'run-stale',
            suspendPayload: { question: 'Stale gate' },
          }),
          { status: 200 },
        )
      }
      let body = new ReadableStream({
        start(c) {
          streamController = c as ReadableStreamDefaultController
        },
      })
      return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
    }) as typeof fetch
    try {
      state.controller.beginCommand('/admin/agent-events', new FormData())
      await new Promise((r) => setTimeout(r, 20))
      assert.ok(streamController, 'the hanging stream is open')

      await state.controller.reconnect(new AbortController().signal)
      assert.equal(calls(state, 'renderConfirmGate').length, 0, 'stale gate is dropped')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('reconnect swallows an abort of the given signal', async () => {
    let state = make()
    let requests: string[] = []
    let originalFetch = globalThis.fetch
    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      requests.push(String(url))
      return new Promise<Response>((_, reject) => {
        if (init?.signal?.aborted) {
          reject(new DOMException('The operation was aborted', 'AbortError'))
          return
        }
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('The operation was aborted', 'AbortError')),
        )
      })
    }) as typeof fetch
    try {
      let probe = new AbortController()
      let pending = state.controller.reconnect(probe.signal)
      await new Promise((r) => setTimeout(r, 5))
      assert.deepEqual(requests, ['/admin/agent-events/reconnect'])

      probe.abort()
      await pending

      assert.equal(calls(state, 'renderConfirmGate').length, 0, 'an aborted probe renders no gate')
    } finally {
      globalThis.fetch = originalFetch
    }
  })
  it('cancels an in-flight stream when the entry lifetime signal aborts', async () => {
    let state = make()
    let signals: AbortSignal[] = []
    let originalFetch = globalThis.fetch
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      let requestSignal = init?.signal
      assert.ok(requestSignal, 'the stream request must carry the controller signal')
      signals.push(requestSignal)
      return new Promise<Response>((_, reject) => {
        requestSignal.addEventListener('abort', () =>
          reject(new DOMException('The operation was aborted', 'AbortError')),
        )
      })
    }) as typeof fetch
    try {
      state.controller.beginCommand('/admin/agent-events/command', new FormData())
      await new Promise((r) => setTimeout(r, 5))
      assert.equal(signals.length, 1)
      assert.equal(signals[0]!.aborted, false)

      // A frame reload / navigation disposes the client entry. Its stream must
      // stop with it instead of writing into detached DOM (guide 05 §"Async work
      // and cancellation").
      state.lifecycle.abort()
      await new Promise((r) => setTimeout(r, 5))

      assert.equal(signals[0]!.aborted, true, 'disposing the entry aborts the stream')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('does not re-enable the composer when a silent stream stops on disposal', async () => {
    let state = make()
    let originalFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      new Response(new ReadableStream(), {
        headers: { 'Content-Type': 'text/event-stream' },
      })) as typeof fetch
    try {
      state.controller.beginCommand('/admin/agent-events', new FormData())
      await new Promise((r) => setTimeout(r, 10))
      let beforeAbort = calls(state, 'setFormEnabled').length

      state.lifecycle.abort()
      await new Promise((r) => setTimeout(r, 10))

      assert.deepEqual(
        calls(state, 'setFormEnabled').slice(beforeAbort),
        [],
        'an aborted stream must not mutate the composer after disposal',
      )
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('keeps the newer stream live when a superseded stream unwinds', async () => {
    let state = make()
    let signals: AbortSignal[] = []
    let originalFetch = globalThis.fetch
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      let signal = init?.signal
      assert.ok(signal)
      signals.push(signal)
      return new Response(new ReadableStream(), {
        headers: { 'Content-Type': 'text/event-stream' },
      })
    }) as typeof fetch
    try {
      state.controller.beginCommand('/admin/agent-events', new FormData())
      await new Promise((r) => setTimeout(r, 10))
      state.controller.beginCommand('/admin/agent-events', new FormData())
      await new Promise((r) => setTimeout(r, 10))

      assert.equal(signals.length, 2)
      assert.equal(signals[0]!.aborted, true, 'a newer command aborts the previous stream')
      assert.equal(signals[1]!.aborted, false, 'the newer stream stays live')
      assert.deepEqual(calls(state, 'setFormEnabled').at(-1), {
        op: 'setFormEnabled',
        enabled: false,
      })

      state.lifecycle.abort()
      await new Promise((r) => setTimeout(r, 10))
      assert.equal(
        signals[1]!.aborted,
        true,
        'the superseded stream must not clear the newer stream controller',
      )
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('reconnect ignores a response that settles after the entry aborts', async () => {
    let state = make({ pipelineFrame: true })
    let originalFetch = globalThis.fetch
    let response = Promise.withResolvers<Response>()
    globalThis.fetch = (() => response.promise) as typeof fetch
    try {
      let pending = state.controller.reconnect(state.lifecycle.signal)
      state.lifecycle.abort()
      response.resolve(
        new Response(
          JSON.stringify({
            status: 'suspended',
            runId: 'run-late',
            suspendPayload: { question: 'Zu spät?' },
          }),
          { status: 200 },
        ),
      )
      await pending

      assert.equal(
        calls(state, 'renderConfirmGate').length,
        0,
        'a late reconnect response must not render a gate',
      )
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
