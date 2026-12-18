/**
 * Motion tokens for UI state transitions. Durations stay plain strings (not CSS
 * custom properties) so they can be used both in `css()` descriptors and in
 * CSS-in-JS animation configs without a theme lookup.
 */
export const motion = {
  duration: {
    fast: '120ms',
    base: '150ms',
    emphasis: '180ms',
    slow: '200ms',
  },
  easing: {
    standard: 'ease',
    out: 'ease-out',
    in: 'ease-in',
  },
} as const
