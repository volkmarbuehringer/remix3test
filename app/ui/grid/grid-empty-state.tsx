import type { Handle, MixValue, RemixNode } from 'remix/component'
import { css } from 'remix/component'

import { theme } from '../theme/theme.ts'

interface GridEmptyStateProps {
  message: RemixNode
  /** Decorative lead-in (e.g. the messages chat glyph), rendered above the message. */
  icon?: RemixNode
  /** Recovery/create links below the message. */
  children?: RemixNode
  /** Page-specific height/alignment (e.g. the Verwaltung fill shell). */
  mix?: MixValue<HTMLElement> | undefined
}

const emptyStyle = css({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: theme.space.md,
  padding: theme.space.xxl,
  textAlign: 'center',
  color: theme.colors.text.muted,
})

const actionsStyle = css({
  display: 'flex',
  flexWrap: 'wrap',
  justifyContent: 'center',
  gap: theme.space.sm,
})

/**
 * One empty state for every grid: the message owns the full-width cell spacing
 * and the actions slot stacks/wraps the recovery links. Pages used to define
 * `emptyStateStyle`/`emptyActionsStyle` locally in nine places.
 */
export function GridEmptyState(handle: Handle<GridEmptyStateProps>) {
  return () => {
    let { message, icon, children, mix } = handle.props

    return (
      <div mix={[emptyStyle, mix]}>
        {icon}
        <span>{message}</span>
        {children ? <div mix={actionsStyle}>{children}</div> : null}
      </div>
    )
  }
}
