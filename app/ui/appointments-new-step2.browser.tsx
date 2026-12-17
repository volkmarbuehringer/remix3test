import {
  clientEntry,
  css,
  ref,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
} from 'remix/component'
import { formatSlotRangeDE } from '../utils/date-utils.ts'

function syncSelection(form: HTMLFormElement): void {
  let confirm = form.querySelector('[data-wizard-confirm]') as HTMLElement | null
  let submit = form.querySelector('[data-wizard-submit]') as HTMLButtonElement | null
  let checked = form.querySelector<HTMLInputElement>('input[name="day_start"]:checked')
  if (submit) submit.disabled = !checked
  if (confirm) {
    if (checked?.value) {
      let [dayMsRaw, minRaw] = checked.value.split(':')
      let dayMs = Number(dayMsRaw)
      let min = Number(minRaw)
      if (Number.isFinite(dayMs) && Number.isFinite(min)) {
        confirm.textContent = formatSlotRangeDE(dayMs, min)
      } else {
        confirm.textContent = 'Bitte wählen Sie eine Uhrzeit (60 Minuten).'
      }
    } else {
      confirm.textContent = 'Bitte wählen Sie eine Uhrzeit (60 Minuten).'
    }
  }
}

// A delegated document-level listener, because the wizard form is re-rendered
// in place on frame navigation, which can replace the form node; a listener
// bound to the old node would be dropped with it. Scheduled after the client
// commit and scoped to `handle.signal` so a frame swap removes the old entry's
// listener before the replacement entry installs its own (guide 05 §"DOM
// references, global events, and cleanup").
function syncCurrentSelection(): void {
  let form = document.querySelector('[data-wizard-form]')
  if (form instanceof HTMLFormElement) syncSelection(form)
}

const hiddenHostStyle = css({ display: 'none' })

/**
 * Stateful controller for the wizard step-2 slot feedback enhancer.
 *
 * Constructed once in `AppointmentsNewStep2Live` setup and mounted on the
 * hidden host. The delegated change listener is scoped to the host's
 * browser-only `ref` signal; the post-render sync stays queued after commit.
 */
class AppointmentsNewStep2LiveController implements Mixable<HTMLElement> {
  readonly #handle: Handle

  constructor(handle: Handle) {
    this.#handle = handle
  }

  [toMixin](): MixInput<HTMLElement> {
    return [hiddenHostStyle, ref<HTMLElement>(this.#bindHost)]
  }

  queueSync(): void {
    // The frame DOM survives reconciliation, so re-sync on every render rather
    // than only on first mount — otherwise a post-swap validation error leaves
    // the submit button enabled with no time selected.
    this.#handle.queueTask((signal?: AbortSignal) => {
      if (this.#handle.signal.aborted || signal?.aborted) return
      syncCurrentSelection()
    })
  }

  readonly #bindHost = (_element: HTMLElement, signal: AbortSignal): void => {
    if (typeof document === 'undefined') return
    document.addEventListener('change', this.#onChange, { signal })
  }

  readonly #onChange = (event: Event): void => {
    let target = event.target
    if (!(target instanceof HTMLElement)) return
    let form = target.closest('[data-wizard-form]')
    if (form instanceof HTMLFormElement) syncSelection(form)
  }
}

export const AppointmentsNewStep2Live = clientEntry(
  import.meta.url + '#AppointmentsNewStep2Live',
  function AppointmentsNewStep2LiveEntry(handle: Handle) {
    let controller = new AppointmentsNewStep2LiveController(handle)

    return () => {
      controller.queueSync()
      return <div mix={controller} />
    }
  },
)
