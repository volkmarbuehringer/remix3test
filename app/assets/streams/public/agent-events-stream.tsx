import {
  clientEntry,
  css,
  ref,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
} from 'remix/component'
import { frames, routes } from '../../../routes.ts'
import { activeFrameName } from '../../../utils/frame-utils.ts'
import { theme } from '../../../ui/theme/theme.ts'
import { MAX_MESSAGE_LENGTH } from '../../../utils/message-limits.ts'
import { setupAutoGrowTextarea } from '../../../ui/auto-grow-textarea.ts'
import {
  formatTime,
  inferKind,
  kindGlyph,
  kindColor,
  type RowKind,
} from '../../../ui/agent-events-log.ts'
import { renderAgentApprovalCard } from '../../../ui/agent-chat/cards.ts'
import {
  type AgentEventsUiDelegate,
  type AgentEventsFrame,
  createAgentEventsStreamController,
} from './agent-events-controller.ts'

const hiddenHostStyle = css({ display: 'none' })

/**
 * Stateful controller for the agent-events stream UI delegate.
 *
 * Constructed once in `AgentEventsStream` setup and mounted on the hidden
 * host. The controller owns the composer/status DOM wiring, auto-grow cleanup,
 * and lifecycle-bound event listeners; the stream state machine lives in
 * `agent-events-controller.ts`.
 */
class AgentEventsStreamController implements Mixable<HTMLElement> {
  readonly #handle: Handle
  readonly #delegate: AgentEventsUiDelegate
  readonly #controller: ReturnType<typeof createAgentEventsStreamController>
  #autoGrowReset: (() => void) | null = null

  constructor(handle: Handle) {
    this.#handle = handle
    this.#delegate = {
      showInfo: (text, opts) => this.#showInfo(text, opts),
      hideConfirmGate: () => this.#hideConfirmGate(),
      renderConfirmGate: (payload, onConfirm, onCancel) =>
        this.#showConfirmGate(payload, onConfirm, onCancel),
      setFormEnabled: (enabled) => this.#setFormEnabled(enabled),
      clearStatusBar: () => this.#clearStatusBar(),
    }
    this.#controller = createAgentEventsStreamController(this.#delegate, {
      signal: handle.signal,
      getPipelineFrame: () => this.#getPipelineFrame(),
      getFrame: (target) => (target ? (handle.frames.get(target) ?? null) : (handle.frame ?? null)),
      resumeHref: routes.admin.agentEvents.resume.href(),
      reconnectHref: routes.admin.agentEvents.reconnect.href(),
    })
  }

  [toMixin](): MixInput<HTMLElement> {
    return [hiddenHostStyle, ref<HTMLElement>(this.#bindHost)]
  }

  #getStatusBar(): HTMLElement | null {
    return document.getElementById('ae-status-bar')
  }

  #getStatusBody(): HTMLElement | null {
    return (
      document.getElementById('ae-status-body') ??
      (document.getElementById('ae-status-bar') as HTMLElement | null)
    )
  }

  #setFormEnabled(enabled: boolean): void {
    let input = document.getElementById('agent-events-input') as HTMLTextAreaElement | null
    let submit = document.getElementById('agent-events-submit') as HTMLButtonElement | null
    if (input) input.disabled = !enabled
    if (submit) {
      submit.disabled = !enabled
      submit.textContent = enabled ? 'Senden' : 'Senden …'
    }
  }

  #clearStatusBar(): void {
    let body = this.#getStatusBody()
    if (body) body.replaceChildren()
  }

  readonly #updateCharCount = (): void => {
    let input = document.getElementById('agent-events-input') as HTMLTextAreaElement | null
    let counter = document.getElementById('ae-char-count')
    if (!input || !counter) return
    let len = input.value.length
    counter.textContent = `${len} / ${MAX_MESSAGE_LENGTH}`
    counter.style.color = len >= MAX_MESSAGE_LENGTH ? theme.surface.dangerText : ''
  }

  #hideConfirmGate(): void {
    let gate = document.getElementById('ae-confirm-gate') as HTMLElement | null
    if (gate) gate.style.display = 'none'
  }

  #getPipelineFrame(): AgentEventsFrame | null {
    return (
      this.#handle.frames.get(
        activeFrameName('agent-events-frame-container', frames.agentEventsPanel),
      ) ?? null
    )
  }

  #showInfo(text: string, opts?: { kind?: RowKind }): void {
    let bar = this.#getStatusBody()
    if (!bar) return
    let kind = opts?.kind ?? inferKind(text)

    let row = document.createElement('div')
    row.style.display = 'flex'
    row.style.alignItems = 'baseline'
    row.style.gap = theme.space.sm
    row.style.padding = `${theme.space.xs} 0`
    row.style.fontSize = theme.fontSize.sm
    row.style.lineHeight = theme.lineHeight.normal

    let glyph = document.createElement('span')
    glyph.textContent = kindGlyph(kind)
    glyph.style.flexShrink = '0'
    glyph.style.width = theme.space.lg
    glyph.style.textAlign = 'center'
    glyph.style.fontWeight = theme.fontWeight.semibold
    glyph.style.color = kindColor(kind)

    let time = document.createElement('span')
    time.textContent = formatTime(Date.now())
    time.style.flexShrink = '0'
    time.style.minWidth = '4.5rem'
    time.style.fontFamily = theme.fontFamily.mono
    time.style.fontSize = theme.fontSize.xs
    time.style.color = theme.colors.text.muted

    let message = document.createElement('span')
    message.textContent = text
    message.style.color = kind === 'error' ? theme.surface.dangerText : theme.colors.text.primary
    message.style.wordBreak = 'break-word'

    row.appendChild(glyph)
    row.appendChild(time)
    row.appendChild(message)
    bar.appendChild(row)
    bar.scrollTop = bar.scrollHeight
  }

  #showConfirmGate(
    suspendPayload: Record<string, unknown>,
    onConfirm: () => void,
    onCancel: () => void,
  ): void {
    let container = document.getElementById('ae-confirm-gate') as HTMLElement | null
    if (!container) {
      // Fallback for hosts without the dedicated container (tests): render
      // the gate at the top of the status bar so it stays discoverable.
      container = document.createElement('div')
      container.id = 'ae-confirm-gate'
      let bar = this.#getStatusBar()
      if (!bar) return
      bar.prepend(container)
    }

    renderAgentApprovalCard({
      variant: 'workflow',
      container,
      question: String(suspendPayload.question || 'Bestätigen?'),
      actionType: String(suspendPayload.actionType || ''),
      targetUserName: String(suspendPayload.targetUserName || ''),
      pendingCount: Number(suspendPayload.pendingCount || 0),
      onConfirm,
      onCancel,
    })
  }

  readonly #handleFormSubmit = async (event: Event): Promise<void> => {
    event.preventDefault()
    let form = event.target as HTMLFormElement
    let formData = new FormData(form)
    let message = formData.get('message')?.toString().trim()
    if (!message) return

    let textarea = document.getElementById('agent-events-input') as HTMLTextAreaElement | null
    if (textarea) {
      textarea.value = ''
      this.#autoGrowReset?.()
    }
    this.#updateCharCount()

    // beginCommand owns the gate/status/pipeline reset (hideConfirmGate,
    // clearStatusBar, resetPipeline, 'Verarbeitung…' row) and the run state.
    this.#controller.beginCommand(routes.admin.agentEvents.index.href(), formData)
  }

  #prefillFromChip(command: string): void {
    let textarea = document.getElementById('agent-events-input') as HTMLTextAreaElement | null
    if (!textarea) return
    // Programmatic value assignment bypasses the maxLength attribute; clamp so
    // a chip can never produce a value the server would reject.
    textarea.value = command.slice(0, MAX_MESSAGE_LENGTH)
    this.#autoGrowReset?.()
    this.#updateCharCount()
    textarea.focus()
    textarea.setSelectionRange(textarea.value.length, textarea.value.length)
  }

  readonly #clearLog = (): void => {
    // A run may still be suspended server-side awaiting confirmation; hiding
    // the gate would make a pending destructive action invisible. Keep the
    // log/gate intact until the run reaches a terminal state.
    if (this.#controller.hasRunPending()) return
    this.#hideConfirmGate()
    this.#clearStatusBar()
    this.#controller.resetPipelineRows()
    let frame = this.#getPipelineFrame()
    if (frame) {
      frame.reload().catch((err) => {
        this.#showInfo('Protokoll konnte nicht zurückgesetzt werden: ' + String(err), {
          kind: 'error',
        })
      })
    }
  }

  readonly #handleTextareaKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      let form = document.getElementById('agent-events-form') as HTMLFormElement | null
      if (form) form.requestSubmit()
    }
  }

  async #checkReconnect(): Promise<void> {
    await this.#controller.reconnect(this.#handle.signal)
  }

  readonly #bindHost = (_element: HTMLElement, signal: AbortSignal): void => {
    let form = document.getElementById('agent-events-form') as HTMLFormElement | null
    if (form) {
      form.addEventListener('submit', this.#handleFormSubmit, { signal })
    }

    let textarea = document.getElementById('agent-events-input') as HTMLTextAreaElement | null
    if (textarea) {
      textarea.addEventListener('keydown', this.#handleTextareaKeydown, { signal })
      textarea.addEventListener('input', this.#updateCharCount, { signal })
      this.#autoGrowReset = setupAutoGrowTextarea(textarea, { signal }).reset
    }

    let clearBtn = document.getElementById('ae-clear-log') as HTMLButtonElement | null
    if (clearBtn) {
      clearBtn.addEventListener('click', this.#clearLog, { signal })
    }

    // Example-command chips live inside the panel frame (same document);
    // delegate clicks so they prefill the composer even when the frame
    // re-resolves its content.
    document.addEventListener(
      'click',
      (event) => {
        let target = (event.target as HTMLElement | null)?.closest?.(
          '[data-agent-command]',
        ) as HTMLElement | null
        if (!target) return
        let command = target.getAttribute('data-agent-command')
        if (command) this.#prefillFromChip(command)
      },
      { signal },
    )

    // Reconnect after a reload / browser change / server restart: if a
    // workflow run is still suspended at the confirm gate, re-render it so the
    // admin can confirm or cancel the pending action.
    void this.#checkReconnect()
  }
}

export const AgentEventsStream = clientEntry(
  import.meta.url + '#AgentEventsStream',
  function AgentEventsStream(handle: Handle) {
    let controller = new AgentEventsStreamController(handle)

    return () => <div mix={controller} />
  },
)
