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
import { routes } from '../../../routes.ts'

const hiddenHostStyle = css({ display: 'none' })

/**
 * Stateful controller for the sidebar inline list-name editor.
 *
 * Constructed once in `ListNameEdit` setup and passed directly to the hidden
 * host's `mix` prop. Owns the injected input/span pairing, the in-flight PATCH
 * controller, conflict flash timer, and document-level rename click listener.
 */
class ListNameEditController implements Mixable<HTMLElement> {
  readonly #handle: Handle
  #activeInput: HTMLInputElement | null = null
  #originalSpan: HTMLElement | null = null
  #originalText = ''
  #currentListId: number | null = null
  #renameController: AbortController | null = null
  #errorTimer: ReturnType<typeof setTimeout> | null = null
  #flashedSpan: HTMLElement | null = null

  constructor(handle: Handle) {
    this.#handle = handle
  }

  [toMixin](): MixInput<HTMLElement> {
    return [hiddenHostStyle, ref<HTMLElement>(this.#bindHost)]
  }

  readonly #bindHost = (_element: HTMLElement, signal: AbortSignal): void => {
    document.addEventListener('click', this.#onDocumentClick, { capture: true, signal })

    // The ref callback's signal is the element lifetime: the mixin ignores a
    // returned cleanup function, so tie teardown to the signal it supplies
    // (guide 05 § "DOM work with ref and queueTask").
    signal.addEventListener('abort', this.#cleanup, { once: true })
  }

  readonly #onDocumentClick = (event: MouseEvent): void => {
    let target = event.target as HTMLElement
    let renameBtn = target.closest('[data-list-rename-btn]') as HTMLElement | null
    if (!renameBtn) return
    event.preventDefault()
    event.stopPropagation()
    let entry = renameBtn.closest('[data-list-id]') as HTMLElement | null
    if (entry) this.#startEditing(entry)
  }

  #clearErrorFlash(): void {
    if (this.#errorTimer !== null) {
      clearTimeout(this.#errorTimer)
      this.#errorTimer = null
    }
    if (this.#flashedSpan) {
      this.#flashedSpan.style.color = ''
      this.#flashedSpan = null
    }
  }

  #flashError(span: HTMLElement): void {
    this.#clearErrorFlash()
    this.#flashedSpan = span
    span.style.color = theme.surface.dangerText
    this.#errorTimer = setTimeout(() => {
      this.#errorTimer = null
      if (this.#flashedSpan !== span) return
      span.style.color = ''
      this.#flashedSpan = null
    }, 2000)
  }

  readonly #cleanup = (): void => {
    this.#clearErrorFlash()
    this.#renameController?.abort()
    // Detach before removing, like cancelEdit(): a removed focused input can
    // fire blur, which must not start another PATCH.
    let input = this.#activeInput
    let span = this.#originalSpan
    this.#activeInput = null
    this.#originalSpan = null
    this.#originalText = ''
    this.#currentListId = null
    this.#renameController = null
    if (input && span) {
      span.style.display = ''
      input.remove()
    }
  }

  #cancelEdit(): void {
    // Detach the refs before removing the input: Chromium fires `blur` when a
    // focused element is removed, which would otherwise re-enter finishEdit()
    // and issue a second PATCH for the same rename.
    let input = this.#activeInput
    let span = this.#originalSpan
    this.#activeInput = null
    this.#originalSpan = null
    this.#originalText = ''
    this.#currentListId = null
    this.#renameController = null
    if (input && span) {
      span.style.display = ''
      input.remove()
    }
  }

  #finishEdit(newDescription: string): void {
    if (!this.#activeInput || !this.#originalSpan || this.#currentListId === null) {
      return
    }
    let trimmed = newDescription.trim()
    if (!trimmed || trimmed === this.#originalText) {
      this.#cancelEdit()
      return
    }

    this.#renameController?.abort()
    this.#renameController = new AbortController()
    let requestSignal = this.#renameController.signal
    let listId = this.#currentListId
    let span = this.#originalSpan

    let csrfToken = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content')
    let headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (csrfToken) headers['X-Csrf-Token'] = csrfToken

    let entryEl = span.closest('[data-list-id]') as HTMLElement | null
    let updatedAt = entryEl?.getAttribute('data-updated-at')
    if (updatedAt) headers['If-Match'] = updatedAt

    fetch(routes.lists.update.href({ id: listId }), {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ title: trimmed }),
      signal: requestSignal,
    })
      .then((response) => {
        if (requestSignal.aborted) return
        this.#cancelEdit()
        if (response.ok) {
          // Reload the frame so the sidebar and the editor both re-render from
          // the server with the new title. Any pending editor edits are flushed
          // by the list's beforeunload beacon.
          this.#handle.frame.reload().catch(() => {})
        } else if (response.status === 409) {
          // Conflict — briefly flash red; #cancelEdit() already closed the editor.
          this.#flashError(span)
        }
      })
      .catch((err) => {
        if (requestSignal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return
        }
        this.#cancelEdit()
        this.#flashError(span)
      })
  }

  #startEditing(entry: HTMLElement): void {
    if (this.#activeInput) return
    this.#clearErrorFlash()
    let nameSpan = entry.querySelector('[data-list-name]') as HTMLElement | null
    if (!nameSpan) return
    let entryId = entry.getAttribute('data-list-id')
    if (!entryId) return

    let parsedId = Number(entryId)
    if (!Number.isFinite(parsedId)) return

    this.#originalSpan = nameSpan
    this.#originalText = nameSpan.textContent || ''
    this.#currentListId = parsedId

    let input = document.createElement('input')
    input.type = 'text'
    input.value = this.#originalText
    input.maxLength = 200
    input.style.cssText = `
      font: inherit;
      color: inherit;
      background: transparent;
      border: none;
      border-bottom: 1px solid;
      padding: 0;
      margin: 0;
      outline: none;
      width: 100%;
    `

    input.addEventListener('keydown', (ke: KeyboardEvent) => {
      if (ke.key === 'Escape') {
        ke.preventDefault()
        this.#cancelEdit()
      } else if (ke.key === 'Enter') {
        ke.preventDefault()
        this.#finishEdit(input.value)
      }
    })

    input.addEventListener('blur', () => {
      this.#finishEdit(input.value)
    })

    nameSpan.style.display = 'none'
    nameSpan.parentNode?.insertBefore(input, nameSpan.nextSibling)
    input.focus()
    input.select()
    this.#activeInput = input
  }
}

export const ListNameEdit = clientEntry(
  import.meta.url + '#ListNameEdit',
  function ListNameEdit(handle: Handle) {
    let controller = new ListNameEditController(handle)

    return () => <div mix={controller} />
  },
)
