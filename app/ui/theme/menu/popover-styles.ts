import { css, type CSSMixinDescriptor } from 'remix/component'

import { componentStyleValues as styles } from './style-values.ts'
import { motion } from '../motion.ts'

const popupViewportClampMaxHeight = '50dvh'

const popoverSurfaceTransitionCss: CSSMixinDescriptor = css({
  opacity: 0,
  '&[data-state="open"]': {
    opacity: 1,
  },
  '&[data-state="closed"]': {
    pointerEvents: 'none',
    transition: `opacity ${motion.duration.emphasis} ease-in`,
  },
  '@media (prefers-reduced-motion: reduce)': {
    transition: 'none',
  },
})

const popoverSurfaceCss: CSSMixinDescriptor = css({
  position: 'fixed',
  inset: 'auto',
  margin: 0,
  padding: styles.space.none,
  display: 'flex',
  flexDirection: 'column',
  minHeight: 0,
  minWidth: '12rem',
  maxWidth: `min(24rem, calc(100vw - (${styles.space.lg} * 2)))`,
  maxHeight: popupViewportClampMaxHeight,
  border: `1px solid ${styles.colors.border.subtle}`,
  borderRadius: styles.radius.lg,
  backgroundColor: styles.surface.lvl0,
  color: styles.colors.text.primary,
  overflow: 'hidden',
  boxShadow: `${styles.shadow.xs}, ${styles.shadow.md}`,
})

export const popoverSurfaceStyle = [popoverSurfaceCss, popoverSurfaceTransitionCss] as const
