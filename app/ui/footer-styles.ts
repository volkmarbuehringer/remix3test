import { css } from 'remix/component'

import { media } from './theme/breakpoints.ts'
import { theme } from './theme/theme.ts'

/**
 * Shared full-document footer chrome.
 *
 * Desktop keeps the same one-line, ~21px footprint as the old Layout footer:
 * copyright left, legal/contact links centred, contextual utilities right.
 * At <=768px the zones wrap onto as many centred lines as needed so no link or
 * button is clipped.
 */
export const footerCss = css({
  flexShrink: 0,
  borderTop: `1px solid ${theme.colors.border.subtle}`,
  background: theme.surface.lvl0,
})

const footerInnerBase = {
  display: 'grid',
  gridTemplateColumns: '1fr auto 1fr',
  alignItems: 'center',
  columnGap: theme.space.lg,
  width: '100%',
  margin: '0 auto',
  boxSizing: 'border-box' as const,
  [media.lower.md]: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'center',
    columnGap: theme.space.lg,
    rowGap: theme.space.xs,
    padding: `${theme.space.xs} ${theme.space.lg}`,
  },
}

/** Marketing/legal footer aligned to the 1100px public content grid. */
export const footerInnerCss = css({
  ...footerInnerBase,
  maxWidth: '1100px',
  padding: `2px ${theme.space.xxl}`,
})

/** Product footer aligned to Layout's 1200px grid and 16px page gutter. */
export const footerInnerAppCss = css({
  ...footerInnerBase,
  maxWidth: '1200px',
  padding: `2px ${theme.space.lg}`,
})

export const footerCopyrightCss = css({
  margin: 0,
  justifySelf: 'start',
  fontSize: theme.fontSize.xxs,
  lineHeight: theme.lineHeight.normal,
  color: theme.colors.text.muted,
  [media.lower.md]: {
    justifySelf: 'auto',
  },
})

export const footerLegalNavCss = css({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'center',
  gap: `${theme.space.xs} ${theme.space.lg}`,
  minWidth: 0,
})

export const footerUtilityCss = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'flex-end',
  gap: theme.space.lg,
  justifySelf: 'end',
  [media.lower.md]: {
    justifyContent: 'center',
    justifySelf: 'auto',
  },
})

const focusRingCss = {
  outline: `2px solid ${theme.colors.focus.ring}`,
  outlineOffset: '2px',
  borderRadius: theme.radius.sm,
} as const

export const footerLinkCss = css({
  position: 'relative',
  display: 'inline-flex',
  alignItems: 'center',
  lineHeight: theme.lineHeight.none,
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.secondary,
  textDecoration: 'none',
  // The visible row stays 12px tall; the pseudo-element extends the hit area
  // to >=24px without increasing the footer height.
  '&::before': {
    content: '""',
    position: 'absolute',
    left: '-0.25rem',
    right: '-0.25rem',
    bottom: '-0.25rem',
    height: '1.5rem',
  },
  '&:hover': {
    color: theme.colors.text.primary,
    textDecoration: 'underline',
  },
  '&:focus-visible': focusRingCss,
})

export const footerActionCss = css({
  position: 'relative',
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.space.xs,
  margin: 0,
  padding: 0,
  border: 'none',
  background: 'transparent',
  color: theme.colors.text.secondary,
  fontFamily: 'inherit',
  fontSize: theme.fontSize.xs,
  lineHeight: theme.lineHeight.none,
  cursor: 'pointer',
  '&::before': {
    content: '""',
    position: 'absolute',
    left: '-0.25rem',
    right: '-0.25rem',
    bottom: '-0.25rem',
    height: '1.5rem',
  },
  '&:hover': {
    color: theme.colors.text.primary,
  },
  '&:focus-visible': focusRingCss,
  [media.lower.md]: {
    // The mobile layout wraps anyway, so give the real button box the full
    // 24px target instead of relying only on the pseudo-element.
    minHeight: '1.5rem',
    '&::before': { display: 'none' },
  },
})

export const footerShortcutCss = css({
  padding: `0 ${theme.space.xs}`,
  borderRadius: theme.radius.sm,
  background: theme.surface.lvl2,
  color: theme.colors.text.muted,
  fontSize: theme.fontSize.xxs,
  lineHeight: theme.lineHeight.none,
})
