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

type Status = 'idle' | 'saving' | 'refreshing' | 'save-failed' | 'refresh-failed'

const statusCss = css({
  margin: 0,
  fontSize: theme.fontSize.sm,
  color: theme.colors.text.muted,
})

/**
 * Stateful controller for the notifications panel live refresh.
 *
 * Constructed once in `NotificationsLive` setup and passed directly to the
 * status host's `mix` prop. Owns the serialized mutation/reload queue, status
 * text, duplicate-submit guard, EventSource subscription, and document submit
 * listener.
 */
class NotificationsLiveController implements Mixable<HTMLElement> {
  readonly #handle: Handle<{ eventsUrl: string }>
  #status: Status = 'idle'
  // Tasks run one at a time; a rejected task must not stall the chain.
  #queue: Promise<void> = Promise.resolve()
  #reloadQueued = false
  // A form submitted twice (double click, Enter plus click) must not queue two
  // mutations; the second cancel is still handled by `#onSubmit`.
  #pendingForms = new WeakSet<HTMLFormElement>()

  constructor(handle: Handle<{ eventsUrl: string }>) {
    this.#handle = handle
  }

  get statusText(): string {
    return this.#status === 'saving'
      ? 'Wird gespeichert…'
      : this.#status === 'refreshing'
        ? 'Wird aktualisiert…'
        : this.#status === 'save-failed'
          ? 'Aktion fehlgeschlagen.'
          : this.#status === 'refresh-failed'
            ? 'Aktualisierung fehlgeschlagen.'
            : ''
  }

  [toMixin](): MixInput<HTMLElement> {
    return [statusCss, ref<HTMLElement>(this.#bindHost)]
  }

  readonly #bindHost = (_element: HTMLElement, signal: AbortSignal): void => {
    let { eventsUrl } = this.#handle.props
    if (eventsUrl && typeof EventSource !== 'undefined') {
      let source = new EventSource(eventsUrl)
      source.addEventListener('new', this.#onNewEvent, { signal })
      signal.addEventListener('abort', () => source.close(), { once: true })
    }
    document.addEventListener('submit', this.#onSubmit, { capture: true, signal })
  }

  readonly #onNewEvent = (): void => {
    this.#queueReload()
  }

  #setStatus(next: Status): void {
    this.#status = next
    void this.#handle.update()
  }

  #enqueue(task: () => Promise<void>): void {
    this.#queue = this.#queue
      .then(async () => {
        // A queued task must not start after the entry was disposed; only an
        // already-running fetch/reload needs its own post-await guard.
        if (this.#handle.signal.aborted) return
        await task()
      })
      .catch((error: unknown) => {
        if (this.#handle.signal.aborted) return
        console.error('[notifications] mutation task failed', error)
      })
  }

  async #reloadPanel(): Promise<void> {
    if (this.#handle.signal.aborted) return
    this.#setStatus('refreshing')
    try {
      await this.#handle.frame.reload()
      if (this.#handle.signal.aborted) return
      this.#setStatus('idle')
    } catch (error) {
      if (this.#handle.signal.aborted) return
      console.error('[notifications] live refresh failed', error)
      this.#setStatus('refresh-failed')
    }
  }

  #queueReload(): void {
    if (this.#reloadQueued) return
    this.#reloadQueued = true
    this.#enqueue(async () => {
      this.#reloadQueued = false
      await this.#reloadPanel()
    })
  }

  async #submitMutation(form: HTMLFormElement, submitter: HTMLElement | null): Promise<void> {
    if (this.#handle.signal.aborted) return
    this.#setStatus('saving')
    try {
      let response = await fetch(form.action, {
        method: form.method.toUpperCase(),
        body: new FormData(form, submitter),
        credentials: 'same-origin',
        // The action answers 303. Following it would render the full document
        // just to discard it; the frame reload below is the only render this
        // mutation needs. Browsers expose the unfollowed redirect as opaque.
        redirect: 'manual',
        signal: this.#handle.signal,
      })
      if (response.type !== 'opaqueredirect' && !response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }
    } catch (error) {
      if (this.#handle.signal.aborted) return
      console.error('[notifications] mutation failed', error)
      this.#setStatus('save-failed')
      return
    }
    if (this.#handle.signal.aborted) return
    this.#queueReload()
  }

  readonly #onSubmit = (event: Event): void => {
    let form = event.target
    if (!(form instanceof HTMLFormElement)) return
    if (!form.closest('[data-notifications-panel]')) return
    if (form.method.toLowerCase() !== 'post') return
    // Capture phase: cancel before the runtime's form navigation can start.
    event.preventDefault()
    if (this.#pendingForms.has(form)) return
    this.#pendingForms.add(form)
    let submitter =
      event instanceof SubmitEvent && event.submitter instanceof HTMLElement
        ? event.submitter
        : null
    this.#enqueue(async () => {
      try {
        await this.#submitMutation(form, submitter)
      } finally {
        this.#pendingForms.delete(form)
      }
    })
  }
}

/**
 * Keeps the notifications panel current without a navigation.
 *
 * Two inputs can change what the panel should show:
 *
 * - The per-user SSE channel pushes `new` when a row lands
 *   (`app/utils/notifications-sse.ts`). The entry lives in the `notifications-content`
 *   frame, so a reload re-renders only the panel while reconciliation keeps scroll
 *   and focus — a frame reload is not a Navigation API navigation
 *   (`app/ui/page-scroll-reset.browser.tsx`), and client entries keep their setup
 *   state across it.
 * - The panel's own POST forms (mark read / mark all read / page size) still work
 *   without JavaScript. With the runtime running they are submitted with `fetch`
 *   instead: the action runs, its 303 is not followed, and the frame reloads.
 *   That keeps the address bar and history untouched; letting the runtime
 *   navigate the form would commit `POST /notifications/<id>/read` as the page
 *   URL, and following the redirect would render the whole document only to
 *   throw it away.
 *
 * Operations are serialized: a submit that lands while a live reload is running is
 * queued instead of dropped, and only the active operation owns the status line.
 * `read` events are deliberately not subscribed: the server broadcasts them from
 * this tab's own mutation, which already queues the reload, and the bell handles
 * the cross-tab count.
 *
 * The subscription and the submit listener are scoped to the status host's
 * browser-only `ref` signal and removed when the host/entry is disposed. The URL
 * is intentionally mount-time config: it is the channel for the current user, and
 * the entry survives the reloads it triggers.
 */
export const NotificationsLive = clientEntry(
  import.meta.url + '#NotificationsLive',
  function NotificationsLive(handle: Handle<{ eventsUrl: string }>) {
    let controller = new NotificationsLiveController(handle)

    return () => (
      <p data-notifications-live role="status" aria-live="polite" mix={controller}>
        {controller.statusText}
      </p>
    )
  },
)
