import { clientEntry, type Handle } from 'remix/component'

/** Server-rendered filter state mirrored into the form after a frame swap. */
interface Report1FilterState {
  year: number
  month: number
  selectedUserId: number | null
  filter: string
  sortColumn: string
  sortDirection: 'asc' | 'desc'
}

function readReport1State(form: HTMLFormElement): Report1FilterState | undefined {
  let raw = form.getAttribute('data-report1-state')
  if (!raw) return undefined
  try {
    let parsed = JSON.parse(raw) as unknown
    if (typeof parsed !== 'object' || parsed === null) return undefined
    let state = parsed as Partial<Report1FilterState>
    if (
      typeof state.year !== 'number' ||
      typeof state.month !== 'number' ||
      typeof state.filter !== 'string' ||
      typeof state.sortColumn !== 'string' ||
      (state.sortDirection !== 'asc' && state.sortDirection !== 'desc')
    ) {
      return undefined
    }
    return {
      year: state.year,
      month: state.month,
      selectedUserId:
        typeof state.selectedUserId === 'number' && Number.isSafeInteger(state.selectedUserId)
          ? state.selectedUserId
          : null,
      filter: state.filter,
      sortColumn: state.sortColumn,
      sortDirection: state.sortDirection,
    }
  } catch {
    return undefined
  }
}

function setControlValue(form: HTMLFormElement, name: string, value: string): void {
  let control = form.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`)
  if (control && control.value !== value) control.value = value
}

/**
 * Re-apply the server's filter state to the controls after a frame navigation.
 * The runtime reconciles reused `<select>`/`<input>` nodes in place and
 * preserves their live values, so a link-driven URL change (reset, sort link,
 * Back/Forward) would otherwise leave the previous filter displayed.
 */
function syncReport1ControlsFromServer(): void {
  if (typeof document === 'undefined') return
  let form = document.querySelector<HTMLFormElement>('form[data-report1-filters]')
  if (!form) return
  let state = readReport1State(form)
  if (!state) return

  // The year option list is built from the server-rendered state, so keep the
  // value even if an old model did not know about it.
  setControlValue(form, 'year', String(state.year))
  setControlValue(form, 'month', String(state.month))
  setControlValue(
    form,
    'user_id',
    state.selectedUserId === null ? '' : String(state.selectedUserId),
  )
  setControlValue(form, 'filter', state.filter)
  setControlValue(form, 'sort', state.sortColumn)
  setControlValue(form, 'order', state.sortDirection)
}

/**
 * Progressive enhancement for the Monatsauswertung filter bar.
 *
 * The year/month/user controls are plain GET-form selects. Without this entry an
 * admin has to change a control and then press "Auswertung erstellen"; with it,
 * changing any select immediately re-runs the report. The entry renders nothing:
 * it attaches one delegated `change` listener on the document, scoped to the form
 * marked `data-report1-filters`. The submit button stays in the form so the no-JS
 * path still works.
 *
 * Registration follows the vendor guidance for listeners outside the rendered
 * tree (`remix/guides/05-interactivity.md`): schedule the browser-only setup
 * after the client commit, and pass `handle.signal` so the listener is removed
 * when the component disconnects instead of stacking up on soft navigations.
 */
export const Report1FilterAutoSubmit = clientEntry(
  import.meta.url + '#Report1FilterAutoSubmit',
  function Report1FilterAutoSubmit(handle: Handle) {
    handle.queueTask(() => {
      if (handle.signal.aborted) return
      document.addEventListener(
        'change',
        (event) => {
          let target = event.target as HTMLElement | null
          let select = target?.closest('select')
          if (!select) return

          let form = select.closest('form[data-report1-filters]') as HTMLFormElement | null
          form?.requestSubmit()
        },
        { signal: handle.signal },
      )
      // The entry stays mounted while the page frame reconciles its fragment
      // (a select submit is a GET navigation), so refresh the controls' live
      // values from the incoming server state after each settled reload.
      handle.frame?.addEventListener('reloadComplete', syncReport1ControlsFromServer, {
        signal: handle.signal,
      })
    })

    return () => null
  },
)
