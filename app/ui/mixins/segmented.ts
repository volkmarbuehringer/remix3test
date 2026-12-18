import { css } from 'remix/component'
import { theme } from '../theme/theme.ts'
import { media } from '../theme/breakpoints.ts'

/**
 * Position styles for one button inside a joined segmented group (the period and
 * status switchers on the admin appointment and offering pages).
 *
 * They must be applied to the `<button>` itself and listed **after** the shared
 * `button()` mixin in the `mix` array. The `border-*` declarations stay
 * `!important`: the mixin's non-important `border` shorthand can otherwise win
 * on whichever segment its selector matches most strongly. Cascade mechanics,
 * the current shared-`rmx`-layer model, and alternatives live in the learned
 * `remix3-css-and-layout/css-overrides-and-resets.md`.
 *
 * Non-contested properties (padding, radii, opacity) need no boost; they live
 * here so a segment's shape is described in one place.
 */
// Touch-friendly target height on phones; the button mixin's fixed 26px height
// would otherwise leave segmented tabs too small for coarse input. This is the
// only nested rule, so keep it in a module-scoped descriptor and let the
// per-segment descriptor below stay flat/plain for #12595's css() fast path.
const segmentedButtonBaseStyle = css({
  [media.lower.md]: { minHeight: '44px' },
})

export function segmentedButton(options: {
  isFirst: boolean
  isLast: boolean
  /** Horizontal padding, e.g. `theme.space.xs` or `theme.space.sm` (default). */
  paddingX?: string
  disabled?: boolean
}) {
  let { isFirst, isLast, paddingX = theme.space.sm, disabled = false } = options

  return [
    segmentedButtonBaseStyle,
    css({
      paddingLeft: paddingX,
      paddingRight: paddingX,
      // Square inner corners.
      borderTopLeftRadius: isFirst ? undefined : '0',
      borderBottomLeftRadius: isFirst ? undefined : '0',
      borderTopRightRadius: isLast ? undefined : '0',
      borderBottomRightRadius: isLast ? undefined : '0',
      // Drop the left border of every non-first segment, so the previous
      // segment's right border is the only line in the gap: one themed 1px
      // divider instead of two 1px borders sitting next to each other.
      borderLeft: isFirst ? undefined : '0 !important',
      // Dividers are themed. The last segment keeps the mixin's border on its
      // right, which is the group's outer edge rather than an internal divider.
      borderRight: isLast ? undefined : `1px solid ${theme.colors.border.default} !important`,
      ...(disabled
        ? ({ opacity: 0.4, cursor: 'not-allowed', pointerEvents: 'none' } as const)
        : {}),
    }),
  ]
}
