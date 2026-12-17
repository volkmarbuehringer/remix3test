import {
  clientEntry,
  css,
  on,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
} from 'remix/component'
import { button as buttonBehavior } from '@remix-run/ui/button'
import { theme } from '../../../ui/theme/theme.ts'

const refreshBtnStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '4px',
  minHeight: theme.control.height.sm,
  padding: `0 ${theme.space.md}`,
  background: theme.surface.lvl2,
  color: theme.colors.text.secondary,
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.md,
  fontSize: theme.fontSize.sm,
  cursor: 'pointer',
  '&:hover': { background: theme.surface.lvl3, color: theme.colors.text.primary },
  '&[data-disabled]': { opacity: 0.6, cursor: 'default' },
  '&:focus-visible': {
    outline: `2px solid ${theme.colors.focus.ring}`,
    outlineOffset: '1px',
  },
})

/**
 * Stateful controller for the client-grid refresh button.
 *
 * Constructed once in `FrameRefreshButton` setup and passed directly as the
 * button host's `mix` prop. Owns the in-flight pending state and the frame
 * reload lifecycle.
 */
class FrameRefreshButtonController implements Mixable<HTMLButtonElement> {
  readonly #handle: Handle
  #pending = false

  constructor(handle: Handle) {
    this.#handle = handle
  }

  get pending(): boolean {
    return this.#pending
  }

  [toMixin](): MixInput<HTMLButtonElement> {
    return refreshBtnStyle
  }

  async refresh(): Promise<void> {
    if (this.#pending) return
    this.#pending = true
    void this.#handle.update()
    try {
      let signal = await this.#handle.frame.reload()
      if (signal.aborted) {
        this.#pending = false
        void this.#handle.update()
        return
      }
    } catch {
      // reload failed, still reset pending state
    }
    this.#pending = false
    void this.#handle.update()
  }
}

/**
 * Inline refresh button for the client grid.
 * Calls `handle.frame.reload()` to refresh just this frame's content
 * without affecting the parent page or sibling frames.
 */
export const FrameRefreshButton = clientEntry(
  import.meta.url,
  function FrameRefreshButton(handle: Handle) {
    let controller = new FrameRefreshButtonController(handle)

    return () => (
      <button
        type="button"
        aria-busy={controller.pending}
        mix={[
          controller,
          // Stay focusable while a reload is in flight: disabling the focused
          // button natively would drop focus to body, and button() already
          // suppresses the duplicate activation.
          buttonBehavior({ disabled: controller.pending, focusableWhenDisabled: true }),
          on('click', async () => {
            await controller.refresh()
          }),
        ]}
      >
        {controller.pending ? '⟳ Aktualisieren…' : '↻ Aktualisieren'}
      </button>
    )
  },
)
