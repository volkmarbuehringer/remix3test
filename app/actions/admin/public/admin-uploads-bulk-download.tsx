import {
  clientEntry,
  css,
  ref,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
} from 'remix/component'
import {
  ensureSelectionScope,
  isSelected,
  selectIds,
  deselectIds,
  selectedIds,
  selectedCount,
} from '../../../utils/upload-selection.ts'

const hiddenHostStyle = css({ display: 'none' })

/**
 * Stateful controller for the uploads multirow download form.
 *
 * Constructed once in `UploadBulkDownload` setup and passed directly to the
 * hidden host's `mix` prop. Owns the rebindable attachment controller, shared
 * selection synchronization, hidden id injection, and frame reload wiring.
 */
class UploadBulkDownloadController implements Mixable<HTMLElement> {
  readonly #handle: Handle
  #attachment: AbortController | null = null
  #frameReloadRegistered = false

  constructor(handle: Handle) {
    this.#handle = handle
    this.#handle.signal.addEventListener('abort', this.#abortAttachment, { once: true })
  }

  [toMixin](): MixInput<HTMLElement> {
    return [hiddenHostStyle, ref<HTMLElement>(this.#bindHost)]
  }

  listenForFrameReloads(): void {
    // Schedule browser-only setup after the client commit (guide 05
    // §"DOM references, global events, and cleanup"): setup also runs during
    // SSR, and the queued task is a no-op there. Register once per entry so a
    // re-inserted hidden host cannot stack reload listeners.
    this.#handle.queueTask(() => {
      if (this.#handle.signal.aborted || this.#frameReloadRegistered) return
      this.#frameReloadRegistered = true
      this.#handle.frame.addEventListener('reloadComplete', this.#onReloadComplete, {
        signal: this.#handle.signal,
      })
    })
  }

  readonly #bindHost = (_element: HTMLElement, signal: AbortSignal): void => {
    if (typeof document === 'undefined') return
    signal.addEventListener('abort', this.#abortAttachment, { once: true })
    this.#init()
  }

  readonly #onReloadComplete = (): void => {
    this.#init()
  }

  readonly #abortAttachment = (): void => {
    this.#attachment?.abort()
    this.#attachment = null
  }

  readonly #init = (): void => {
    let form = document.querySelector<HTMLFormElement>('[data-bulk-download-form]')
    let table = document.querySelector<HTMLElement>('[data-uploads-table]')
    if (!form || !table) return
    let selectAll = table.querySelector<HTMLInputElement>('input[data-select-all]')
    let submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')
    if (!submit) return

    // Query before aborting: a transient init must not tear down a live
    // attachment without replacing it (see UploadBulkDelete).
    this.#attachment?.abort()
    let ac = new AbortController()
    this.#attachment = ac

    ensureSelectionScope(table.getAttribute('data-selection-scope') ?? '')

    function rowCheckboxes(): HTMLInputElement[] {
      return Array.from(table!.querySelectorAll<HTMLInputElement>('input[name="ids"]'))
    }

    function update() {
      submit!.disabled = selectedCount() === 0
    }

    function onSelectAllChange() {
      let checked = selectAll?.checked ?? false
      let visibleIds = rowCheckboxes().map((cb) => Number(cb.value))
      if (checked) selectIds(visibleIds)
      else deselectIds(visibleIds)
      update()
    }

    function onRowChange(changeEvent: Event) {
      let cb = changeEvent.target as HTMLInputElement
      let id = Number(cb.value)
      if (cb.checked) selectIds([id])
      else deselectIds([id])
      update()
    }

    function onSubmit() {
      // Drop hidden inputs injected by a previous submit, then copy every
      // selected id (across pages) into this form so the native
      // submission carries them.
      form!.querySelectorAll('input[data-bulk-download-id]').forEach((el) => el.remove())
      for (let id of selectedIds()) {
        let hidden = document.createElement('input')
        hidden.type = 'hidden'
        hidden.name = 'ids'
        hidden.value = String(id)
        hidden.dataset.bulkDownloadId = 'true'
        form!.appendChild(hidden)
      }
    }

    // Reflect the store onto the visible checkboxes (restores selection
    // after a page change) without overwriting idempotent store state.
    for (let cb of rowCheckboxes()) {
      cb.checked = isSelected(Number(cb.value))
      cb.addEventListener('change', onRowChange, { signal: ac.signal })
    }
    selectAll?.addEventListener('change', onSelectAllChange, { signal: ac.signal })
    form.addEventListener('submit', onSubmit, { signal: ac.signal })
    update()

    // Hydration signal for e2e: the clientEntry attaches listeners
    // asynchronously after the table renders, so tests wait for this
    // attribute before interacting to avoid a hydration race.
    form.dataset.bulkDownloadReady = 'true'
  }
}

/**
 * ClientEntry that wires the uploads multirow download form (`data-bulk-download-form`):
 *
 * - the submit button is disabled when nothing is selected and enabled as soon as
 *   a row checkbox is checked,
 * - selection is kept in the shared, id-based store (`upload-selection.ts`) so it
 *   survives page changes, and on submit every selected id (across pages) is
 *   copied into the form as hidden inputs, because the row checkboxes are
 *   associated to the bulk-delete form (via the HTML `form` attribute) and would
 *   otherwise not be submitted with this form.
 *
 * The form carries `data-rmx-document`, so the browser performs a native document
 * navigation and the ZIP attachment response is downloaded instead of being
 * swallowed by the frame runtime. The store updates in this clientEntry are
 * idempotent with the bulk-delete clientEntry (which shares the same store), so
 * the two can wire the same checkboxes independently.
 *
 * Listener lifetime mirrors `UploadBulkDelete`: `init()` resolves the current
 * form/table on every frame `reloadComplete` (aborting the previous attachment),
 * because the hidden host node and its `ref` are not guaranteed to re-run after a
 * Frame DOM replacement.
 */
export const UploadBulkDownload = clientEntry(
  import.meta.url + '#UploadBulkDownload',
  function UploadBulkDownload(handle: Handle) {
    let controller = new UploadBulkDownloadController(handle)
    controller.listenForFrameReloads()

    return () => <div mix={controller} />
  },
)
