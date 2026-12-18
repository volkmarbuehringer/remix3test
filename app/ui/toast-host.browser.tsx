import {
  clientEntry,
  css,
  ref,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
} from 'remix/component'

import { theme } from './theme/theme.ts'
import { OverlayPortal } from './overlay-root.tsx'
import { TOAST_EVENT, type ToastRequest, type ToastTone } from './toast.ts'
import { motion } from './theme/motion.ts'

const TOAST_DURATION = 3500
const TOAST_FADE_DURATION = 300
/** Keep only the newest messages; older ones are dropped without a fade. */
const MAX_TOASTS = 3

interface ToastItem extends ToastRequest {
  id: number
  visible: boolean
  leaving: boolean
  displayTimer: ReturnType<typeof setTimeout> | null
  exitTimer: ReturnType<typeof setTimeout> | null
  entranceFrame: number | null
}

/**
 * Stateful toast stack and document-event wiring.
 *
 * Constructed once in `ToastHost` setup and passed directly to the hidden host
 * as a `Mixable<HTMLElement>`. Per-toast timers/RAF work is owned here; all DOM
 * access stays behind the browser-only `ref` descriptor or inside event and
 * timer callbacks.
 */
class ToastHostController implements Mixable<HTMLElement> {
  readonly #handle: Handle
  #toasts: ToastItem[] = []
  #nextId = 0

  constructor(handle: Handle) {
    this.#handle = handle
    this.#handle.signal.addEventListener('abort', () => this.#clearAll(), { once: true })
  }

  get toasts(): readonly ToastItem[] {
    return this.#toasts
  }

  [toMixin](): MixInput<HTMLElement> {
    return [hostMarkerStyle, ref<HTMLElement>(this.#bindHost)]
  }

  #isLive(toast: ToastItem): boolean {
    return this.#toasts.includes(toast)
  }

  /** Clear only this toast's scheduled work, never another toast's. */
  #clearScheduled(toast: ToastItem): void {
    if (toast.displayTimer !== null) {
      clearTimeout(toast.displayTimer)
      toast.displayTimer = null
    }
    if (toast.exitTimer !== null) {
      clearTimeout(toast.exitTimer)
      toast.exitTimer = null
    }
    if (toast.entranceFrame !== null) {
      cancelAnimationFrame(toast.entranceFrame)
      toast.entranceFrame = null
    }
  }

  #dropToast(toast: ToastItem): void {
    this.#clearScheduled(toast)
    this.#toasts = this.#toasts.filter((item) => item.id !== toast.id)
  }

  #startExit(toast: ToastItem): void {
    if (toast.leaving || !this.#isLive(toast)) return
    toast.leaving = true
    void this.#handle.update()
    toast.exitTimer = setTimeout(() => {
      toast.exitTimer = null
      if (!this.#isLive(toast)) return
      this.#toasts = this.#toasts.filter((item) => item.id !== toast.id)
      void this.#handle.update()
    }, TOAST_FADE_DURATION)
  }

  #clearAll(): void {
    for (let toast of this.#toasts) this.#clearScheduled(toast)
    this.#toasts = []
  }

  readonly #bindHost = (element: HTMLElement, signal: AbortSignal): void => {
    if (typeof document === 'undefined') return
    document.addEventListener(TOAST_EVENT, this.#onToast, { signal })
    element.setAttribute('data-toast-host-ready', 'true')
  }

  readonly #onToast = (event: Event): void => {
    let detail = (event as CustomEvent<ToastRequest | undefined>).detail
    if (!detail?.message) return

    let toast: ToastItem = {
      id: ++this.#nextId,
      message: detail.message,
      tone: detail.tone === 'success' ? 'success' : 'error',
      visible: false,
      leaving: false,
      displayTimer: null,
      exitTimer: null,
      entranceFrame: null,
    }
    this.#toasts.push(toast)

    // Bound the stack at the newest messages. Dropped toasts disappear
    // immediately and their timers/frame cannot update the DOM later.
    if (this.#toasts.length > MAX_TOASTS) {
      for (let dropped of this.#toasts.slice(0, this.#toasts.length - MAX_TOASTS)) {
        this.#dropToast(dropped)
      }
    }
    void this.#handle.update()

    // Commit the hidden first frame before flipping to visible, so the
    // opacity/transform transition actually runs (the old imperative toast
    // used the same requestAnimationFrame step).
    toast.entranceFrame = requestAnimationFrame(() => {
      toast.entranceFrame = null
      if (toast.leaving || !this.#isLive(toast)) return
      toast.visible = true
      void this.#handle.update()
    })

    toast.displayTimer = setTimeout(() => {
      toast.displayTimer = null
      this.#startExit(toast)
    }, TOAST_DURATION)
  }
}

/**
 * Hidden host marker. `data-toast-host-ready` is set only after the document
 * listener is attached, so e2e tests never dispatch into the hydration gap.
 */
const hostMarkerStyle = css({ display: 'none' })

const viewportStyle = css({
  position: 'fixed',
  top: '16px',
  left: '50%',
  transform: 'translateX(-50%)',
  zIndex: 9999,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.space.sm,
  pointerEvents: 'none',
})

const toastStyle = css({
  padding: `${theme.space.sm} ${theme.space.lg}`,
  borderRadius: theme.radius.md,
  fontSize: theme.fontSize.sm,
  fontWeight: theme.fontWeight.medium,
  boxShadow: theme.shadow.md,
  maxWidth: 'min(28rem, calc(100vw - 2rem))',
  boxSizing: 'border-box',
  overflowWrap: 'anywhere',
  pointerEvents: 'none',
  textAlign: 'center',
  opacity: 0,
  transform: 'translateY(-4px)',
  transition: `opacity ${motion.duration.slow} ease-out, transform ${motion.duration.slow} ease-out`,
})

const visibleToastStyle = css({
  opacity: 1,
  transform: 'translateY(0)',
})

/**
 * Fill/ink/border per tone. These are the action-danger and success theme
 * groups, not `theme.surface` (which only holds lvl0–lvl4): an earlier cast
 * resolved every tone key to undefined and toasts rendered unstyled.
 */
const toneStyles = {
  error: css({
    backgroundColor: theme.colors.action.danger.background,
    color: theme.colors.action.danger.foreground,
    border: `1px solid ${theme.colors.action.danger.border}`,
  }),
  success: css({
    backgroundColor: theme.colors.success.background,
    color: theme.colors.success.foreground,
    border: `1px solid ${theme.colors.success.border}`,
  }),
} satisfies Record<ToastTone, unknown>

/**
 * Shell-owned toast renderer.
 *
 * Imperative callers keep the tiny `showToast()` API; it dispatches a document
 * event that this entry owns. Toasts render through `OverlayPortal`, so they
 * live in the shell overlay root (outside the page scroller, every frame, and
 * the named view-transition regions) and survive frame swaps. Mounted once by
 * `Document`, next to `FlashAnnouncer`.
 *
 * The timeout starts when the toast is accepted, matching the previous
 * imperative implementation: 3500 ms visible, then a 300 ms exit. The exit is a
 * timer, not `transitionend`, so reduced motion (where the shell disables
 * transitions) follows the same path.
 */
export const ToastHost = clientEntry(
  import.meta.url + '#ToastHost',
  function ToastHost(handle: Handle) {
    let controller = new ToastHostController(handle)

    return () => (
      <>
        <div data-toast-host="" mix={controller} />
        {controller.toasts.length > 0 ? (
          <OverlayPortal>
            <div id="__toast-root" mix={viewportStyle}>
              {controller.toasts.map((toast) => (
                <div
                  key={toast.id}
                  data-toast-type={toast.tone}
                  role={toast.tone === 'error' ? 'alert' : 'status'}
                  aria-atomic="true"
                  mix={[
                    toastStyle,
                    toneStyles[toast.tone],
                    toast.visible ? visibleToastStyle : undefined,
                  ]}
                >
                  {toast.message}
                </div>
              ))}
            </div>
          </OverlayPortal>
        ) : null}
      </>
    )
  },
)
