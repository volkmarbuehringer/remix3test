/**
 * Minimal browser-side SSE frame parser for `fetch` streaming responses. The
 * request/response body is a `text/event-stream` (see app/utils/agent-sse.ts):
 * frames are `event: <type>\ndata: <json>\n\n`. This reads the stream and calls
 * `onEvent(type, data)` for each dispatched frame, closing when the body ends.
 */

type SseEventHandler = (type: string, data: unknown) => void | boolean

type ReadEventStreamOptions = {
  /**
   * Stop reading when this signal aborts. The response body is cancelled so the
   * server sees the disconnect, and the call resolves with `true`.
   */
  signal?: AbortSignal | undefined
}

function parseSseFrame(frame: string): { event: string; data: unknown } | null {
  let event = 'message'
  let dataLines: string[] = []

  for (let line of frame.split('\n')) {
    if (line.startsWith('event:')) {
      event = line.slice(6).trim()
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trim())
    }
  }

  if (dataLines.length === 0) return null
  let raw = dataLines.join('\n')
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    data = raw
  }
  return { event, data }
}

/**
 * Reads an SSE response until the body ends, the signal aborts, or a handler
 * returns `false`.
 *
 * Returns `true` when reading stopped early (abort or handler request) and
 * `false` when the stream was exhausted. Callers that keep stream-level state
 * (for example a suspended-run gate) use this to skip their "settled" cleanup.
 *
 * The abort listener cancels the reader rather than waiting for the next chunk:
 * a component can be disposed while the server is silent between events, and
 * the pending `reader.read()` must settle and release the body immediately.
 */
export async function readEventStream(
  res: Response,
  onEvent: SseEventHandler,
  options?: ReadEventStreamOptions,
): Promise<boolean> {
  if (!res.body) throw new Error('No response body')
  let signal = options?.signal
  let reader = res.body.getReader()
  let decoder = new TextDecoder()
  let buffer = ''
  let stopped = false
  let cancelPromise: Promise<void> | undefined

  function cancelReading(): Promise<void> {
    cancelPromise ??= reader.cancel(signal?.reason).catch(() => {})
    return cancelPromise
  }

  function onAbort(): void {
    stopped = true
    void cancelReading()
  }

  if (signal) {
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }

  try {
    if (!stopped) {
      let done = false
      while (!done && !stopped) {
        if (signal?.aborted) {
          onAbort()
          break
        }

        let read: { done: boolean; value?: Uint8Array | undefined }
        try {
          read = await reader.read()
        } catch (error) {
          if (stopped || signal?.aborted) {
            stopped = true
            break
          }
          throw error
        }
        if (stopped || signal?.aborted) {
          stopped = true
          break
        }

        done = read.done
        buffer += decoder.decode(read.value ?? new Uint8Array(), { stream: !done })

        let idx: number
        while ((idx = buffer.indexOf('\n\n')) !== -1) {
          let frame = buffer.slice(0, idx)
          buffer = buffer.slice(idx + 2)
          if (!frame.trim()) continue
          let parsed = parseSseFrame(frame)
          if (parsed && onEvent(parsed.event, parsed.data) === false) {
            stopped = true
            void cancelReading()
            break
          }
        }
      }
    }
    if (stopped) await cancelReading()
  } finally {
    signal?.removeEventListener('abort', onAbort)
    reader.releaseLock()
  }

  return stopped
}
