import { clientEntry, type Handle } from 'remix/component'

const SELECT = 'select[data-page-size-select]'
const CUSTOM = 'input[data-page-size-custom]'

/**
 * Keeps the free-form page-size input in step with the preset select.
 *
 * Selecting a preset only changes `pageSize`; without this entry the custom
 * input stays empty, and an empty number input starts at `min` when
 * ArrowUp/ArrowDown is pressed (verified in Chromium and Firefox), not at the
 * selected value. Mirror the select on `change`, and prefill an empty custom
 * input on focus so fine-tuning starts from the current preset.
 *
 * Empty still means "use the select": a non-empty custom value survives focus,
 * but changing the select is an explicit coarse choice and overwrites it.
 */
export const PageSizeSelectSync = clientEntry(
  import.meta.url + '#PageSizeSelectSync',
  function PageSizeSelectSyncEntry(handle: Handle) {
    /** Last server-rendered page size per control form, to detect a PRG reset. */
    let serverPageSizes = new Map<HTMLFormElement, string | null>()

    function syncFromServer(): void {
      if (typeof document === 'undefined') return
      for (let form of Array.from(
        document.querySelectorAll<HTMLFormElement>('form[data-current-page-size]'),
      )) {
        let next = form.getAttribute('data-current-page-size')
        if (next == null) continue
        let previous = serverPageSizes.get(form)
        serverPageSizes.set(form, next)

        let select = form.querySelector<HTMLSelectElement>(SELECT)
        if (select && select.value !== next) select.value = next

        let custom = form.querySelector<HTMLInputElement>(CUSTOM)
        // The server renders the custom input empty; clear a stale typed value
        // when a save/reset changed the server page size (the select now
        // reflects the saved value, so custom must not override it on the next
        // submit). An unrelated reload while the user is typing keeps it.
        if (custom && previous != null && previous !== next && custom.value !== '') {
          custom.value = ''
          custom.dispatchEvent(new Event('input', { bubbles: true }))
        }
      }
    }

    handle.queueTask(() => {
      if (handle.signal.aborted) return
      document.addEventListener(
        'change',
        (event) => {
          let target = event.target
          if (!(target instanceof HTMLSelectElement)) return
          if (!target.matches(SELECT)) return

          let input = target.closest('form')?.querySelector<HTMLInputElement>(CUSTOM)
          if (!input || input.value === target.value) return
          input.value = target.value
          input.dispatchEvent(new Event('input', { bubbles: true }))
        },
        { signal: handle.signal },
      )

      document.addEventListener(
        'focusin',
        (event) => {
          let target = event.target
          if (!(target instanceof HTMLInputElement)) return
          if (!target.matches(CUSTOM)) return
          if (target.value !== '') return

          let select = target.closest('form')?.querySelector<HTMLSelectElement>(SELECT)
          if (!select) return
          target.value = select.value
          target.dispatchEvent(new Event('input', { bubbles: true }))
        },
        { signal: handle.signal },
      )

      handle.frame?.addEventListener('reloadComplete', syncFromServer, {
        signal: handle.signal,
      })
      syncFromServer()

      // Hydration marker for e2e: a select before this listener attaches is a
      // silent no-op, so tests wait for the marker instead of retrying clicks.
      for (let select of Array.from(document.querySelectorAll<HTMLSelectElement>(SELECT))) {
        select.setAttribute('data-page-size-sync-ready', 'true')
      }
    })

    return () => null
  },
)
