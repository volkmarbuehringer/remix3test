import { theme } from '../../../ui/theme/theme.ts'
import { renderAgentApprovalCard, renderAgentQuestionCard } from '../../../ui/agent-chat/cards.ts'
import { describeToolApproval } from '../../../ui/agent-chat/approval-copy.ts'
import { renderMarkdownToDom } from './markdown-dom.ts'
import {
  type CustomerChatApprovalData,
  type CustomerChatQuestionData,
  type CustomerChatStepUsage,
  type CustomerChatUiDelegate,
} from './customer-chat-controller.ts'

/**
 * The customer chat's DOM render path — the concrete implementation of the
 * `CustomerChatUiDelegate` the controller drives.
 *
 * Owns every pixel: bubbles, tool cards, the slot picker, the busy
 * indicator, reasoning blocks, gate cards, and focus. Per-entry render state
 * (the streaming bubble, tool-card trackers, the open reasoning block) lives
 * in this factory's closure; the turn scheduling belongs to
 * `customer-chat-controller.ts` and the event wiring/composer handlers to
 * `customer-chat-stream.tsx`, which reads this renderer through the delegate
 * interface only.
 */
export function createCustomerChatRenderer(): CustomerChatUiDelegate {
  let streamingAssistant: HTMLDivElement | null = null
  let streamingAssistantSource = ''
  let toolCards: Record<string, HTMLDivElement> = {}
  let toolArgsAcc: Record<string, string> = {}
  let reasoningBlock: HTMLDetailsElement | null = null
  let reasoningBody: HTMLDivElement | null = null

  function getChatArea(): HTMLElement | null {
    return document.getElementById('chat-messages')
  }

  /**
   * Scrolls the transcript to the newest content, but only when the reader is
   * already near the bottom. Forcing `scrollTop = scrollHeight` on every chunk
   * yanked a customer who had scrolled up to re-read back down mid-turn.
   */
  function scrollToBottom(force?: boolean) {
    let chat = getChatArea()
    if (!chat) return
    if (!force) {
      let threshold = 50
      let atBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < threshold
      if (!atBottom) return
    }
    chat.scrollTop = chat.scrollHeight
  }

  function appendMessage(text: string, role: 'user' | 'assistant' | 'error', accumulate?: boolean) {
    let container = getChatArea()
    if (!container) return
    if (accumulate && streamingAssistant) {
      streamingAssistantSource += text
      streamingAssistant.replaceChildren(renderMarkdownToDom(streamingAssistantSource))
    } else {
      let isUser = role === 'user'
      let isError = role === 'error'
      let isAssistant = role === 'assistant'
      let background = isError
        ? theme.colors.action.danger.background
        : isUser
          ? theme.colors.action.primary.background
          : theme.surface.lvl1
      let color = isError
        ? theme.colors.action.danger.foreground
        : isUser
          ? theme.colors.action.primary.foreground
          : theme.colors.text.primary
      let bubble = document.createElement('div')
      bubble.style.cssText =
        `padding:${theme.space.md};border-radius:${theme.radius.lg};max-width:75%;` +
        `line-height:${theme.lineHeight.normal};font-size:${theme.fontSize.md};` +
        `background:${background};color:${color};` +
        `align-self:${isUser ? 'flex-end' : 'flex-start'};` +
        `border-bottom-${isUser ? 'right' : 'left'}-radius:${theme.radius.sm};` +
        (isError ? `border:1px solid ${theme.colors.action.danger.border};` : '') +
        `white-space:pre-wrap;word-break:break-word;`
      // An error is announced as an alert instead of masquerading as a reply.
      if (isError) bubble.setAttribute('role', 'alert')
      if (isAssistant) {
        bubble.replaceChildren(renderMarkdownToDom(text))
        streamingAssistant = bubble
        streamingAssistantSource = text
      } else {
        bubble.textContent = text
      }
      container.appendChild(bubble)
    }
    scrollToBottom(role === 'user')
  }

  // `ask_user` renders its own question card (showQuestion); the raw
  // tool-call args JSON above it is noise, so its tool card is suppressed.
  let SILENT_TOOL_NAMES = new Set(['ask_user', 'askUserTool'])

  function appendToolCard(toolName: string, toolCallId: string) {
    let container = getChatArea()
    if (!container || !toolCallId || toolCards[toolCallId]) return
    // Returning before registering the id also suppresses the later
    // tool-call-delta / tool-call / tool-result for the same call.
    if (SILENT_TOOL_NAMES.has(toolName)) return

    let card = document.createElement('div')
    card.style.cssText = `border:1px solid ${theme.colors.border.default};border-radius:${theme.radius.md};overflow:hidden;align-self:flex-start;width:100%;`

    let header = document.createElement('div')
    header.style.cssText =
      `display:flex;align-items:center;gap:${theme.space.sm};padding:${theme.space.sm} ${theme.space.md};` +
      `cursor:pointer;user-select:none;font-size:${theme.fontSize.sm};font-weight:${theme.fontWeight.medium};` +
      `background:${theme.surface.lvl1};`
    let headerIcon = document.createElement('span')
    headerIcon.className = 'chat-tool-icon'
    headerIcon.textContent = '\u2699'
    let headerName = document.createElement('span')
    headerName.textContent = toolName
    let headerCaret = document.createElement('span')
    headerCaret.className = 'chat-tool-caret'
    headerCaret.textContent = '\u25be'
    header.append(headerIcon, headerName, headerCaret)
    header.onclick = () => {
      let body = card.querySelector('.tl-card-body') as HTMLElement | null
      let toggle = header.querySelector('span:last-child') as HTMLElement | null
      if (body) {
        let hidden = body.style.display === 'none'
        body.style.display = hidden ? '' : 'none'
        if (toggle) toggle.style.transform = hidden ? '' : 'rotate(-90deg)'
      }
    }

    let body = document.createElement('div')
    body.className = 'tl-card-body'
    body.style.cssText =
      `padding:${theme.space.sm} ${theme.space.md};font-size:${theme.fontSize.sm};line-height:${theme.lineHeight.normal};` +
      `font-family:${theme.fontFamily.mono};white-space:pre-wrap;word-break:break-word;color:${theme.colors.text.secondary};`
    body.textContent = 'Warte auf Argumente...'

    card.appendChild(header)
    card.appendChild(body)
    container.appendChild(card)
    toolCards[toolCallId] = card
    toolArgsAcc[toolCallId] = ''

    scrollToBottom()
  }

  function updateToolArgs(toolCallId: string, argsTextDelta: string) {
    if (!toolArgsAcc.hasOwnProperty(toolCallId)) return
    toolArgsAcc[toolCallId] += argsTextDelta
    let card = toolCards[toolCallId]
    if (!card) return
    let body = card.querySelector('.tl-card-body') as HTMLElement | null
    if (!body) return
    let acc = toolArgsAcc[toolCallId]!
    try {
      let parsed = JSON.parse(acc)
      body.textContent = JSON.stringify(parsed, null, 2)
    } catch {
      body.textContent = acc
    }
  }

  function finalizeToolArgs(toolCallId: string, args: Record<string, unknown>) {
    if (!toolCards[toolCallId]) return
    let card = toolCards[toolCallId]
    let body = card.querySelector('.tl-card-body') as HTMLElement | null
    if (!body) return
    body.textContent = JSON.stringify(args, null, 2)
  }

  function removeResultOrError(card: HTMLElement) {
    let toRemove: HTMLElement[] = []
    for (let i = 0; i < card.children.length; i++) {
      let el = card.children[i] as HTMLElement
      if (el.classList.contains('tl-card-result')) toRemove.push(el)
    }
    for (let el of toRemove) el.remove()
  }

  function appendToolResult(
    toolCallId: string,
    result: unknown,
    isError?: boolean,
    toolName?: string,
  ) {
    // A result can arrive without a preceding streaming-start chunk (Mastra
    // emits that chunk separately). Create the card here too, otherwise the
    // result — including the booking slot picker — would be dropped.
    let card = toolCards[toolCallId]
    if (!card) {
      appendToolCard(toolName || 'Werkzeug', toolCallId)
      card = toolCards[toolCallId]
      if (!card) return
    }
    removeResultOrError(card)

    let div = document.createElement('div')
    div.className = 'tl-card-result'
    if (isError) {
      div.style.cssText =
        `padding:${theme.space.sm} ${theme.space.md};font-size:${theme.fontSize.sm};` +
        `color:${theme.colors.action.danger.foreground};` +
        `background:${theme.colors.action.danger.background};` +
        `border-top:1px solid ${theme.colors.border.default};`
      div.textContent = typeof result === 'string' ? result : 'Fehler: ' + JSON.stringify(result)
    } else {
      div.style.cssText =
        `padding:${theme.space.sm} ${theme.space.md};font-size:${theme.fontSize.sm};color:${theme.colors.text.primary};` +
        `border-top:1px solid ${theme.colors.border.default};`
      if (result && typeof result === 'object') {
        let r = result as Record<string, unknown>
        if (r.slots && Array.isArray(r.slots)) {
          let hint = document.createElement('div')
          hint.className = 'chat-slots-hint'
          hint.textContent = 'Verfügbare Termine werden unten angezeigt.'
          div.appendChild(hint)
          appendSlotPicker(r)
        } else {
          div.textContent =
            typeof result === 'object'
              ? JSON.stringify(result, null, 2).slice(0, 500)
              : String(result)
        }
      } else {
        div.textContent = String(result).slice(0, 500)
      }
    }
    card.appendChild(div)
    scrollToBottom()
  }

  function appendSlotPicker(result: Record<string, unknown>) {
    let SLOTS_PER_PAGE = 10
    let container = getChatArea()
    if (!container) return
    let old = document.getElementById('chat-slot-picker')
    if (old) old.remove()

    let slots = result.slots as Array<Record<string, unknown>> | undefined
    if (!slots || slots.length === 0) return

    let pages: (typeof slots)[] = []
    for (let i = 0; i < slots.length; i += SLOTS_PER_PAGE) {
      pages.push(slots.slice(i, i + SLOTS_PER_PAGE))
    }

    let picker = document.createElement('div')
    picker.id = 'chat-slot-picker'
    picker.style.cssText =
      `padding:${theme.space.lg};border:2px solid ${theme.colors.border.default};border-radius:${theme.radius.lg};` +
      `background:${theme.surface.lvl0};align-self:stretch;width:100%;margin-top:${theme.space.sm};`

    let title = document.createElement('div')
    title.className = 'chat-slot-title'
    title.textContent = `Termin buchen — ${String(result.resource_name ?? '')}`
    picker.appendChild(title)

    for (let pi = 0; pi < pages.length; pi++) {
      let page = document.createElement('div')
      page.id = `slot-page-${pi}`
      page.hidden = pi !== 0

      let pageSlots = pages[pi]!
      let groups = new Map<string, typeof slots>()
      for (let s of pageSlots) {
        let day = String(s.date_display ?? '')
        if (!groups.has(day)) groups.set(day, [])
        groups.get(day)!.push(s)
      }
      for (let [day, daySlots] of groups) {
        let dayEl = document.createElement('div')
        dayEl.className = 'chat-slot-day'
        dayEl.textContent = day
        page.appendChild(dayEl)

        for (let s of daySlots) {
          let startMin = Number(s.start_min ?? 0)
          let endMin = Number(s.end_min ?? 60)
          let label = `${formatMin(startMin)}–${formatMin(endMin)}`
          let button = document.createElement('button')
          button.type = 'button'
          button.className = 'slot-btn chat-slot-btn'
          button.dataset.slot = JSON.stringify({
            resourceId: result.resource_id,
            dateEpochMs: s.date_epoch_ms,
            startMin,
            label,
            resourceName: result.resource_name,
          })
          button.textContent = label
          page.appendChild(button)
        }
      }
      picker.appendChild(page)
    }

    if (pages.length > 1) {
      let pagination = document.createElement('div')
      pagination.id = 'slot-pagination'
      pagination.className = 'chat-slot-pagination'

      let prevBtn = document.createElement('button')
      prevBtn.type = 'button'
      prevBtn.className = 'page-prev-btn chat-page-btn'
      prevBtn.disabled = true
      prevBtn.textContent = '← Zurück'

      let indicator = document.createElement('span')
      indicator.id = 'slot-page-indicator'
      indicator.textContent = `Seite 1 von ${pages.length}`

      let nextBtn = document.createElement('button')
      nextBtn.type = 'button'
      nextBtn.className = 'page-next-btn chat-page-btn'
      nextBtn.textContent = 'Weiter →'

      pagination.append(prevBtn, indicator, nextBtn)
      picker.appendChild(pagination)
    }

    let actions = document.createElement('div')
    actions.className = 'chat-slot-actions'

    let otherResourceBtn = document.createElement('button')
    otherResourceBtn.type = 'button'
    otherResourceBtn.className = 'slot-other-resource-btn chat-slot-other'
    otherResourceBtn.textContent = 'Andere Ressource'

    let closeBtn = document.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'slot-close-btn chat-slot-close'
    closeBtn.textContent = 'Schließen'

    actions.append(otherResourceBtn, closeBtn)
    picker.appendChild(actions)
    container.appendChild(picker)
    scrollToBottom()

    if (pages.length <= 1) return

    let currentPage = 0
    let prevBtn = picker.querySelector('.page-prev-btn') as HTMLButtonElement | null
    let nextBtn = picker.querySelector('.page-next-btn') as HTMLButtonElement | null

    function showPage(n: number) {
      for (let pi = 0; pi < pages.length; pi++) {
        let pageEl = document.getElementById(`slot-page-${pi}`)
        if (pageEl) pageEl.hidden = pi !== n
      }
      if (prevBtn) {
        prevBtn.disabled = n === 0
        prevBtn.style.opacity = n === 0 ? '0.5' : '1'
      }
      if (nextBtn) {
        nextBtn.disabled = n >= pages.length - 1
        nextBtn.style.opacity = n >= pages.length - 1 ? '0.5' : '1'
      }
      let indicator = document.getElementById('slot-page-indicator')
      if (indicator) indicator.textContent = `Seite ${n + 1} von ${pages.length}`
      currentPage = n
    }

    prevBtn?.addEventListener('click', () => {
      if (currentPage > 0) showPage(currentPage - 1)
    })
    nextBtn?.addEventListener('click', () => {
      if (currentPage < pages.length - 1) showPage(currentPage + 1)
    })
  }

  function formatMin(m: number): string {
    let h = Math.floor(m / 60)
    let min = m % 60
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
  }

  function appendStepStats(reason: string, usage: CustomerChatStepUsage) {
    let container = getChatArea()
    if (!container) return
    let div = document.createElement('div')
    div.style.cssText =
      `padding:${theme.space.xs} ${theme.space.md};font-size:${theme.fontSize.xs};color:${theme.colors.text.secondary};` +
      `background:${theme.surface.lvl1};border-radius:${theme.radius.sm};align-self:flex-start;`
    let parts: string[] = []
    if (usage?.totalTokens != null) {
      parts.push(`${usage.totalTokens} Tokens`)
      if (usage.promptTokens != null && usage.completionTokens != null) {
        parts.push(`(${usage.promptTokens}→${usage.completionTokens})`)
      }
    }
    if (reason) parts.push(`Grund: ${reason}`)
    div.textContent = parts.join(' · ') || 'Schritt beendet'
    container.appendChild(div)
    scrollToBottom()
  }

  function startReasoning() {
    if (reasoningBlock) return
    let container = getChatArea()
    if (!container) return
    let details = document.createElement('details')
    details.style.cssText = `border:1px solid ${theme.colors.border.default};border-radius:${theme.radius.md};overflow:hidden;align-self:flex-start;width:100%;`

    let summary = document.createElement('summary')
    summary.style.cssText =
      `display:flex;align-items:center;gap:${theme.space.sm};padding:${theme.space.sm} ${theme.space.md};` +
      `cursor:pointer;user-select:none;font-size:${theme.fontSize.sm};font-weight:${theme.fontWeight.medium};` +
      `background:${theme.surface.lvl1};`
    let reasoningIcon = document.createElement('span')
    reasoningIcon.textContent = '[...]'
    let reasoningLabel = document.createElement('span')
    reasoningLabel.textContent = 'Überlege...'
    summary.append(reasoningIcon, reasoningLabel)

    let body = document.createElement('div')
    body.style.cssText =
      `padding:${theme.space.sm} ${theme.space.md};font-size:${theme.fontSize.sm};line-height:${theme.lineHeight.normal};` +
      `color:${theme.colors.text.secondary};white-space:pre-wrap;word-break:break-word;`

    details.appendChild(summary)
    details.appendChild(body)
    container.appendChild(details)
    reasoningBlock = details
    reasoningBody = body
    scrollToBottom()
  }

  function appendReasoning(text: string) {
    if (!reasoningBody) return
    reasoningBody.textContent += text
    scrollToBottom()
  }

  function endReasoning() {
    reasoningBlock = null
    reasoningBody = null
  }

  function finalizeAssistantBubble() {
    streamingAssistant = null
    streamingAssistantSource = ''
  }

  function setFormEnabled(enabled: boolean) {
    let textarea = document.getElementById('msg') as HTMLTextAreaElement | null
    let submitBtn = document.getElementById('chat-submit') as HTMLButtonElement | null
    if (textarea) textarea.disabled = !enabled
    if (submitBtn) submitBtn.disabled = !enabled
  }

  function focusComposer() {
    let textarea = document.getElementById('msg') as HTMLTextAreaElement | null
    if (textarea) textarea.focus()
  }

  // ── Busy / thinking indicator + Cancel ────────────────────
  let BUSY_ID = 'chat-busy'

  function setBusy(busy: boolean) {
    let container = getChatArea()
    if (!container) return
    let el = document.getElementById(BUSY_ID) as HTMLDivElement | null
    if (busy) {
      if (!el) {
        el = document.createElement('div')
        el.id = BUSY_ID
        el.style.cssText =
          `display:flex;align-items:center;gap:${theme.space.md};align-self:flex-start;` +
          `padding:${theme.space.sm} ${theme.space.md};border-radius:${theme.radius.md};` +
          `background:${theme.surface.lvl1};font-size:${theme.fontSize.md};color:${theme.colors.text.secondary};`
        let status = document.createElement('span')
        status.setAttribute('aria-live', 'polite')
        status.textContent = 'Agent antwortet…'
        let cancel = document.createElement('button')
        cancel.type = 'button'
        cancel.id = 'chat-cancel'
        cancel.className = 'chat-cancel'
        cancel.textContent = 'Abbrechen'
        el.append(status, cancel)
        container.appendChild(el)
      }
      el.style.display = 'flex'
      scrollToBottom()
    } else {
      if (el) el.remove()
    }
  }

  // ── Approval / question card rendering (pure DOM) ─────────

  function showApproval(data: CustomerChatApprovalData) {
    let container = getChatArea()
    if (!container) return
    // A server-rendered no-JS gate may already be on the page; a stream
    // suspension would otherwise duplicate the same decision form.
    if (document.getElementById('chat-approval')) return

    let copy = describeToolApproval(data.args)
    container.appendChild(
      renderAgentApprovalCard({
        variant: 'customer',
        runId: data.runId,
        toolCallId: data.toolCallId,
        threadId: data.threadId,
        title: copy.title,
        description: copy.description,
      }),
    )
    scrollToBottom()
  }

  function hideApproval() {
    let card = document.getElementById('chat-approval')
    if (card) card.remove()
  }

  function showQuestion(data: CustomerChatQuestionData) {
    let container = getChatArea()
    if (!container) return
    // A server-rendered no-JS gate may already be on the page; a stream
    // question would otherwise duplicate the same answer form.
    if (document.getElementById('chat-question')) return

    container.appendChild(
      renderAgentQuestionCard({
        variant: 'customer',
        runId: data.runId,
        toolCallId: data.toolCallId,
        threadId: data.threadId,
        question: data.question,
        options: data.options,
        selectionMode: data.selectionMode,
      }),
    )
    scrollToBottom()
  }

  function hideQuestion() {
    let card = document.getElementById('chat-question')
    if (card) card.remove()
  }

  /** Per-turn DOM reset (state parts live in the controller). */
  function beginTurnDom() {
    streamingAssistant = null
    streamingAssistantSource = ''
    toolCards = {}
    toolArgsAcc = {}
    reasoningBlock = null
    reasoningBody = null
  }

  return {
    appendMessage,
    setBusy,
    setFormEnabled,
    focusComposer,
    beginTurn: beginTurnDom,
    endStreamingBubble: finalizeAssistantBubble,
    showApproval,
    hideApproval,
    showQuestion,
    hideQuestion,
    focusApprovalButton: () => {
      let approveBtn = getChatArea()?.querySelector('.approve-btn') as HTMLButtonElement | null
      if (approveBtn) approveBtn.focus()
    },
    focusQuestionOption: () => {
      let firstOpt = getChatArea()?.querySelector('.q-option') as HTMLInputElement | null
      let freeText = document.getElementById('q-free-text') as HTMLInputElement | null
      if (firstOpt) firstOpt.focus()
      else if (freeText) freeText.focus()
    },
    appendToolCard,
    updateToolArgs,
    finalizeToolArgs,
    appendToolResult,
    appendStepStats,
    startReasoning,
    appendReasoning,
    endReasoning,
    getThreadIdFromDom: () => getChatArea()?.getAttribute('data-thread-id') ?? null,
  }
}
