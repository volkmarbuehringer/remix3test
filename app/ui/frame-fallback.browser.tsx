import {
  clientEntry,
  css,
  on,
  ref,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
} from 'remix/component'
import { theme } from './theme/theme.ts'

type FrameFallbackProps = {
  /** Loading copy shown immediately (and to a JS-disabled browser). */
  label: string
  /** Frame to retry; falls back to the containing frame, then the page. */
  name?: string
  /** How long to show the plain loading state before offering a retry. */
  retryAfterMs?: number
}

/**
 * Stateful retry behavior for a deferred frame fallback.
 *
 * The controller is constructed once in `FrameFallback` setup and passed
 * directly to the host `<div>` as a `Mixable<HTMLElement>`. Observer and timer
 * setup live behind the browser-only `ref` descriptor; the constructor and
 * `[toMixin]()` stay free of DOM globals so SSR setup remains safe.
 */
class FrameFallbackController implements Mixable<HTMLElement> {
  readonly #handle: Handle<FrameFallbackProps>
  #showRetry = false
  #started = false
  #retryTimer: ReturnType<typeof setTimeout> | undefined

  constructor(handle: Handle<FrameFallbackProps>) {
    this.#handle = handle
  }

  get showRetry(): boolean {
    return this.#showRetry
  }

  [toMixin](): MixInput<HTMLElement> {
    return [fallbackCss, ref<HTMLElement>(this.#bindHost)]
  }

  retry(): void {
    let { name } = this.#handle.props
    let frame = name ? this.#handle.frames.get(name) : undefined
    let target = frame ?? this.#handle.frame
    target.reload().catch(() => window.location.reload())
  }

  readonly #bindHost = (rootElement: HTMLElement, signal: AbortSignal): void => {
    if (this.#started || this.#showRetry) return
    this.#started = true

    let observer: IntersectionObserver | undefined

    let startTimer = () => {
      if (this.#retryTimer !== undefined) return
      let delay = this.#handle.props.retryAfterMs ?? 10_000
      this.#retryTimer = setTimeout(() => {
        this.#retryTimer = undefined
        this.#showRetry = true
        void this.#handle.update()
      }, delay)
    }

    // Without an observer (no run(), old browser, test harness) keep the
    // previous behavior: the fallback is presumed to be in view.
    if (typeof IntersectionObserver === 'undefined') {
      startTimer()
    } else {
      observer = new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer?.disconnect()
        observer = undefined
        startTimer()
      })
      observer.observe(rootElement)
    }

    signal.addEventListener(
      'abort',
      () => {
        observer?.disconnect()
        observer = undefined
        if (this.#retryTimer !== undefined) {
          clearTimeout(this.#retryTimer)
          this.#retryTimer = undefined
        }
        this.#started = false
      },
      { once: true },
    )
  }
}

/**
 * Loading slot for a deferred <Frame>.
 *
 * The server keeps the fallback in place when a deferred frame fails after its
 * first chunk (the renderer can only report the error), so a static "loading…"
 * label becomes a lie that never resolves. This entry offers a retry once the
 * wait looks abnormal; the retry reloads the named frame (or the containing
 * frame, or the page) and the normal reconciliation replaces the slot.
 *
 * The wait starts when the slot is actually on screen, not when it mounts: a
 * lazy frame below the fold (or inside a hidden pane) is intentionally waiting
 * for the viewport, and flipping to "taking longer than expected" before it has
 * even been requested would be wrong. A visible fallback that stays pending for
 * the whole delay still offers the retry.
 *
 * Mounted as the `fallback` prop of a server-rendered frame, so it must not
 * depend on parent props beyond the serializable ones above.
 */
export const FrameFallback = clientEntry(
  import.meta.url + '#FrameFallback',
  function FrameFallbackEntry(handle: Handle<FrameFallbackProps>) {
    let controller = new FrameFallbackController(handle)

    return () => (
      <div mix={controller}>
        <span mix={labelCss}>{handle.props.label}</span>
        <noscript>Diese Ansicht benötigt JavaScript.</noscript>
        {controller.showRetry ? (
          <span mix={retryRowCss}>
            <span role="status" aria-live="polite">
              Das dauert länger als erwartet.
            </span>
            <button type="button" mix={[retryButtonCss, on('click', () => controller.retry())]}>
              Erneut laden
            </button>
          </span>
        ) : null}
      </div>
    )
  },
)

const fallbackCss = css({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.space.xs,
  padding: '1.25rem 1.5rem',
  background: theme.surface.lvl1,
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.lg,
  color: theme.colors.text.muted,
  fontSize: theme.fontSize.sm,
})

const labelCss = css({
  display: 'block',
})

const retryRowCss = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.sm,
  flexWrap: 'wrap',
})

const retryButtonCss = css({
  padding: `${theme.space.xs} ${theme.space.sm}`,
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.md,
  background: theme.surface.lvl2,
  color: theme.colors.text.secondary,
  font: 'inherit',
  cursor: 'pointer',
})
