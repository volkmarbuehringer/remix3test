import {
  clientEntry,
  css,
  ref,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
} from 'remix/component'

function normalize(value: string): string {
  return value.trim().toLocaleLowerCase('de-DE')
}

function applyFilter(root: HTMLElement, input: HTMLInputElement): void {
  let cards = Array.from(root.querySelectorAll<HTMLElement>('[data-resource-card]'))
  let query = normalize(input.value)
  let visible = 0

  for (let card of cards) {
    let haystack = normalize(card.getAttribute('data-search-text') ?? '')
    let matches = query === '' || haystack.includes(query)
    card.style.display = matches ? '' : 'none'
    if (matches) visible += 1
  }

  let empty = root.querySelector<HTMLElement>('[data-resource-search-empty]')
  if (empty) empty.hidden = visible !== 0

  let count = root.querySelector<HTMLElement>('[data-resource-search-count]')
  if (count) {
    let totalLabel = cards.length === 1 ? 'Ressource' : 'Ressourcen'
    count.textContent =
      query === '' ? `${cards.length} ${totalLabel}` : `${visible} von ${cards.length} Ressourcen`
  }
}

function searchInputFrom(event: Event): HTMLInputElement | null {
  let target = event.target
  if (!(target instanceof HTMLInputElement)) return null
  return target.matches('[data-resource-search]') ? target : null
}

function onSearchInput(event: Event): void {
  let input = searchInputFrom(event)
  if (!input) return
  let root = input.closest<HTMLElement>('[data-resource-search-root]')
  if (root) applyFilter(root, input)
}

function onSearchKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  let input = searchInputFrom(event)
  if (!input || input.value === '') return
  event.preventDefault()
  input.value = ''
  let root = input.closest<HTMLElement>('[data-resource-search-root]')
  if (root) applyFilter(root, input)
}

function applyAllFilters(): void {
  if (typeof document === 'undefined') return
  document.querySelectorAll<HTMLElement>('[data-resource-search-root]').forEach((root) => {
    let input = root.querySelector<HTMLInputElement>('[data-resource-search]')
    if (input) applyFilter(root, input)
  })
}

const hiddenHostStyle = css({ display: 'none' })

/**
 * Stateful controller for the resource-card search enhancer.
 *
 * Constructed once in `ResourceSearchLive` setup and mounted on the hidden
 * host. Document-level listeners are scoped to the host's browser-only `ref`
 * signal, while the per-render filter pass stays queued after commit.
 */
class ResourceSearchLiveController implements Mixable<HTMLElement> {
  readonly #handle: Handle

  constructor(handle: Handle) {
    this.#handle = handle
  }

  [toMixin](): MixInput<HTMLElement> {
    return [hiddenHostStyle, ref<HTMLElement>(this.#bindHost)]
  }

  queueApplyFilters(): void {
    // The card DOM can be replaced without remounting the entry; re-apply the
    // field's current query to the freshly rendered cards after commit.
    this.#handle.queueTask((signal?: AbortSignal) => {
      if (this.#handle.signal.aborted || signal?.aborted) return
      applyAllFilters()
    })
  }

  readonly #bindHost = (_element: HTMLElement, signal: AbortSignal): void => {
    if (typeof document === 'undefined') return
    // Delegated on `document`, because frame navigation replaces the <input>
    // node. The ref signal removes these listeners with the hidden host.
    document.addEventListener('input', onSearchInput, { signal })
    document.addEventListener('keydown', onSearchKeydown, { signal })
  }
}

// Live-filters the resource cards in wizard step 1. The list stays fully
// rendered without JS: filtering only ever hides cards, never reveals hidden
// ones, so the no-script fallback is the unfiltered list.
export const ResourceSearchLive = clientEntry(
  import.meta.url + '#ResourceSearchLive',
  function ResourceSearchLiveEntry(handle: Handle) {
    let controller = new ResourceSearchLiveController(handle)

    return () => {
      controller.queueApplyFilters()
      return <div mix={controller} />
    }
  },
)
