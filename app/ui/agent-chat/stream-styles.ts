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
    marginBottom: '0.5rem',
  },
  '.chat-slot-day': {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.semibold,
    margin: '0.5rem 0 0.25rem',
  },
  '.chat-slot-btn': {
    display: 'inline-block',
    margin: '0.2rem',
    padding: '0.5rem 1rem',
    background: theme.surface.lvl1,
    color: theme.colors.text.primary,
    border: `1px solid ${theme.colors.border.default}`,
    borderRadius: 6,
    cursor: 'pointer',
    fontSize: theme.fontSize.md,
    fontWeight: theme.fontWeight.medium,
  },
  '.chat-slot-pagination': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '0.75rem',
    marginTop: '0.75rem',
    fontSize: theme.fontSize.sm,
  },
  '.chat-page-btn': {
    padding: '0.3rem 0.75rem',
    background: theme.surface.lvl1,
    color: theme.colors.text.primary,
    border: `1px solid ${theme.colors.border.default}`,
    borderRadius: 4,
    cursor: 'pointer',
    fontSize: theme.fontSize.sm,
    '&:disabled': { opacity: 0.5 },
  },
  '.chat-slot-actions': {
    display: 'flex',
    gap: '0.5rem',
    justifyContent: 'flex-end',
    marginTop: '0.75rem',
    paddingTop: '0.5rem',
    borderTop: `1px solid ${theme.colors.border.default}`,
  },
  '.chat-slot-other': {
    padding: '0.4rem 0.75rem',
    background: theme.surface.lvl1,
    color: theme.colors.text.primary,
    border: `1px solid ${theme.colors.border.default}`,
    borderRadius: 6,
    cursor: 'pointer',
    fontSize: theme.fontSize.sm,
  },
  '.chat-slot-close': {
    padding: '0.4rem 0.75rem',
    background: 'transparent',
    color: theme.colors.text.secondary,
    border: `1px solid ${theme.colors.border.default}`,
    borderRadius: 6,
    cursor: 'pointer',
    fontSize: theme.fontSize.sm,
  },
  '.chat-cancel': {
    padding: '0.25rem 0.75rem',
    background: 'transparent',
    color: theme.colors.text.secondary,
    border: `1px solid ${theme.colors.border.default}`,
    borderRadius: 6,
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
    padding: '1rem 1.25rem',
    boxSizing: 'border-box',
  },
  '.ae-row': {
    display: 'flex',
    alignItems: 'baseline',
    gap: '0.5rem',
    padding: '0.25rem 0',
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
