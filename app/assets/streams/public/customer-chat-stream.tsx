import {
  clientEntry,
  css,
  ref,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
} from 'remix/component'

import { setupAutoGrowTextarea } from '../../../ui/auto-grow-textarea.ts'
import { createCustomerChatController } from './customer-chat-controller.ts'
import { createCustomerChatRenderer } from './customer-chat-render.ts'
import { routes } from '../../../routes.ts'

const hiddenHostStyle = css({ display: 'none' })

/**
 * Stateful controller for the customer-chat stream entry.
 *
 * Constructed once in `CustomerChatStream` setup and mounted on the hidden
 * host. Owns the composer handlers, thread adoption, autosize cleanup, and
 * lifecycle-scoped DOM listeners; the stream state machine lives in
 * `customer-chat-controller.ts`.
 */
class CustomerChatStreamController implements Mixable<HTMLElement> {
  readonly #delegate: ReturnType<typeof createCustomerChatRenderer>
  readonly #controller: ReturnType<typeof createCustomerChatController>
  #autoGrowReset: (() => void) | null = null
  #submittingOtherResource = false

  constructor(handle: Handle) {
    let ac = new AbortController()
    let lifecycleSignal = (handle.signal ?? ac.signal) as AbortSignal
    if (handle.signal) {
      handle.signal.addEventListener('abort', () => ac.abort(), { once: true })
    }
    this.#delegate = createCustomerChatRenderer()
    this.#controller = createCustomerChatController(this.#delegate, {
      lifecycleSignal,
      reconnectHref: routes.chat.reconnect.href(),
    })
  }

  [toMixin](): MixInput<HTMLElement> {
    return [hiddenHostStyle, ref<HTMLElement>(this.#bindHost)]
  }

  /** Keeps the visible counter in sync with the textarea's own maxLength. */
  readonly #updateCounter = (): void => {
    let counter = document.getElementById('chat-counter')
    let textarea = document.getElementById('msg') as HTMLTextAreaElement | null
    if (counter && textarea) {
      counter.textContent = `${textarea.value.length} / ${textarea.maxLength}`
    }
  }

  readonly #handleTextareaKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      let form = document.getElementById('chat-form') as HTMLFormElement | null
      form?.requestSubmit()
    }
  }

  readonly #handleFormSubmit = async (event: Event): Promise<void> => {
    event.preventDefault()
    let form = event.target as HTMLFormElement
    if (!form) return

    let formData = new FormData(form)
    let message = formData.get('message')?.toString().trim()
    if (!message) return

    // Which conversation a turn belongs to is decided by the page that is on
    // screen, not by this entry's captured state. "Neue Unterhaltung" is an
    // in-app navigation: the runtime reconciles the page and REUSES the form
    // element, so this listener — with the previous page's thread still in
    // its closure — can serve the fresh page. The URL wins over the closure:
    // `?new=1` always starts a new thread, and otherwise the rendered chat
    // area is the source of truth.
    let startingFresh = this.#controller.threadFromPageWins()
    if (!startingFresh) this.#controller.setThreadOnForm(formData)

    this.#delegate.appendMessage(message, 'user')
    let textarea = document.getElementById('msg') as HTMLTextAreaElement | null
    if (textarea) textarea.value = ''
    this.#autoGrowReset?.()
    this.#updateCounter()
    this.#controller.beginTurn()
    await this.#controller.submit(routes.chat.index.href(), formData)
  }

  readonly #handleCancel = (): void => {
    this.#controller.abort()
    this.#delegate.setBusy(false)
    this.#delegate.setFormEnabled(true)
    this.#delegate.focusComposer()
  }

  readonly #handleSlotCancel = (): void => {
    this.#controller.abort()
    let picker = document.getElementById('chat-slot-picker')
    if (picker) picker.remove()
    this.#delegate.setBusy(false)
    this.#delegate.setFormEnabled(true)
    this.#delegate.focusComposer()
  }

  readonly #handleSlotClick = async (event: Event): Promise<void> => {
    let btn = event.target as HTMLButtonElement
    let raw = btn.dataset.slot
    if (!raw) return

    let slot: {
      resourceId: number
      dateEpochMs: number
      startMin: number
      label: string
      resourceName: string
    }
    try {
      slot = JSON.parse(raw)
    } catch {
      return
    }

    let dayStr = new Date(slot.dateEpochMs).toLocaleDateString('de-DE', {
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
    })
    let message = `Ich möchte den Termin am ${dayStr} um ${slot.label} bei ${slot.resourceName} buchen.`
    this.#delegate.appendMessage(message, 'user')

    let formData = new FormData()
    this.#controller.setThreadOnForm(formData)
    formData.set('message', message)

    this.#controller.beginTurn()
    await this.#controller.submit(routes.chat.index.href(), formData)
  }

  readonly #handleOtherResource = async (): Promise<void> => {
    if (this.#submittingOtherResource) return
    this.#submittingOtherResource = true
    let message = 'Ich möchte eine andere Ressource ausprobieren.'
    this.#delegate.appendMessage(message, 'user')

    let formData = new FormData()
    this.#controller.setThreadOnForm(formData)
    formData.set('message', message)

    this.#controller.beginTurn()
    await this.#controller.submit(routes.chat.index.href(), formData)
    this.#submittingOtherResource = false
  }

  readonly #handleApproval = async (
    action: 'approve' | 'decline',
    form: HTMLFormElement,
  ): Promise<void> => {
    // Carry the form's hidden runId/toolCallId/threadId into the streamed
    // request. The SSE path authenticates with the X-Sse-Request header, so
    // the native CSRF token is not part of this transport.
    let body = new FormData(form)
    body.delete('_csrf')

    this.#delegate.hideApproval()
    this.#controller.beginTurn()

    await this.#controller.submit(
      action === 'approve' ? routes.chat.approve.href() : routes.chat.decline.href(),
      body,
    )
  }

  readonly #handleAnswer = async (form: HTMLFormElement): Promise<void> => {
    // Carry the form's hidden runId/toolCallId/selectionMode and the named
    // answer control(s) into the streamed request. The SSE path authenticates
    // with the X-Sse-Request header, so the native CSRF token is dropped.
    let body = new FormData(form)
    body.delete('_csrf')
    let answers = body
      .getAll('answer')
      .map(String)
      .filter((value) => value.length > 0)
    if (answers.length === 0) return

    this.#controller.beginTurn()

    await this.#controller.submit(routes.chat.answer.href(), body)
  }

  readonly #bindHost = (_element: HTMLElement, signal: AbortSignal): void => {
    let form = document.getElementById('chat-form') as HTMLFormElement | null
    if (form) {
      form.addEventListener('submit', this.#handleFormSubmit, { signal })
    }

    let textarea = document.getElementById('msg') as HTMLTextAreaElement | null
    if (textarea) {
      textarea.addEventListener('keydown', this.#handleTextareaKeydown, { signal })
      textarea.addEventListener('input', this.#updateCounter, { signal })
      this.#autoGrowReset = setupAutoGrowTextarea(textarea, { signal }).reset
      this.#updateCounter()
    }

    let chatArea = document.getElementById('chat-messages')
    // Adopt the resumed thread id that the server rendered (see
    // customer-chat-page.tsx data-thread-id), or null for a fresh thread.
    this.#controller.adoptThreadFromDom()
    if (chatArea) {
      chatArea.addEventListener(
        'click',
        (event) => {
          let target = event.target as HTMLElement
          if (target.id === 'chat-cancel') {
            this.#handleCancel()
          } else if (target.classList.contains('slot-btn')) {
            void this.#handleSlotClick(event)
          } else if (target.classList.contains('slot-other-resource-btn')) {
            void this.#handleOtherResource()
          } else if (target.classList.contains('slot-close-btn')) {
            this.#handleSlotCancel()
          }
        },
        { signal },
      )

      // Upgrade the native gate forms to the SSE transport. The elements stay
      // real forms, so a no-JS submit still posts to /chat/approve,
      // /chat/decline or /chat/answer via the form action.
      chatArea.addEventListener(
        'submit',
        (event) => {
          let gateForm = event.target
          if (!(gateForm instanceof HTMLFormElement)) return
          if (gateForm.id === 'chat-approval') {
            event.preventDefault()
            let submitter = (event as SubmitEvent).submitter as HTMLButtonElement | null
            void this.#handleApproval(
              submitter?.value === 'decline' ? 'decline' : 'approve',
              gateForm,
            )
          } else if (gateForm.id === 'chat-question') {
            event.preventDefault()
            void this.#handleAnswer(gateForm)
          }
        },
        { signal },
      )
    }

    // Re-surface a gate that survived a reload / dropped stream.
    void this.#controller.reconnect()
  }
}

export const CustomerChatStream = clientEntry(
  import.meta.url + '#CustomerChatStream',
  function CustomerChatStream(handle: Handle) {
    let controller = new CustomerChatStreamController(handle)

    return () => <div mix={controller} />
  },
)
