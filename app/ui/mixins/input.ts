import { css } from 'remix/component'
import { theme } from '../../ui/theme/theme.ts'
import { motion } from '../theme/motion.ts'

export const input = {
  base: css({
    width: '100%',
    padding: `${theme.space.xs} ${theme.space.sm}`,
    border: `1px solid ${theme.colors.border.control}`,
    borderRadius: theme.radius.md,
    fontSize: theme.fontSize.sm,
    color: theme.colors.text.primary,
    background: theme.surface.lvl0,
    fontFamily: theme.fontFamily.sans,
    outline: 'none',
    boxSizing: 'border-box',
    transition: `border-color ${motion.duration.base} ease, box-shadow ${motion.duration.base} ease`,
    '&::placeholder': {
      color: theme.colors.text.muted,
    },
  }),

  focus: css({
    '&:focus': {
      borderColor: theme.colors.focus.ring,
      boxShadow: `0 0 0 3px ${theme.colors.focus.ring}`,
    },
  }),

  error: css({
    borderColor: theme.colors.action.danger.border,
    '&:focus': {
      borderColor: theme.colors.action.danger.border,
      boxShadow: `0 0 0 3px ${theme.colors.action.danger.background}33`,
    },
  }),
}
