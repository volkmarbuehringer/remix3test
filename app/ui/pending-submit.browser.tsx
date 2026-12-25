import { clientEntry, css, on, type Handle } from 'remix/component'
import button from './theme/button.ts'
import { Glyph, type GlyphName } from './theme/glyph/glyph.tsx'
import { table } from './mixins/admin-table.ts'

const fullWidthStyle = css({
  width: '100%',
})

interface PendingSubmitButtonProps {
  /** Resting label; the submit button text as rendered in the HTML. */
  children: string
  /** Label while this button's own submission is in flight. Defaults to `children` + "…". */
  pendingLabel?: string
  /** Label shown briefly when this button's own submission fails. */
  failedLabel?: string
  /** Optional glyph shown before the label in both states. */
  icon?: GlyphName
  /**
   * Grow into the remaining flex row. Defaults to true to preserve the existing
   * form-actions layout; the messages compose footer keeps its natural width.
   */
  stretch?: boolean
  /** Theme tone for the underlying button mixin. */
  tone?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'neutral'
  /** Theme size for the underlying button mixin. */
  size?: 'md' | 'lg'
  /** Fill the form width (full-document auth forms). */
  fullWidth?: boolean
  /** Optional accessible name when the visible label is not descriptive enough. */
  ariaLabel?: string
}

const failureDisplayMs = 2000

const failureFeedbackStyle = css({
  '&[data-submit-failed]': {
    animation: 'pending-submit-failure 400ms ease-in-out',
    '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
  },
  '@keyframes pending-submit-failure': {
    '0%, 100%': { transform: 'translateX(0) scale(1)' },
    '20%, 60%': { transform: 'translateX(-3px) scale(1.04)' },
    '40%, 80%': { transform: 'translateX(3px) scale(1.04)' },
  },
})

/**
 * Primary-tone submit button with pending and failed feedback (guide 11 "Add
 * pending feedback"; adapted from record-store `PendingButton`).
 *
 * Swaps the label while its own form submission is pending. It listens for
 * `rmx:navigation` (#12306), which targets the actual submitter and carries
 * the navigation's `finished` promise, instead of the frame's reload events:
 * an unrelated frame reload must not change this button, and a superseded
 * submission finishes aborted without a `reloadComplete`.
 *
 * The button stays enabled, as the guide requires, so the visitor can submit
 * again. The next submission aborts the earlier handler's signal and a newer
 * submission owns the pending state; `signal.aborted` keeps the finished
 * earlier handler from clearing it. A rejected submission shows its failed
 * label briefly, then returns to the resting label without leaving the button
 * stuck.
 */
export const PendingSubmitButton = clientEntry(
  import.meta.url + '#PendingSubmitButton',
  function PendingSubmitButton(handle: Handle<PendingSubmitButtonProps>) {
    let state: 'idle' | 'pending' | 'showingFailure' = 'idle'
    let activeSubmission: object | undefined
    let failureTimer: ReturnType<typeof setTimeout> | undefined

    function clearFailureTimer() {
      if (failureTimer === undefined) return
      clearTimeout(failureTimer)
      failureTimer = undefined
    }

    handle.signal.addEventListener(
      'abort',
      () => {
        activeSubmission = undefined
        clearFailureTimer()
      },
      { once: true },
    )

    return () => {
      let {
        children,
        pendingLabel,
        failedLabel = 'Fehlgeschlagen!',
        icon,
        stretch = true,
        tone = 'primary',
        size = 'md',
        fullWidth = false,
        ariaLabel,
      } = handle.props
      let pending = state === 'pending'
      let showingFailure = state === 'showingFailure'
      let label = pending
        ? (pendingLabel ?? `${children}…`)
        : showingFailure
          ? failedLabel
          : children
      return (
        <button
          type="submit"
          aria-label={ariaLabel}
          data-submit-failed={showingFailure ? 'true' : undefined}
          mix={[
            button({ tone: showingFailure ? 'danger' : tone, size }),
            fullWidth ? fullWidthStyle : undefined,
            failureFeedbackStyle,
            on('rmx:navigation', async (event, signal) => {
              clearFailureTimer()
              let token = {}
              activeSubmission = token
              state = 'pending'
              void handle.update()
              let failed = false
              try {
                await event.finished
              } catch {
                // The frame runtime reports the failure; show brief feedback below
                // so the button does not silently drop the rejected submission.
                failed = true
              }
              if (signal.aborted || activeSubmission !== token) return
              activeSubmission = undefined
              if (failed) {
                state = 'showingFailure'
                void handle.update()
                failureTimer = setTimeout(() => {
                  failureTimer = undefined
                  if (handle.signal.aborted || activeSubmission !== undefined) return
                  state = 'idle'
                  void handle.update()
                }, failureDisplayMs)
                return
              }
              state = 'idle'
              void handle.update()
            }),
            stretch ? table.spacer : undefined,
          ]}
        >
          {icon ? (
            <>
              <Glyph name={icon} width={14} height={14} />{' '}
            </>
          ) : null}
          {label}
        </button>
      )
    }
  },
)
