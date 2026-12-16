import { clientEntry, css, ref, toMixin, type MixInput, type Mixable } from 'remix/component'

const TRIGGER_SELECTOR = '[data-row-actions-trigger]'
const CLUSTER_SELECTOR = '[data-row-actions]'
const ROW_OPEN_ATTRIBUTE = 'data-row-actions-open'
/** Presence marker for e2e: listeners only attach after this entry hydrates. */
const READY_ATTRIBUTE = 'data-admin-row-actions-ready'
const hiddenHostStyle = css({ display: 'none' })

type OpenActions = {
  cluster: HTMLElement
  row: HTMLElement
  trigger: HTMLButtonElement
}

/**
 * Stateful persistent-kebab behavior for the shared admin grids.
 *
 * Constructed once in `AdminRowActionsOverlay` setup and passed directly to
 * the hidden host's `mix` prop. Hover/focus reveal remains CSS-only; this
 * controller owns the click/keyboard behavior: the kebab pins the same action
 * cluster open, moves focus into it, closes it on Escape or an outside pointer
 * press, and restores focus to the trigger.
 */
class AdminRowActionsOverlayController implements Mixable<HTMLElement> {
  #open: OpenActions | null = null;

  [toMixin](): MixInput<HTMLElement> {
    return [hiddenHostStyle, ref<HTMLElement>(this.#bindHost)]
  }

  readonly #bindHost = (element: HTMLElement, signal: AbortSignal): void => {
    if (typeof document === 'undefined') return

    document.addEventListener('click', this.#onDocumentClick, { signal })
    document.addEventListener('pointerdown', this.#onDocumentPointerDown, { signal })
    document.addEventListener('keydown', this.#onDocumentKeyDown, { signal })
    signal.addEventListener('abort', this.#onHostAbort, { once: true })

    // Tests must not click the server-rendered trigger in the hydration gap,
    // or the click is a silent no-op.
    element.setAttribute(READY_ATTRIBUTE, 'true')
  }

  readonly #onHostAbort = (): void => {
    this.#close(false)
  }

  readonly #onDocumentClick = (event: MouseEvent): void => {
    let target = event.target
    if (!(target instanceof Element)) return
    let trigger = target.closest<HTMLButtonElement>(TRIGGER_SELECTOR)
    if (!trigger) return

    event.preventDefault()
    if (this.#open?.trigger === trigger) {
      this.#close(true)
      return
    }
    this.#openActions(trigger)
  }

  readonly #onDocumentPointerDown = (event: PointerEvent): void => {
    if (!this.#open) return
    let target = event.target
    if (target instanceof Element && this.#open.row.contains(target)) return
    this.#close(false)
  }

  readonly #onDocumentKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !this.#open) return
    event.preventDefault()
    this.#close(true)
  }

  #close(restoreFocus: boolean): void {
    let current = this.#open
    if (!current) return
    this.#open = null
    current.row.removeAttribute(ROW_OPEN_ATTRIBUTE)
    current.trigger.setAttribute('aria-expanded', 'false')
    if (restoreFocus && current.trigger.isConnected) current.trigger.focus()
  }

  #isFocusable(candidate: HTMLElement): boolean {
    if (candidate.hasAttribute('disabled') || candidate.tabIndex < 0) return false
    let style = getComputedStyle(candidate)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }

  #openActions(trigger: HTMLButtonElement): void {
    this.#close(false)
    let row = trigger.closest<HTMLElement>('[data-row-id], tr')
    let cluster = row?.querySelector<HTMLElement>(CLUSTER_SELECTOR)
    if (!row || !cluster) return

    this.#open = { cluster, row, trigger }
    row.setAttribute(ROW_OPEN_ATTRIBUTE, '')
    trigger.setAttribute('aria-expanded', 'true')
    // Keyboard activation should land on the first real action, not make the
    // user tab through the row again.
    let firstAction = [...cluster.querySelectorAll<HTMLElement>('a[href], button')].find(
      (candidate) => this.#isFocusable(candidate),
    )
    firstAction?.focus()
  }
}

/**
 * Persistent-kebab controller for the shared admin grids.
 *
 * Hover/focus reveal is CSS-only. This entry adds the click/keyboard behavior:
 * the kebab pins the same action cluster open, moves focus into it, closes it on
 * Escape or an outside pointer press, and restores focus to the trigger.
 */
export const AdminRowActionsOverlay = clientEntry(
  import.meta.url + '#AdminRowActionsOverlay',
  function AdminRowActionsOverlay() {
    let controller = new AdminRowActionsOverlayController()

    return () => <div mix={controller} />
  },
)
