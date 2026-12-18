import { theme } from '../theme/theme.ts'
import { routes } from '../../routes.ts'

// ── Agent cards ───────────────────────────────────────────────────────
//
// The agent surfaces render their approval/question cards imperatively inside
// `clientEntry` stream clients (they append DOM as SSE events arrive), so these
// are DOM builders rather than JSX components. Each keeps the agent-specific
// element ids/classes that its stream queries while sharing the card styling.

// ── Approval / confirmation ───────────────────────────────────────────

type CustomerApprovalCardOptions = {
  variant: 'customer'
  runId: string
  toolCallId?: string | undefined
  threadId?: string | undefined
  title: string
  description: string
}

type SupportApprovalCardOptions = {
  variant: 'support'
  /** The agent bubble the card is appended to. */
  mount: HTMLElement
  runId: string
  toolCallId?: string | undefined
  threadId?: string | undefined
  toolName?: string | undefined
}

type WorkflowConfirmGateOptions = {
  variant: 'workflow'
  /** The gate container (`#ae-confirm-gate`) to fill. */
  container: HTMLElement
  question: string
  actionType?: string | undefined
  targetUserName?: string | undefined
  pendingCount?: number | undefined
  onConfirm: () => void
  onCancel: () => void
}

type AgentApprovalCardOptions =
  | CustomerApprovalCardOptions
  | SupportApprovalCardOptions
  | WorkflowConfirmGateOptions

function hiddenInput(name: string, value: string): HTMLInputElement {
  let input = document.createElement('input')
  input.type = 'hidden'
  input.name = name
  input.value = value
  return input
}

function decisionButton(options: {
  decision: 'approve' | 'decline'
  label: string
  className: string
  style: string
}): HTMLButtonElement {
  let btn = document.createElement('button')
  btn.type = 'submit'
  btn.name = 'decision'
  btn.value = options.decision
  btn.className = options.className
  // A real form control so a no-JS submit reaches the same route (guide 11).
  btn.setAttribute(
    'formaction',
    options.decision === 'decline' ? routes.chat.decline.href() : routes.chat.approve.href(),
  )
  btn.style.cssText = options.style
  btn.textContent = options.label
  return btn
}

/**
 * Builds the customer tool-approval form.
 *
 * A native `<form method="post">` (not a pair of click-handled buttons) so the
 * decision still reaches the server without JavaScript; the stream client
 * intercepts submit and upgrades it to the SSE transport. Keep the field names,
 * ids and classes in sync with `ChatApprovalForm` (the server-rendered gate).
 */
function customerApprovalCard(options: CustomerApprovalCardOptions): HTMLElement {
  let form = document.createElement('form')
  form.id = 'chat-approval'
  form.className = 'chat-decision-form'
  form.method = 'post'
  form.action = routes.chat.approve.href()
  form.dataset.runId = options.runId
  form.style.cssText =
    `padding:${theme.space.lg};border:2px solid ${theme.colors.action.danger.border};` +
    `border-radius:${theme.radius.lg};` +
    `background:${theme.surface.lvl0};align-self:flex-start;width:100%;`

  let token = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content')
  if (token) form.appendChild(hiddenInput('_csrf', token))
  form.appendChild(hiddenInput('runId', options.runId))
  if (options.toolCallId) form.appendChild(hiddenInput('toolCallId', options.toolCallId))
  if (options.threadId) form.appendChild(hiddenInput('threadId', options.threadId))

  let title = document.createElement('div')
  title.style.cssText = `font-weight:${theme.fontWeight.semibold};font-size:${theme.fontSize.lg};margin-bottom:${theme.space.md};color:${theme.surface.dangerText}`
  title.textContent = options.title
  form.appendChild(title)

  if (options.description) {
    let description = document.createElement('div')
    description.style.cssText = `font-size:${theme.fontSize.md};color:${theme.colors.text.secondary};margin-bottom:${theme.space.md};white-space:pre-wrap`
    description.textContent = options.description
    form.appendChild(description)
  }

  let actions = document.createElement('div')
  actions.style.cssText = `display:flex;gap:${theme.space.md}`
  actions.appendChild(
    decisionButton({
      decision: 'approve',
      label: '[X] Bestätigen',
      className: 'approve-btn',
      style: `padding:${theme.space.sm} ${theme.space.xl};background:${theme.colors.action.danger.background};color:${theme.colors.action.danger.foreground};border:none;border-radius:${theme.radius.md};font-size:${theme.fontSize.md};cursor:pointer`,
    }),
  )
  actions.appendChild(
    decisionButton({
      decision: 'decline',
      label: '[/] Ablehnen',
      className: 'decline-btn',
      style: `padding:${theme.space.sm} ${theme.space.xl};background:${theme.surface.lvl1};color:inherit;border:1px solid ${theme.colors.border.default};border-radius:${theme.radius.md};font-size:${theme.fontSize.md};cursor:pointer`,
    }),
  )
  form.appendChild(actions)
  return form
}

/**
 * Builds the support-agent tool-approval form inside an agent bubble.
 *
 * A native form method="post" (not a pair of click-handled buttons) so the
 * decision still reaches the server without JavaScript; the stream client
 * intercepts submit and upgrades it to the SSE transport. Keep the field names,
 * ids and classes in sync with SupportApprovalForm (the server-rendered gate).
 */
function supportApprovalCard(options: SupportApprovalCardOptions): HTMLElement {
  let { mount } = options
  let form = document.createElement('form')
  form.id = 'support-agent-approval'
  form.className = 'support-agent-decision-form'
  form.method = 'post'
  form.action = routes.admin.supportAgent.toolDecision.href()
  form.dataset.runId = options.runId
  form.style.cssText =
    `padding:${theme.space.md};border:2px solid ${theme.colors.action.danger.border};` +
    `border-radius:${theme.radius.lg};background:${theme.surface.lvl0};` +
    `align-self:flex-start;width:100%;`

  let token = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content')
  if (token) form.appendChild(hiddenInput('_csrf', token))
  form.appendChild(hiddenInput('runId', options.runId))
  if (options.toolCallId) form.appendChild(hiddenInput('toolCallId', options.toolCallId))
  if (options.threadId) form.appendChild(hiddenInput('threadId', options.threadId))

  let warning = document.createElement('div')
  warning.textContent = 'Tool erfordert Bestätigung: ' + (options.toolName || 'unbekannt')
  warning.style.fontWeight = theme.fontWeight.semibold
  warning.style.marginBottom = theme.space.sm
  warning.style.fontSize = theme.fontSize.md
  warning.style.color = theme.surface.dangerText
  form.appendChild(warning)

  let actions = document.createElement('div')
  actions.style.display = 'flex'
  actions.style.gap = theme.space.sm

  let approveBtn = document.createElement('button')
  approveBtn.type = 'submit'
  approveBtn.name = 'decision'
  approveBtn.value = 'approve'
  approveBtn.className = 'approve-btn'
  approveBtn.textContent = '✔ Zulassen'
  approveBtn.style.padding = `${theme.space.xs} ${theme.space.lg}`
  approveBtn.style.border = 'none'
  approveBtn.style.borderRadius = theme.radius.sm
  approveBtn.style.cursor = 'pointer'
  approveBtn.style.background = theme.colors.action.primary.background
  approveBtn.style.color = theme.colors.action.primary.foreground
  approveBtn.style.fontSize = theme.fontSize.sm
  actions.appendChild(approveBtn)

  let declineBtn = document.createElement('button')
  declineBtn.type = 'submit'
  declineBtn.name = 'decision'
  declineBtn.value = 'decline'
  declineBtn.className = 'decline-btn'
  declineBtn.textContent = '✖ Ablehnen'
  declineBtn.style.padding = `${theme.space.xs} ${theme.space.lg}`
  declineBtn.style.border = '1px solid ' + theme.colors.border.default
  declineBtn.style.borderRadius = theme.radius.sm
  declineBtn.style.cursor = 'pointer'
  declineBtn.style.background = theme.surface.lvl1
  declineBtn.style.color = theme.colors.text.primary
  declineBtn.style.fontSize = theme.fontSize.sm
  actions.appendChild(declineBtn)

  form.appendChild(actions)
  mount.appendChild(form)
  return mount
}

/** Fills the agent-events workflow confirmation gate. */
function workflowConfirmGate(options: WorkflowConfirmGateOptions): HTMLElement {
  let container = options.container
  container.style.display = 'flex'
  container.style.flexDirection = 'column'
  container.style.gap = theme.space.sm
  container.style.margin = `${theme.space.sm} ${theme.space.md}`
  container.style.padding = theme.space.md
  container.style.border = '1px solid ' + theme.colors.border.default
  container.style.borderLeft = '4px solid ' + theme.colors.action.primary.background
  container.style.borderRadius = theme.radius.md
  container.style.background = theme.surface.lvl1
  container.replaceChildren()

  let header = document.createElement('div')
  header.style.display = 'flex'
  header.style.alignItems = 'center'
  header.style.gap = theme.space.sm
  header.style.fontSize = theme.fontSize.xxs
  header.style.fontWeight = theme.fontWeight.semibold
  header.style.textTransform = 'uppercase'
  header.style.letterSpacing = theme.letterSpacing.meta
  header.style.color = theme.colors.text.muted

  let glyph = document.createElement('span')
  glyph.textContent = '⚠'
  glyph.setAttribute('aria-hidden', 'true')
  glyph.style.color = theme.colors.warning.background
  glyph.style.fontSize = theme.fontSize.sm
  header.appendChild(glyph)

  let label = document.createElement('span')
  label.textContent = 'Aktion erfordert eine Bestätigung'
  header.appendChild(label)
  container.appendChild(header)

  let q = document.createElement('div')
  q.textContent = options.question || 'Bestätigen?'
  q.style.fontWeight = theme.fontWeight.semibold
  q.style.fontSize = theme.fontSize.md
  q.style.color = theme.colors.text.primary
  container.appendChild(q)

  let actionType = String(options.actionType || '')
  let userName = String(options.targetUserName || '')
  let pendingCount = Number(options.pendingCount || 0)
  let actionLabel =
    actionType === 'cancel'
      ? 'Termine stornieren'
      : actionType === 'lock'
        ? 'Benutzer sperren'
        : actionType === 'unlock'
          ? 'Benutzer entsperren'
          : actionType === 'delete-appointments'
            ? 'Termine löschen'
            : actionType
  let detailsText = actionLabel
    ? userName
      ? `${actionLabel}: ${userName}`
      : actionLabel
    : userName
  if (pendingCount > 0) {
    detailsText += ` — ${pendingCount} ${pendingCount === 1 ? 'Termin' : 'Termine'} ausstehend`
  }
  if (detailsText) {
    let details = document.createElement('div')
    details.style.fontSize = theme.fontSize.xs
    details.style.color = theme.colors.text.muted
    details.textContent = detailsText
    container.appendChild(details)
  }

  let buttons = document.createElement('div')
  buttons.style.display = 'flex'
  buttons.style.gap = theme.space.sm

  let confirmBtn = document.createElement('button')
  confirmBtn.textContent = 'Bestätigen'
  confirmBtn.style.padding = `${theme.space.xs} ${theme.space.lg}`
  confirmBtn.style.border = 'none'
  confirmBtn.style.borderRadius = theme.radius.sm
  confirmBtn.style.cursor = 'pointer'
  confirmBtn.style.background = theme.colors.action.primary.background
  confirmBtn.style.color = theme.colors.action.primary.foreground
  confirmBtn.style.fontSize = theme.fontSize.sm
  confirmBtn.onclick = () => {
    confirmBtn.disabled = true
    cancelBtn.disabled = true
    options.onConfirm()
  }
  buttons.appendChild(confirmBtn)

  let cancelBtn = document.createElement('button')
  cancelBtn.textContent = 'Abbrechen'
  cancelBtn.style.padding = `${theme.space.xs} ${theme.space.lg}`
  cancelBtn.style.border = '1px solid ' + theme.colors.border.default
  cancelBtn.style.borderRadius = theme.radius.sm
  cancelBtn.style.cursor = 'pointer'
  cancelBtn.style.background = theme.surface.lvl1
  cancelBtn.style.color = theme.colors.text.primary
  cancelBtn.style.fontSize = theme.fontSize.sm
  cancelBtn.onclick = () => {
    confirmBtn.disabled = true
    cancelBtn.disabled = true
    options.onCancel()
  }
  buttons.appendChild(cancelBtn)

  container.appendChild(buttons)
  container.scrollIntoView({ block: 'nearest' })
  return container
}

/** Renders an agent approval / confirmation card. */
export function renderAgentApprovalCard(options: AgentApprovalCardOptions): HTMLElement {
  if (options.variant === 'customer') return customerApprovalCard(options)
  if (options.variant === 'support') return supportApprovalCard(options)
  return workflowConfirmGate(options)
}

// ── Questions ─────────────────────────────────────────────────────────

type CustomerQuestionCardOptions = {
  variant: 'customer'
  runId: string
  toolCallId?: string | undefined
  threadId?: string | undefined
  question: string
  options?: { label: string; description?: string }[] | null | undefined
  selectionMode: string
}

type SupportQuestionCardOptions = {
  variant: 'support'
  /** The agent bubble the question is appended to. */
  mount: HTMLElement
  runId: string
  toolCallId?: string | undefined
  threadId?: string | undefined
  question: string
  options?: { label: string; description?: string }[] | null | undefined
  selectionMode: string
}

type AgentQuestionCardOptions = CustomerQuestionCardOptions | SupportQuestionCardOptions

/**
 * Builds the customer `ask_user` question form.
 *
 * A native `<form method="post">` (not a click-handled card) so the answer
 * still reaches the server without JavaScript; the stream client intercepts
 * submit and upgrades it to the SSE transport. Keep the field names, ids and
 * classes in sync with `ChatQuestionForm` (the server-rendered gate).
 */
function customerQuestionCard(options: CustomerQuestionCardOptions): HTMLElement {
  let form = document.createElement('form')
  form.id = 'chat-question'
  form.className = 'chat-question-form'
  form.method = 'post'
  form.action = routes.chat.answer.href()
  form.dataset.runId = options.runId
  form.style.cssText =
    `padding:${theme.space.lg};border:2px solid ${theme.colors.warning.border};` +
    `border-radius:${theme.radius.lg};background:${theme.surface.lvl0};` +
    `align-self:flex-start;width:100%;margin-top:${theme.space.sm};`

  let token = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content')
  if (token) form.appendChild(hiddenInput('_csrf', token))
  form.appendChild(hiddenInput('runId', options.runId))
  if (options.toolCallId) form.appendChild(hiddenInput('toolCallId', options.toolCallId))
  if (options.threadId) form.appendChild(hiddenInput('threadId', options.threadId))
  form.appendChild(hiddenInput('selectionMode', options.selectionMode))

  let title = document.createElement('div')
  title.style.cssText = `font-weight:${theme.fontWeight.semibold};font-size:${theme.fontSize.lg};margin-bottom:${theme.space.md};color:${theme.colors.warning.foreground}`
  title.textContent = options.question
  form.appendChild(title)

  let multi = options.selectionMode === 'multi_select'
  if (options.options && options.options.length > 0) {
    let list = document.createElement('div')
    list.id = 'q-options'
    options.options.forEach((option, index) => {
      let label = document.createElement('label')
      label.style.cssText = `display:block;margin:${theme.space.xs} 0;cursor:pointer`

      let input = document.createElement('input')
      input.type = multi ? 'checkbox' : 'radio'
      input.className = 'q-option'
      // A real named control so a no-JS submit carries the answer (guide 11).
      input.name = 'answer'
      input.value = option.label
      if (!multi && index === 0) input.checked = true
      label.appendChild(input)
      label.appendChild(document.createTextNode(' ' + option.label))

      if (option.description) {
        let description = document.createElement('span')
        description.style.cssText = `opacity:0.6;font-size:${theme.fontSize.xs}`
        description.textContent = ' — ' + option.description
        label.appendChild(description)
      }
      list.appendChild(label)
    })
    form.appendChild(list)
  } else {
    let input = document.createElement('input')
    input.id = 'q-free-text'
    input.name = 'answer'
    input.type = 'text'
    input.placeholder = 'Antwort eingeben...'
    input.style.cssText = `width:100%;padding:${theme.space.sm};border:1px solid ${theme.colors.border.control};border-radius:${theme.radius.md};font-size:${theme.fontSize.md};box-sizing:border-box`
    form.appendChild(input)
  }

  let actions = document.createElement('div')
  actions.style.cssText = `margin-top:${theme.space.md}`
  let answer = document.createElement('button')
  answer.type = 'submit'
  answer.className = 'q-answer-btn'
  answer.textContent = 'Antworten'
  answer.style.cssText = `padding:${theme.space.sm} ${theme.space.xl};background:${theme.colors.action.primary.background};color:${theme.colors.action.primary.foreground};border:none;border-radius:${theme.radius.md};font-size:${theme.fontSize.md};cursor:pointer`
  actions.appendChild(answer)
  form.appendChild(actions)

  return form
}

/**
 * Builds the support-agent ask_user question form inside an agent bubble.
 *
 * A native form method="post" (not a click-handled fieldset) so the answer
 * still reaches the server without JavaScript; the stream client intercepts
 * submit and upgrades it to the SSE transport. A multi_select posts the answer
 * field repeatedly. Keep the field names, ids and classes in sync with
 * SupportQuestionForm (the server-rendered gate).
 */
function supportQuestionCard(options: SupportQuestionCardOptions): HTMLElement {
  let { mount } = options
  let form = document.createElement('form')
  form.id = 'support-agent-question'
  form.className = 'support-agent-question-form'
  form.method = 'post'
  form.action = routes.admin.supportAgent.answer.href()
  form.dataset.runId = options.runId
  form.style.cssText =
    `padding:${theme.space.md};border:2px solid ${theme.colors.warning.border};` +
    `border-radius:${theme.radius.lg};background:${theme.surface.lvl0};` +
    `align-self:flex-start;width:100%;margin-top:${theme.space.sm};`

  let token = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content')
  if (token) form.appendChild(hiddenInput('_csrf', token))
  form.appendChild(hiddenInput('runId', options.runId))
  if (options.toolCallId) form.appendChild(hiddenInput('toolCallId', options.toolCallId))
  if (options.threadId) form.appendChild(hiddenInput('threadId', options.threadId))
  form.appendChild(hiddenInput('selectionMode', options.selectionMode))

  let title = document.createElement('div')
  title.textContent = options.question
  title.style.fontWeight = theme.fontWeight.semibold
  title.style.marginBottom = theme.space.md
  title.style.fontSize = theme.fontSize.md
  title.style.color = theme.colors.warning.foreground
  form.appendChild(title)

  let isMulti = options.selectionMode === 'multi_select'
  let optionList = (options.options ?? []).slice(0, 50)

  if (optionList.length === 0) {
    let input = document.createElement('input')
    input.id = 'q-free-text'
    input.name = 'answer'
    input.type = 'text'
    input.placeholder = 'Antwort eingeben...'
    input.style.cssText =
      `width:100%;padding:${theme.space.xs} ${theme.space.sm};border:1px solid ` +
      theme.colors.border.control +
      `;border-radius:${theme.radius.sm};font-size:${theme.fontSize.sm};box-sizing:border-box;background:` +
      theme.surface.lvl0 +
      ';color:' +
      theme.colors.text.primary +
      ';'
    form.appendChild(input)
  } else {
    let list = document.createElement('div')
    list.id = 'q-options'
    optionList.forEach((opt, index) => {
      let label = document.createElement('label')
      label.style.cssText = `display:flex;align-items:center;gap:${theme.space.xs};cursor:pointer;font-size:${theme.fontSize.sm};padding:${theme.space.px} 0;`

      let input = document.createElement('input')
      input.type = isMulti ? 'checkbox' : 'radio'
      input.className = 'q-option'
      // A real named control so a no-JS submit carries the answer (guide 11).
      input.name = 'answer'
      input.value = opt.label
      if (!isMulti && index === 0) input.checked = true

      let span = document.createElement('span')
      span.textContent = opt.label

      label.appendChild(input)
      label.appendChild(span)

      if (opt.description) {
        let desc = document.createElement('span')
        desc.textContent = '— ' + opt.description
        desc.style.cssText = `color:${theme.colors.text.muted};font-size:${theme.fontSize.xs};`
        label.appendChild(desc)
      }

      list.appendChild(label)
    })
    form.appendChild(list)
  }

  let actions = document.createElement('div')
  actions.style.marginTop = theme.space.md
  let btn = document.createElement('button')
  btn.type = 'submit'
  btn.className = 'q-answer-btn'
  btn.textContent = 'Antworten'
  btn.style.cssText =
    `padding:${theme.space.xs} ${theme.space.lg};border:none;border-radius:${theme.radius.sm};cursor:pointer;background:` +
    theme.colors.action.primary.background +
    ';color:' +
    theme.colors.action.primary.foreground +
    `;font-size:${theme.fontSize.sm}`
  actions.appendChild(btn)
  form.appendChild(actions)

  mount.appendChild(form)
  return mount
}

/** Renders an agent clarification question. */
export function renderAgentQuestionCard(options: AgentQuestionCardOptions): HTMLElement {
  if (options.variant === 'customer') return customerQuestionCard(options)
  return supportQuestionCard(options)
}
