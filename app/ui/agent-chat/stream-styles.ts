import { css } from 'remix/component'

import { theme } from '../theme/theme.ts'
import { motion } from '../theme/motion.ts'

/**
 * Descendant-class rules for the agent surfaces that build markup as strings
 * (`customer-chat-render.ts`, `agent-events-log.ts`). A string-built
 * `style="…"` attribute would be blocked by `style-src-attr 'none'`, so the
 * generated HTML carries class names and these `css()` mixins style them from
 * the nearest container (`#chat-messages`, the agent-events frame container).
 *
 * Class names are namespaced per surface; only the active surface renders its
 * rules because each mixin is attached to that surface's container.
 */
export const customerChatStreamStyles = css({
  '.chat-tool-icon': { opacity: 0.6, fontSize: theme.fontSize.md },
  '.chat-tool-caret': {
    marginLeft: 'auto',
    fontSize: theme.fontSize.xs,
    transition: `transform ${motion.duration.base}`,
  },
  '.chat-slots-hint': { fontSize: theme.fontSize.sm, color: theme.colors.text.secondary },
  '.chat-slot-title': {
    fontWeight: theme.fontWeight.semibold,
    fontSize: theme.fontSize.lg,
    marginBottom: theme.space.sm,
  },
  '.chat-slot-day': {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.semibold,
    margin: `${theme.space.sm} 0 ${theme.space.xs}`,
  },
  '.chat-slot-btn': {
    display: 'inline-block',
    margin: theme.space.xs,
    padding: `${theme.space.sm} ${theme.space.lg}`,
    background: theme.surface.lvl1,
    color: theme.colors.text.primary,
    border: `1px solid ${theme.colors.border.default}`,
    borderRadius: theme.radius.md,
    cursor: 'pointer',
    fontSize: theme.fontSize.md,
    fontWeight: theme.fontWeight.medium,
  },
  '.chat-slot-pagination': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.space.md,
    marginTop: theme.space.md,
    fontSize: theme.fontSize.sm,
  },
  '.chat-page-btn': {
    padding: `${theme.space.xs} ${theme.space.md}`,
    background: theme.surface.lvl1,
    color: theme.colors.text.primary,
    border: `1px solid ${theme.colors.border.default}`,
    borderRadius: theme.radius.sm,
    cursor: 'pointer',
    fontSize: theme.fontSize.sm,
    '&:disabled': { opacity: 0.5 },
  },
  '.chat-slot-actions': {
    display: 'flex',
    gap: theme.space.sm,
    justifyContent: 'flex-end',
    marginTop: theme.space.md,
    paddingTop: theme.space.sm,
    borderTop: `1px solid ${theme.colors.border.default}`,
  },
  '.chat-slot-other': {
    padding: `${theme.space.xs} ${theme.space.md}`,
    background: theme.surface.lvl1,
    color: theme.colors.text.primary,
    border: `1px solid ${theme.colors.border.default}`,
    borderRadius: theme.radius.md,
    cursor: 'pointer',
    fontSize: theme.fontSize.sm,
  },
  '.chat-slot-close': {
    padding: `${theme.space.xs} ${theme.space.md}`,
    background: 'transparent',
    color: theme.colors.text.secondary,
    border: `1px solid ${theme.colors.border.default}`,
    borderRadius: theme.radius.md,
    cursor: 'pointer',
    fontSize: theme.fontSize.sm,
  },
  '.chat-cancel': {
    padding: `${theme.space.xs} ${theme.space.md}`,
    background: 'transparent',
    color: theme.colors.text.secondary,
    border: `1px solid ${theme.colors.border.default}`,
    borderRadius: theme.radius.md,
    fontSize: theme.fontSize.sm,
    cursor: 'pointer',
  },
})

export const agentEventsStreamStyles = css({
  '.ae-log': {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    overflowY: 'auto',
    padding: `${theme.space.lg} ${theme.space.xl}`,
    boxSizing: 'border-box',
  },
  '.ae-row': {
    display: 'flex',
    alignItems: 'baseline',
    gap: theme.space.sm,
    padding: `${theme.space.xs} 0`,
    fontSize: theme.fontSize.sm,
    lineHeight: theme.lineHeight.normal,
  },
  '.ae-badge': { flex: '0 0 1rem', textAlign: 'center', fontWeight: theme.fontWeight.semibold },
  '.ae-badge-success': { color: theme.colors.success.foreground },
  '.ae-badge-active': { color: theme.colors.brand.accent },
  '.ae-badge-error': { color: theme.surface.dangerText },
  '.ae-badge-info': { color: theme.colors.text.muted },
  '.ae-time': {
    flex: '0 0 4.5rem',
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.xs,
    color: theme.colors.text.muted,
  },
  '.ae-text': { color: theme.colors.text.primary, wordBreak: 'break-word' },
  '.ae-text-error': { color: theme.surface.dangerText },
})
