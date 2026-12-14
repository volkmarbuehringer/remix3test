import { css } from 'remix/component'

import { theme } from './theme/theme.ts'

/**
 * Sidebar-sized variant of the shared filter input. This lives outside
 * lists-layout.tsx because the FilterAutocomplete client entry cannot import
 * that whole layout module; keeping the CSS in a shared style module preserves
 * the exact sidebar look without passing mixins across the serialization
 * boundary.
 */
export const sidebarFilterInputStyle = css({
  flex: 1,
  minWidth: 0,
  padding: `${theme.space.xs} ${theme.space.sm}`,
  borderRadius: theme.radius.sm,
  border: `1px solid ${theme.colors.border.default}`,
  fontSize: theme.fontSize.xs,
  outline: 'none',
  fontFamily: theme.fontFamily.sans,
  boxSizing: 'border-box',
  backgroundColor: theme.surface.lvl0,
  color: theme.colors.text.primary,
  '&:focus': {
    borderColor: theme.colors.focus.ring,
  },
  '&::placeholder': {
    color: theme.colors.text.muted,
  },
  // The sidebar renders its own clear-search link while a filter is active
  // (works in Firefox too). Hide the Chromium/WebKit-native clear button so
  // there is exactly one, consistently styled reset control.
  '&::-webkit-search-cancel-button': {
    display: 'none',
  },
})
