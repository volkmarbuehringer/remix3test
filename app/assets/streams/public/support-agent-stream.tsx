import {
  clientEntry,
  css,
  ref,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
} from 'remix/component'
import { theme } from '../../../ui/theme/theme.ts'
import { setupAutoGrowTextarea } from '../../../ui/auto-grow-textarea.ts'
import { frames, routes } from '../../../routes.ts'
import { activeFrameName } from '../../../utils/frame-utils.ts'
import { renderMarkdownToDom } from './markdown-dom.ts'
import { describeSupportToolResult } from './support-tool-result-view.ts'
import { renderAgentApprovalCard, renderAgentQuestionCard } from '../../../ui/agent-chat/cards.ts'
import {
  AGENT_FORM_ATTRIBUTE,
  PANEL_CONTAINER_ID,
  deferPanelFormToRuntime,
  type SupportAgentUiDelegate,
  type SupportAgentFrame,
  createSupportAgentStreamController,
} from './support-agent-controller.ts'

const hiddenHostStyle = css({ display: 'none' })
const THINKING_ID = 'support-agent-thinking'

/**
 * Stateful controller for the support-agent stream UI delegate.
 *
 * Constructed once in `SupportAgentStream` setup and mounted on the hidden
 * host. Owns the rendered chat bubbles, thinking indicator, preview pane,
 * autosize cleanup, and browser listener lifetime; the turn/thread state
 * machine lives in `support-agent-controller.ts`.
 */
class SupportAgentStreamController implements Mixable<HTMLElement> {
  readonly #handle: Handle
  readonly #delegate: SupportAgentUiDelegate
  readonly #controller: ReturnType<typeof createSupportAgentStreamController>
  #autoGrowReset: (() => void) | null = null
  #currentAgentMessageEl: HTMLElement | null = null
  #thinkingEl: HTMLElement | null = null
  /**
   * Last rendered "no results" card. Consecutive empty results (the agent
   * probing several dates/resources) collapse into one card instead of a
   * wall of identical messages. Reset as soon as text or another result kind
   * lands, and by connection when the panel reloads.
   */
  #lastEmptyResultCard: HTMLElement | null = null

  constructor(handle: Handle) {
    this.#handle = handle
    this.#delegate = {
      showThinking: () => this.#showThinking(),
      hideThinking: () => this.#hideThinking(),
      appendAgentMessage: () => this.#appendAgentMessage(),
      updateLastAgentMessage: (text) => this.#updateLastAgentMessage(text),
      finalizeAgentMessage: (fallbackText) => this.#finalizeAgentMessage(fallbackText),
      clearAgentMessageEl: () => {
        this.#currentAgentMessageEl = null
      },
      appendStatusMessage: (text, isError) => this.#appendStatusMessage(text, isError),
      appendUserMessage: (text) => this.#appendUserMessage(text),
      setFormEnabled: (enabled) => this.#setFormEnabled(enabled),
      showErrorWithRetry: (message, retry) => this.#showErrorWithRetry(message, retry),
      setPreviewVisible: (visible, path) => this.#setPreviewVisible(visible, path),
      renderQuestionCard: (mount, data) => {
        renderAgentQuestionCard({
          variant: 'support',
          mount,
          runId: data.runId ?? '',
          toolCallId: data.toolCallId,
          threadId: data.threadId,
          question: data.question,
          options: data.options,
          selectionMode: data.selectionMode,
        })
      },
      renderApprovalCard: (mount, data) => {
        renderAgentApprovalCard({
          variant: 'support',
          mount,
          runId: data.runId ?? '',
          toolCallId: data.toolCallId,
          threadId: data.threadId,
          toolName: data.toolName,
        })
      },
      renderToolResult: (result, toolName) => this.#renderToolResult(result, toolName),
      hasQuestionGate: () => document.getElementById('support-agent-question') !== null,
      hasApprovalGate: () => document.getElementById('support-agent-approval') !== null,
      removeQuestionGate: () => {
        let card = document.getElementById('support-agent-question')
        if (card) card.remove()
      },
      removeApprovalGate: () => {
        let card = document.getElementById('support-agent-approval')
        if (card) card.remove()
      },
    }
    this.#controller = createSupportAgentStreamController(this.#delegate, {
      signal: handle.signal,
      getActivePanelFrame: () => this.#getActivePanelFrame(),
      getFrame: (target) => (target ? (handle.frames.get(target) ?? null) : (handle.frame ?? null)),
      reconnectHref: routes.admin.supportAgent.reconnect.href(),
    })
  }

  [toMixin](): MixInput<HTMLElement> {
    return [hiddenHostStyle, ref<HTMLElement>(this.#bindHost)]
  }

  // ── Helpers ──────────────────────────────────────────────────

  #getChat(): HTMLElement | null {
    return document.getElementById('chat-messages')
  }

  #scrollToBottom(force?: boolean): void {
    let chat = this.#getChat()
    if (!chat) return
    if (!force) {
      let threshold = 50
      let atBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < threshold
      if (!atBottom) return
    }
    chat.scrollTop = chat.scrollHeight
  }

  #setFormEnabled(enabled: boolean): void {
    let input = document.getElementById('support-agent-input') as HTMLTextAreaElement | null
    let submit = document.getElementById('support-agent-submit') as HTMLButtonElement | null
    if (input) input.disabled = !enabled
    if (submit) {
      submit.disabled = !enabled
      submit.textContent = enabled ? 'Senden' : 'Senden …'
    }
    let chat = this.#getChat()
    if (chat) {
      if (enabled) chat.removeAttribute('aria-busy')
      else chat.setAttribute('aria-busy', 'true')
    }
  }

  // ── Thinking indicator ────────────────────────────────────────

  #showThinking(): void {
    let chat = this.#getChat()
    if (!chat || this.#thinkingEl) return
    let el = document.createElement('div')
    el.id = THINKING_ID
    el.style.cssText =
      `max-width:75%;align-self:flex-start;padding:${theme.space.sm} ${theme.space.md};` +
      `border-radius:${theme.radius.md} ${theme.radius.md} ${theme.radius.md} ${theme.radius.sm};` +
      `background:${theme.surface.lvl1};` +
      `border:1px solid ${theme.colors.border.subtle};font-size:${theme.fontSize.sm};` +
      `color:${theme.colors.text.secondary};`
    let label = document.createElement('span')
    label.setAttribute('aria-live', 'polite')
    label.textContent = 'Assistent denkt nach'
    let dots = document.createElement('span')
    dots.className = 'support-agent-dots'
    label.appendChild(dots)
    el.appendChild(label)
    chat.appendChild(el)
    this.#thinkingEl = el
    this.#scrollToBottom(true)
  }

  #hideThinking(): void {
    if (this.#thinkingEl) {
      this.#thinkingEl.remove()
      this.#thinkingEl = null
    }
  }

  // ── Preview pane ─────────────────────────────────────────────

  #setPreviewVisible(visible: boolean, path?: string): void {
    let pane = document.getElementById('support-agent-preview')
    if (!pane) return
    if (visible) {
      pane.hidden = false
      pane.setAttribute('aria-hidden', 'false')
      let pathEl = document.getElementById('support-agent-preview-path')
      if (pathEl && path) pathEl.textContent = path
    } else {
      pane.hidden = true
      pane.setAttribute('aria-hidden', 'true')
    }
  }

  readonly #handlePreviewClose = (): void => {
    this.#setPreviewVisible(false)
    let frame = this.#handle.frames.get(frames.supportAgentPanel)
    if (frame) {
      frame.reload({ src: routes.admin.supportAgent.panel.href() }).catch((err) => {
        this.#delegate.appendStatusMessage('Panel-Reload fehlgeschlagen: ' + String(err), true)
      })
    }
  }

  // ── Active panel frame ───────────────────────────────────────

  /**
   * The frame the panel content currently lives in: resolved through the
   * container's `data-active-frame`, exactly like agent-events-stream's
   * `getPipelineFrame()`, so the container-id/fallback pair cannot drift.
   */
  #getActivePanelFrame(): SupportAgentFrame | null {
    return (
      this.#handle.frames.get(activeFrameName(PANEL_CONTAINER_ID, frames.supportAgentPanel)) ?? null
    )
  }

  // ── Error + retry ────────────────────────────────────────────

  #showErrorWithRetry(message: string, retry: () => void, retryDelayMs = 2000): void {
    let chat = this.#getChat()
    if (!chat) return

    let row = document.createElement('div')
    row.style.cssText = `display:flex;align-items:center;gap:${theme.space.sm};flex-wrap:wrap;`
    let msgEl = document.createElement('span')
    msgEl.textContent = message
    msgEl.style.cssText = `font-size:${theme.fontSize.sm};color:${theme.surface.dangerText};font-style:italic;`
    row.appendChild(msgEl)

    let retryBtn = document.createElement('button')
    retryBtn.type = 'button'
    retryBtn.textContent = 'Erneut versuchen'
    retryBtn.style.cssText =
      `padding:${theme.space.xs} ${theme.space.md};background:${theme.surface.lvl1};` +
      `color:${theme.colors.text.primary};border:1px solid ${theme.colors.border.default};` +
      `border-radius:${theme.radius.md};font-size:${theme.fontSize.sm};cursor:pointer;`
    retryBtn.disabled = true
    row.appendChild(retryBtn)
    chat.appendChild(row)
    this.#scrollToBottom(true)

    let remaining = Math.ceil(retryDelayMs / 1000)
    let timer: number | null = null
    let tick = () => {
      remaining--
      if (remaining <= 0) {
        retryBtn.disabled = false
        retryBtn.textContent = 'Erneut versuchen'
        return
      }
      retryBtn.textContent = `Erneut versuchen (${remaining}s)`
      timer = window.setTimeout(tick, 1000)
    }
    timer = window.setTimeout(tick, 1000)
    let clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
    }
    this.#handle.signal.addEventListener(
      'abort',
      () => {
        clearTimer()
        row.remove()
      },
      { once: true },
    )
    retryBtn.onclick = () => {
      clearTimer()
      row.remove()
      retry()
    }
  }

  // ── Message rendering ────────────────────────────────────────

  #appendUserMessage(text: string): void {
    this.#lastEmptyResultCard = null
    let chat = this.#getChat()
    if (!chat) return

    let bubble = document.createElement('div')
    bubble.textContent = text
    bubble.style.maxWidth = '75%'
    bubble.style.alignSelf = 'flex-end'
    bubble.style.padding = `${theme.space.sm} ${theme.space.md}`
    bubble.style.borderRadius = `${theme.radius.md} ${theme.radius.md} ${theme.radius.sm} ${theme.radius.md}`
    bubble.style.background = theme.colors.action.primary.background
    bubble.style.color = theme.colors.action.primary.foreground
    bubble.style.fontSize = theme.fontSize.md
    bubble.style.lineHeight = theme.lineHeight.normal
    bubble.style.whiteSpace = 'pre-wrap'
    bubble.style.wordBreak = 'break-word'

    chat.appendChild(bubble)
    this.#scrollToBottom(true)
  }

  #appendAgentMessage(): HTMLElement {
    // A new text/gate segment replaces a trailing empty placeholder instead
    // of leaving a blank bubble behind (e.g. after a tool card, or when a
    // gate is the turn's real output).
    this.#removeEmptyAgentBubble()
    let chat = this.#getChat()
    if (!chat) throw new Error('chat-messages container not found')

    let bubble = document.createElement('div')
    bubble.style.maxWidth = '75%'
    bubble.style.alignSelf = 'flex-start'
    bubble.style.padding = `${theme.space.sm} ${theme.space.md}`
    bubble.style.borderRadius = `${theme.radius.md} ${theme.radius.md} ${theme.radius.md} ${theme.radius.sm}`
    bubble.style.background = theme.surface.lvl1
    bubble.style.border = '1px solid ' + theme.colors.border.subtle
    bubble.style.fontSize = theme.fontSize.md
    bubble.style.lineHeight = theme.lineHeight.normal
    bubble.style.whiteSpace = 'pre-wrap'
    bubble.style.wordBreak = 'break-word'

    chat.appendChild(bubble)
    this.#currentAgentMessageEl = bubble
    this.#scrollToBottom(true)
    return bubble
  }

  #updateLastAgentMessage(text: string): void {
    this.#lastEmptyResultCard = null
    if (!this.#currentAgentMessageEl) this.#appendAgentMessage()
    if (this.#currentAgentMessageEl) {
      this.#currentAgentMessageEl.textContent = text
      if (!this.#currentAgentMessageEl.dataset.kind)
        this.#currentAgentMessageEl.dataset.kind = 'text'
      this.#scrollToBottom()
    }
  }

  /**
   * Renders markdown into the final text bubble once the stream settles.
   *
   * `fallbackText` covers a turn that streamed only tool results: the empty
   * placeholder becomes that message instead of vanishing. Without it an
   * empty placeholder (e.g. text that a card already replaced) is removed.
   */
  #finalizeAgentMessage(fallbackText?: string): void {
    let el = this.#currentAgentMessageEl
    if (!el) {
      if (!fallbackText) return
      el = this.#appendAgentMessage()
    }
    if (el.dataset.kind === 'markdown') return
    let existing = el.textContent || ''
    let text = existing.trim() ? existing : (fallbackText ?? '')
    if (!text.trim()) {
      el.remove()
      if (this.#currentAgentMessageEl === el) this.#currentAgentMessageEl = null
      return
    }
    el.textContent = ''
    el.dataset.kind = 'markdown'
    el.appendChild(renderMarkdownToDom(text))
    this.#scrollToBottom()
  }

  #appendStatusMessage(text: string, isError?: boolean): void {
    this.#removeEmptyAgentBubble()
    let chat = this.#getChat()
    if (!chat) return

    let el = document.createElement('div')
    el.textContent = text
    el.style.fontSize = theme.fontSize.sm
    el.style.color = isError ? theme.surface.dangerText : theme.colors.text.muted
    el.style.padding = `${theme.space.xs} 0`
    el.style.fontStyle = 'italic'

    chat.appendChild(el)
    this.#scrollToBottom(true)
  }

  // ── Structured tool-result rendering ─────────────────────────

  /**
   * Finalizes the text segment above the card and removes a trailing empty
   * placeholder, so a result never sits under a blank bubble.
   */
  #removeEmptyAgentBubble(): void {
    let el = this.#currentAgentMessageEl
    if (!el || el.dataset.kind === 'markdown') return
    if ((el.textContent ?? '').trim() !== '') return
    el.remove()
    if (this.#currentAgentMessageEl === el) this.#currentAgentMessageEl = null
  }

  #createToolCard(): HTMLElement {
    let card = document.createElement('div')
    card.style.maxWidth = '90%'
    card.style.alignSelf = 'flex-start'
    card.style.padding = `${theme.space.sm} ${theme.space.md}`
    card.style.borderRadius = `${theme.radius.md} ${theme.radius.md} ${theme.radius.md} ${theme.radius.sm}`
    card.style.background = theme.surface.lvl1
    card.style.border = '1px solid ' + theme.colors.border.subtle
    card.style.fontSize = theme.fontSize.sm
    card.style.lineHeight = theme.lineHeight.normal
    card.style.display = 'flex'
    card.style.flexDirection = 'column'
    card.style.gap = theme.space.xs
    return card
  }

  #renderToolResult(result: Record<string, unknown>, toolName?: string): void {
    let view = describeSupportToolResult(toolName, result)
    if (view.kind === 'skip') return
    // Repeated empty probes from one search should read as one statement.
    if (view.kind === 'empty' && this.#lastEmptyResultCard?.isConnected) return
    let chat = this.#getChat()
    if (!chat) return

    // Any streamed text belongs above the card; the turn continues in a fresh
    // bubble after it, so later text cannot overwrite the card.
    this.#finalizeAgentMessage()
    this.#removeEmptyAgentBubble()
    let card = this.#createToolCard()

    if (view.kind === 'pdf') {
      let link = document.createElement('a')
      link.href = 'data:application/pdf;base64,' + view.data
      link.download = view.filename
      link.textContent = '📄 ' + view.filename
      link.style.color = theme.colors.brand.accent
      link.style.fontWeight = theme.fontWeight.semibold
      link.style.textDecoration = 'none'
      card.appendChild(link)
    } else if (view.kind === 'table') {
      let table = document.createElement('table')
      table.style.borderCollapse = 'collapse'
      table.style.width = '100%'
      table.style.fontSize = theme.fontSize.xs
      let thead = document.createElement('thead')
      let headerRow = document.createElement('tr')
      for (let col of view.columns) {
        let th = document.createElement('th')
        th.textContent = col
        th.style.textAlign = 'left'
        th.style.padding = `${theme.space.xs} ${theme.space.sm}`
        th.style.borderBottom = '1px solid ' + theme.colors.border.default
        th.style.color = theme.colors.text.muted
        headerRow.appendChild(th)
      }
      thead.appendChild(headerRow)
      table.appendChild(thead)
      let tbody = document.createElement('tbody')
      for (let row of view.rows) {
        let tr = document.createElement('tr')
        for (let col of view.columns) {
          let td = document.createElement('td')
          let value = row[col]
          td.textContent =
            value === null || value === undefined
              ? ''
              : typeof value === 'object'
                ? JSON.stringify(value)
                : String(value)
          td.style.padding = '4px 8px'
          td.style.borderBottom = '1px solid ' + theme.colors.border.subtle
          tr.appendChild(td)
        }
        tbody.appendChild(tr)
      }
      table.appendChild(tbody)
      card.appendChild(table)
    } else if (view.kind === 'detail') {
      let dl = document.createElement('dl')
      dl.style.margin = '0'
      dl.style.display = 'grid'
      dl.style.gridTemplateColumns = 'auto 1fr'
      dl.style.gap = '4px 12px'
      for (let entry of view.entries) {
        let dt = document.createElement('dt')
        dt.textContent = entry.label
        dt.style.color = theme.colors.text.muted
        dt.style.fontWeight = '600'
        let dd = document.createElement('dd')
        dd.textContent = entry.value
        dd.style.margin = '0'
        dd.style.wordBreak = 'break-word'
        dl.appendChild(dt)
        dl.appendChild(dd)
      }
      card.appendChild(dl)
    } else {
      card.textContent = view.text
    }

    chat.appendChild(card)
    this.#lastEmptyResultCard = view.kind === 'empty' ? card : null
    this.#currentAgentMessageEl = this.#appendAgentMessage()
    this.#scrollToBottom(true)
  }

  // ── Event handlers ───────────────────────────────────────────

  readonly #handleFormSubmit = (event: Event): void => {
    event.preventDefault()
    let form = event.target as HTMLFormElement
    let formData = new FormData(form)
    let message = formData.get('message')?.toString().trim()
    if (!message) return

    let threadId = this.#controller.resolveThreadId()
    if (threadId) formData.set('threadId', threadId)

    this.#appendUserMessage(message)

    let textarea = document.getElementById('support-agent-input') as HTMLTextAreaElement | null
    if (textarea) {
      textarea.value = ''
      this.#autoGrowReset?.()
      textarea.focus()
    }
    this.#setFormEnabled(false)
    this.#currentAgentMessageEl = null

    void this.#controller.startStream(routes.admin.supportAgent.index.href(), {
      method: 'POST',
      body: formData,
    })
  }

  readonly #handleTextareaKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      let form = document.getElementById('support-agent-form') as HTMLFormElement | null
      if (form) form.requestSubmit()
    }
  }

  readonly #handleFrameFormSubmit = async (event: Event): Promise<void> => {
    let form = (event.target as HTMLElement).closest('form')
    if (!form || form.id === 'support-agent-form') return
    if ((form.method || 'GET').toUpperCase() === 'GET') return
    if (this.#controller.frameFormBusy()) return

    // Defer to the runtime's native frame interception only when the form
    // already targets the support panel itself and its controller takes no
    // part in agent flows: the submission then proceeds uncanceled and the
    // runtime frame-fetches the panel in place (with the real FormData and
    // CSRF token, but without X-Agent-Thread). Everything else is replayed —
    // a wrong/outside target would swap the outer admin-content frame and
    // tear down the host page, and an agent-aware create form deferred here
    // could never answer a pending ask_user gate.
    let agentAwareForm = form.hasAttribute(AGENT_FORM_ATTRIBUTE)
    if (
      deferPanelFormToRuntime(
        form.getAttribute('data-rmx-target'),
        agentAwareForm,
        frames.supportAgentPanel,
      )
    ) {
      return
    }

    event.preventDefault()
    await this.#controller.frameFormSubmit(form)
  }

  // ── Empty-state prompts / controls ──────────────────────────

  readonly #handleNewConversation = (): void => {
    window.location.assign(routes.admin.supportAgent.index.href())
  }

  /** Example chips in the panel empty state submit their prompt into the chat. */
  readonly #handlePanelClick = (event: MouseEvent): void => {
    let target = (event.target as HTMLElement).closest(
      '[data-support-prompt]',
    ) as HTMLElement | null
    if (!target) return
    let prompt = target.getAttribute('data-support-prompt')
    if (!prompt) return
    let textarea = document.getElementById('support-agent-input') as HTMLTextAreaElement | null
    if (textarea) {
      textarea.value = prompt
      this.#autoGrowReset?.()
    }
    let form = document.getElementById('support-agent-form') as HTMLFormElement | null
    form?.requestSubmit()
  }

  // ── Host binding ─────────────────────────────────────────────

  readonly #bindHost = (_element: HTMLElement, signal: AbortSignal): void => {
    let form = document.getElementById('support-agent-form') as HTMLFormElement | null
    if (form) {
      form.addEventListener('submit', this.#handleFormSubmit, { signal })
    }

    let textarea = document.getElementById('support-agent-input') as HTMLTextAreaElement | null
    if (textarea) {
      textarea.addEventListener('keydown', this.#handleTextareaKeydown, { signal })
      this.#autoGrowReset = setupAutoGrowTextarea(textarea, { signal }).reset
    }

    let container = document.getElementById(PANEL_CONTAINER_ID)
    if (container) {
      container.addEventListener('submit', this.#handleFrameFormSubmit, { signal })
      container.addEventListener('click', this.#handlePanelClick, { signal })
    }

    let chat = this.#getChat()
    if (chat) {
      // Upgrade the native gate forms to the SSE transport. The elements stay
      // real forms, so a no-JS submit still posts to
      // /admin/support-agent/tool-decision or /answer via the form action.
      chat.addEventListener(
        'submit',
        (event) => {
          let gateForm = event.target
          if (!(gateForm instanceof HTMLFormElement)) return
          if (gateForm.id === 'support-agent-approval') {
            event.preventDefault()
            let submitter = (event as SubmitEvent).submitter as HTMLButtonElement | null
            void this.#controller.toolDecision(
              submitter?.value === 'decline' ? 'decline' : 'approve',
              gateForm,
            )
          } else if (gateForm.id === 'support-agent-question') {
            event.preventDefault()
            void this.#controller.answer(gateForm)
          }
        },
        { signal },
      )
    }

    let closeBtn = document.getElementById('support-agent-preview-close')
    if (closeBtn) {
      closeBtn.addEventListener('click', this.#handlePreviewClose, { signal })
    }

    let newBtn = document.getElementById('support-agent-new')
    if (newBtn) {
      newBtn.addEventListener('click', this.#handleNewConversation, { signal })
    }

    // Surface any pending gate (tool decision or question) that survived a
    // reload / tab switch / server restart.
    void this.#controller.reconnect()
  }
}

export const SupportAgentStream = clientEntry(
  import.meta.url + '#SupportAgentStream',
  function SupportAgentStream(handle: Handle) {
    let controller = new SupportAgentStreamController(handle)

    return () => <div mix={controller} />
  },
)
