import { css } from 'remix/component'

import { theme } from './theme/theme.ts'

/**
 * Shared surface styles for the app's autocomplete popups. Client entries render
 * these through `autocomplete.popover()`/`list()`/`option()` mixins; the popup is
 * portaled, so the styles must not depend on a local container.
 */
export const autocompletePopoverStyle = css({
  minWidth: '240px',
  maxWidth: '420px',
  maxHeight: '260px',
  overflowY: 'auto',
  padding: theme.space.xs,
  background: theme.surface.lvl1,
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.md,
  boxShadow: theme.shadow.md,
  zIndex: 30,
})

export const autocompleteListStyle = css({
  margin: 0,
  padding: 0,
})

export const autocompleteOptionStyle = css({
  padding: `${theme.space.xs} ${theme.space.sm}`,
  borderRadius: theme.radius.sm,
  fontSize: theme.fontSize.sm,
  color: theme.colors.text.primary,
  cursor: 'pointer',
  '&[data-highlighted="true"]': {
    background: theme.colors.action.primary.background,
    color: theme.colors.action.primary.foreground,
  },
})
