import {
  clientEntry,
  css,
  ref,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
} from 'remix/component'
import { validateUploadFiles, formatBytes } from '../../../utils/upload-validation.ts'
import { theme } from '../../../ui/theme/theme.ts'

// Inline-style objects. remix/component `css()` mixins cannot be applied to elements
// created at runtime (no frame render handle), so the dynamically-rendered
// pending-file chips use plain styles instead. The typed `theme` tokens already
// carry their `var()` wrapper, so assign them directly: wrapping them again
// yields a doubly-wrapped reference, which the CSS parser drops and leaves the
// chips unstyled.
const chipStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px',
  padding: '0.2rem 0.5rem',
  fontSize: theme.fontSize.xs,
  background: theme.surface.lvl3,
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.full,
  whiteSpace: 'nowrap',
} as const

const chipNameStyle = {
  maxWidth: '220px',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
} as const

const chipSizeStyle = {
  color: theme.colors.text.muted,
} as const

const chipRemoveStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '16px',
  height: '16px',
  padding: 0,
  border: 'none',
  borderRadius: theme.radius.full,
  background: 'transparent',
  color: theme.colors.text.muted,
  cursor: 'pointer',
  fontWeight: theme.fontWeight.bold,
  lineHeight: theme.lineHeight.none,
} as const

const hiddenHostStyle = css({ display: 'none' })

// Not-yet-submitted file selection, kept at module scope so it survives a Frame
// DOM replacement. A frame reload (upload response, SSE invalidate, sort/filter)
// replaces the `<input type="file">`, and the browser's selected files — bound to
// the replaced node — are lost, which left "Hochladen" disabled after a second
// trial. `onSubmit` clears this so an uploaded batch is never re-applied.
let pendingFiles: File[] = []

/**
 * Stateful upload-dropzone controller.
 *
 * Constructed once in `UploadDropzone` setup and passed directly to the hidden
 * host's `mix` prop. The rebindable attachment controller, per-attachment
 * in-flight state, and frame reload wiring are owned here; browser-only work
 * runs from the ref callback or the frame event handler.
 */
class UploadDropzoneController implements Mixable<HTMLElement> {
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
    // §"DOM work with ref and queueTask"): setup also runs during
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

    // Safety net: if a file selection lands while this entry is not attached
    // to the current form (e.g. the hidden host node was reused across a frame
    // update, so `ref` did not fire), re-init. `init()` resolves the live form
    // and refreshes the submit state from `input.files`, so selecting files
    // can never leave "Hochladen" disabled. Scoped to the upload input so
    // unrelated change events elsewhere on the page are ignored.
    document.addEventListener('change', this.#onDocumentChange, { signal })

    this.#init()
  }

  readonly #onDocumentChange = (event: Event): void => {
    let target = event.target
    if (target instanceof HTMLInputElement && target.matches('[data-file-input]')) this.#init()
  }

  readonly #onReloadComplete = (): void => {
    this.#init()
  }

  readonly #abortAttachment = (): void => {
    this.#attachment?.abort()
    this.#attachment = null
  }

  readonly #init = (): void => {
    let form = document.querySelector<HTMLFormElement>('[data-upload-form]')
    if (!form) return
    let input = form.querySelector<HTMLInputElement>('[data-file-input]')
    let dropzone = form.querySelector<HTMLElement>('[data-dropzone]')
    let list = form.querySelector<HTMLUListElement>('[data-pending-list]')
    let summary = form.querySelector<HTMLElement>('[data-pending-summary]')
    let summaryText = form.querySelector<HTMLElement>('[data-pending-summary-text]')
    let clearAll = form.querySelector<HTMLButtonElement>('[data-pending-clear]')
    let validation = form.querySelector<HTMLElement>('[data-upload-validation]')
    let submit = form.querySelector<HTMLButtonElement>('[data-upload-submit]')
    if (!input || !dropzone || !list || !validation || !submit) return

    // Query before aborting: a transient init (the hidden host is inserted
    // before the server-rendered form, or a mid-replacement frame) must not
    // tear down the live listeners without replacing them — that left the
    // submit stuck disabled after selecting files.
    this.#attachment?.abort()
    let ac = new AbortController()
    this.#attachment = ac
    // In-flight state is per-init so a frame reload always clears a stuck
    // "Hochladen …" flag from the previous form.
    let uploading = false
    let submitDisableTimer: ReturnType<typeof setTimeout> | undefined
    ac.signal.addEventListener(
      'abort',
      () => {
        if (submitDisableTimer === undefined) return
        clearTimeout(submitDisableTimer)
        submitDisableTimer = undefined
      },
      { once: true },
    )

    function selectedFiles(): File[] {
      return Array.from(input!.files ?? [])
    }

    function fileKey(file: File): string {
      return `${file.name}:${file.size}:${file.lastModified}`
    }

    function setBusy(busy: boolean) {
      uploading = busy
      if (busy) form!.dataset.uploading = 'true'
      else delete form!.dataset.uploading
      dropzone!.toggleAttribute('data-disabled', busy)
      submit!.setAttribute('aria-busy', String(busy))
      let idle = submit!.querySelector('[data-upload-idle]')
      let busyEl = submit!.querySelector('[data-upload-busy]')
      if (idle) idle.toggleAttribute('hidden', busy)
      if (busyEl) busyEl.toggleAttribute('hidden', !busy)
      if (submitDisableTimer !== undefined) {
        clearTimeout(submitDisableTimer)
        submitDisableTimer = undefined
      }
      if (busy) {
        // Defer the disable until after the submit event has fully
        // propagated, so the Frame runtime reads the submitter while it is
        // still enabled (independent of listener registration order). The
        // button stays disabled until the frame re-renders the form. Clear the
        // timer when this attachment is replaced/disposed (guide 14 §"Cancel
        // browser work with component signals").
        submitDisableTimer = setTimeout(() => {
          submitDisableTimer = undefined
          if (ac.signal.aborted || !submit!.isConnected) return
          submit!.disabled = true
        }, 0)
      } else {
        submit!.disabled = false
      }
    }

    function syncSubmitState(files: File[]) {
      let error = validateUploadFiles(
        files.map((f) => ({ name: f.name, type: f.type, size: f.size })),
      )
      if (error) {
        validation!.textContent = error
        validation!.removeAttribute('hidden')
      } else {
        validation!.textContent = ''
        validation!.setAttribute('hidden', '')
      }
      // Enable the submit button only when a valid batch is selected and an
      // upload is not already in flight.
      return files.length > 0 && error == null && !uploading
    }

    function renderPending() {
      let files = selectedFiles()
      // Build the chip list from DOM nodes below; clear without an HTML sink.
      list!.replaceChildren()
      if (files.length === 0) {
        list!.setAttribute('hidden', '')
      } else {
        list!.removeAttribute('hidden')
      }

      // Batch summary above the chips: count plus total size is the fastest
      // way to confirm what is about to be uploaded, especially on a phone
      // where only a few chips fit in view.
      if (summary && summaryText) {
        if (files.length === 0) {
          summary.setAttribute('hidden', '')
          summaryText.textContent = ''
        } else {
          summary.removeAttribute('hidden')
          let totalBytes = files.reduce((sum, file) => sum + file.size, 0)
          summaryText.textContent =
            files.length === 1
              ? `1 Datei ausgewählt (${formatBytes(totalBytes)})`
              : `${files.length} Dateien ausgewählt (${formatBytes(totalBytes)})`
        }
      }

      for (let [i, file] of files.entries()) {
        let li = document.createElement('li')
        Object.assign(li.style, chipStyle)
        li.setAttribute('data-pending-file', String(file.size))

        let name = document.createElement('span')
        Object.assign(name.style, chipNameStyle)
        name.textContent = file.name
        li.appendChild(name)

        let size = document.createElement('span')
        Object.assign(size.style, chipSizeStyle)
        size.textContent = formatBytes(file.size)
        li.appendChild(size)

        let remove = document.createElement('button')
        remove.type = 'button'
        Object.assign(remove.style, chipRemoveStyle)
        remove.setAttribute('aria-label', `${file.name} entfernen`)
        remove.textContent = '×'
        remove.addEventListener('click', () => removeFile(i), { signal: ac.signal })
        li.appendChild(remove)

        list!.appendChild(li)
      }

      submit!.disabled = !syncSubmitState(files)
      pendingFiles = files
    }

    function setInputFiles(files: File[]) {
      let dt = new DataTransfer()
      for (let file of files) dt.items.add(file)
      input!.files = dt.files
    }

    function removeFile(index: number) {
      let files = selectedFiles()
      if (index >= files.length) return
      files.splice(index, 1)
      setInputFiles(files)
      renderPending()
      // The remove button that had focus is gone; keep keyboard navigation in
      // the chip list (next chip, previous chip, or the file input).
      let buttons = list!.querySelectorAll<HTMLButtonElement>('button')
      let next = buttons[Math.min(index, buttons.length - 1)]
      if (next) next.focus()
      else input!.focus()
    }

    function addFiles(incoming: FileList) {
      let current = Array.from(selectedFiles())
      let keys = new Set(current.map(fileKey))
      for (let file of Array.from(incoming)) {
        if (!keys.has(fileKey(file))) {
          current.push(file)
          keys.add(fileKey(file))
        }
      }
      setInputFiles(current)
      renderPending()
    }

    function onChange() {
      renderPending()
    }

    function onSubmit(event: Event) {
      let files = selectedFiles()

      if (files.length === 0) {
        validation!.textContent = 'Keine Dateien ausgewählt.'
        validation!.removeAttribute('hidden')
        event.preventDefault()
        return
      }

      let error = validateUploadFiles(
        files.map((f) => ({ name: f.name, type: f.type, size: f.size })),
      )
      if (error) {
        validation!.textContent = error
        validation!.removeAttribute('hidden')
        event.preventDefault()
        return
      }

      // Double-submit guard: the Frame runtime handles the first valid
      // submission; any further submit while it is in flight is blocked.
      if (uploading) {
        event.preventDefault()
        return
      }
      // This batch is being uploaded, so the post-upload init must not restore
      // it (see `pendingFiles`).
      pendingFiles = []
      setBusy(true)
    }

    function onDragOver(event: Event) {
      event.preventDefault()
      dropzone!.dataset.dragover = 'true'
    }

    function onDragLeave(event: Event) {
      event.preventDefault()
      delete dropzone!.dataset.dragover
    }

    function onDrop(event: Event) {
      event.preventDefault()
      delete dropzone!.dataset.dragover
      let data = (event as DragEvent).dataTransfer
      if (data && data.files.length > 0) addFiles(data.files)
    }

    // The dashed box already shows `cursor: pointer`, so clicking anywhere
    // in it should open the picker like the label does. Clicks routed
    // through the label (or the input itself) are left to the native
    // behaviour, otherwise the picker would open twice.
    function onDropzoneClick(event: Event) {
      let target = event.target as HTMLElement | null
      if (target && (target.closest('label') || target === input)) return
      event.preventDefault()
      input!.click()
    }

    // Drops outside the dropzone fall through to the browser, which would
    // navigate away and open the file. Cancel those and say where the file
    // should go instead.
    //
    // Only drags that actually carry files are cancelled: cancelling
    // `dragover` is what marks an element as a valid drop target, so
    // doing it for every drag would also swallow unrelated native drops
    // (e.g. dragging selected text into the search field).
    function carriesFiles(event: DragEvent): boolean {
      return Array.from(event.dataTransfer?.types ?? []).includes('Files')
    }

    function onDocumentDragOver(event: DragEvent) {
      if (carriesFiles(event)) event.preventDefault()
    }

    function onDocumentDrop(event: DragEvent) {
      if (!carriesFiles(event)) return
      event.preventDefault()
      let target = event.target as Node | null
      if (target && dropzone!.contains(target)) return
      validation!.textContent = 'Bitte Dateien in das Feld oben ziehen.'
      validation!.removeAttribute('hidden')
    }

    function onClearAll() {
      setInputFiles([])
      renderPending()
      // The summary (and its focused button) is hidden after clearing; move
      // focus to the now-empty file input so the next Tab continues here.
      input!.focus()
    }

    input.addEventListener('change', onChange, { signal: ac.signal })
    clearAll?.addEventListener('click', onClearAll, { signal: ac.signal })
    dropzone.addEventListener('dragover', onDragOver, { signal: ac.signal })
    dropzone.addEventListener('dragenter', onDragOver, { signal: ac.signal })
    dropzone.addEventListener('dragleave', onDragLeave, { signal: ac.signal })
    dropzone.addEventListener('drop', onDrop, { signal: ac.signal })
    dropzone.addEventListener('click', onDropzoneClick, { signal: ac.signal })
    document.addEventListener('dragover', onDocumentDragOver, { signal: ac.signal })
    document.addEventListener('drop', onDocumentDrop, { signal: ac.signal })
    form.addEventListener('submit', onSubmit, { signal: ac.signal })

    // Restore a selection lost to a Frame DOM replacement so the submit button
    // is not left disabled with the user's files gone. An uploaded batch was
    // cleared in onSubmit, so it is never restored.
    if ((input.files?.length ?? 0) === 0 && pendingFiles.length > 0) {
      setInputFiles(pendingFiles)
    }

    renderPending()

    // Hydration signal for e2e: the clientEntry attaches listeners
    // asynchronously after the form renders, so tests wait for this
    // attribute before interacting to avoid a hydration race.
    form.dataset.dropzoneReady = 'true'
  }
}

/**
 * ClientEntry that enhances the uploads upload form (`[data-upload-form]`):
 *
 * - turns the dropzone into a drag-and-drop target that adds dropped files to the
 *   hidden file input,
 * - makes the whole dashed box open the file picker (it already renders with
 *   `cursor: pointer`), not just the label,
 * - swallows drops landing anywhere else on the page, so the browser does not
 *   navigate away to open the dropped file,
 * - renders a pending-file chip list (name, size, remove) below the dropzone,
 * - validates the batch client-side (type, count, per-file size) so invalid files
 *   fail fast instead of after a full multipart round-trip,
 * - blocks the submit until a valid file is selected and shows an in-flight
 *   "Hochladen…" state with a double-submit guard.
 *
 * The real `<input type="file" name="file" multiple>` stays server-rendered, so
 * the native/Frame submission path, CSRF and server-side validation are
 * unchanged — this entry only adds the UI layer on top. `required` is left off
 * the input and the empty-selection case is handled here (and, as a no-JS
 * fallback, by the server's "Upload fehlgeschlagen" banner).
 *
 * Listener lifetime: a Frame navigation replaces the server-rendered form, but
 * the entry's hidden host node can be reused (so `ref` does not fire). `init()`
 * re-resolves the current form on every frame `reloadComplete` and aborts the
 * previous attachment, which also resets the in-flight `uploading` state — a
 * stale in-flight flag would otherwise keep "Hochladen" disabled after a frame
 * update that reused the DOM.
 */
export const UploadDropzone = clientEntry(
  import.meta.url + '#UploadDropzone',
  function UploadDropzone(handle: Handle) {
    let controller = new UploadDropzoneController(handle)
    controller.listenForFrameReloads()

    return () => <div mix={controller} />
  },
)
