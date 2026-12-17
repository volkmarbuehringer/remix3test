// Marketing-only decorative accents for the public landing page. The brand
// indigo lives in the theme (`theme.colors.brand`) and is shared with app
// chrome; amber, emerald and rose stay scoped to this surface.
export const amber = '#f59e0b'
export const emerald = '#10b981'
export const rose = '#f43f5e'

// Text-safe values for the marketing accents. Anything rendered as *text* must
// go through these variables so it flips with the theme and keeps WCAG AA
// contrast.
export const accentText = {
  amber: 'var(--home-accent-amber)',
  emerald: 'var(--home-accent-emerald)',
  muted: 'var(--home-text-muted)',
}
