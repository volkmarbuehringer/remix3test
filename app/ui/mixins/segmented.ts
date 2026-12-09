import { css } from 'remix/component'
import { theme } from '../theme/theme.ts'

/**
 * Position styles for one button inside a joined segmented group (the period and
 * status switchers on the admin appointment and offering pages).
 *
 * They must be applied to the `<button>` itself and listed **after** the vendor
 * `button()` mixin in the `mix` array. Remix UI puts every `css()` class in one
 * shared `@layer rmx` block (since the `9681e820` pin; older pins used a
 * `rmx.<class>` sub-layer per style), so inside the layer the normal cascade
 * applies: specificity first, then insertion order. The vendor button mixin's
 * `border` shorthand can still win on the segment whose selector it matches more
 * strongly, so the `border-*` declarations below stay `!important` — that beats
 * the mixin's non-important shorthand deterministically. This is the escape
 * hatch the app already uses for vendor styles that cannot be out-specified
 * (see `main-nav.tsx`, `appointment-grid-styles.ts`).
 *
 * Non-contested properties (padding, radii, opacity) are inherited by the same
 * layer rules and need no boost; they live here so a segment's shape is
 * described in one place.
 */
export function segmentedButton(options: {
  isFirst: boolean
  isLast: boolean
  /** Horizontal padding, e.g. `theme.space.xs` (default) or `theme.space.sm`. */
  paddingX?: string
  disabled?: boolean
}) {
  let { isFirst, isLast, paddingX = theme.space.xs, disabled = false } = options

  return css({
    paddingLeft: paddingX,
    paddingRight: paddingX,
    // Square inner corners.
    borderTopLeftRadius: isFirst ? undefined : '0',
    borderBottomLeftRadius: isFirst ? undefined : '0',
    borderTopRightRadius: isLast ? undefined : '0',
    borderBottomRightRadius: isLast ? undefined : '0',
    // Drop the left border of every non-first segment, so the previous segment's
    // right border is the only line in the gap: one themed 1px divider instead
    // of two 1px borders sitting next to each other.
    borderLeft: isFirst ? undefined : '0 !important',
    // Dividers are themed. The last segment keeps the mixin's border on its
    // right, which is the group's outer edge rather than an internal divider.
    borderRight: isLast ? undefined : `1px solid ${theme.colors.border.default} !important`,
    ...(disabled ? ({ opacity: 0.4, cursor: 'not-allowed', pointerEvents: 'none' } as const) : {}),
  })
}
