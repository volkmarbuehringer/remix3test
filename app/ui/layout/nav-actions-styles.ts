import { css } from 'remix/component'

import { theme } from '../theme/theme.ts'
import { media } from '../theme/breakpoints.ts'
import { motion } from '../theme/motion.ts'

// The section links and the settings/logout pair are separate groups so the
// bell between them can stay visible when everything else collapses into the
// drawer. Both wrappers reproduce the nav's own 0.25rem gap, so the desktop
// header is unchanged.
//
// The hide rule lives on this single class instead of composing a separate
// desktop-only class: css() rules share the `rmx` layer, so a cross-class
// display override inside a media query would win or lose by insertion order
// (a later base rule can keep the element visible).
export const navCollapseCss = css({
  display: 'flex',
  alignItems: 'center',
  gap: '0.25rem',
  [media.lower.lg]: {
    display: 'none',
  },
})

export const iconLinkCss = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  color: theme.colors.text.secondary,
  padding: '0.375rem',
  borderRadius: theme.radius.md,
  transition: `color ${motion.duration.base} ease, background-color ${motion.duration.base} ease`,
  '&:hover': { color: theme.colors.text.primary, background: theme.surface.lvl3 },
})

export const logoutFormCss = css({
  display: 'flex',
  alignItems: 'center',
  margin: 0,
  padding: 0,
})

export const logoutBtnCss = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  color: theme.colors.text.secondary,
  padding: '0.375rem',
  borderRadius: theme.radius.md,
  transition: `color ${motion.duration.base} ease, background-color ${motion.duration.base} ease`,
  '&:hover': { color: theme.colors.text.primary, background: theme.surface.lvl3 },
})
