import * as tooltip from '@remix-run/ui/tooltip'
import { css, Portal, type Handle, type RemixNode } from 'remix/component'

import { theme } from './theme.ts'

interface TooltipProps {
  /** The visible label; the trigger must carry the same text as its accessible name. */
  label: string
  children?: RemixNode
}

/**
 * Shared tooltip surface for icon-only controls.
 *
 * The trigger keeps its own `tooltip.trigger()` mixin and `aria-label`; this
 * component owns the portaled popup, arrow, and app theme styling. Tooltips
 * are visual-only (the vendor popup has no role), so the accessible name on
 * the trigger remains the source of truth for screen readers.
 */
export function Tooltip(handle: Handle<TooltipProps>) {
  return () => (
    <tooltip.Context>
      {handle.props.children}
      <Portal>
        <div mix={[tooltip.popup({ placement: 'top', offset: 8 }), popupCss]} data-app-tooltip>
          {handle.props.label}
          <span mix={[tooltip.arrow(), arrowCss]} />
        </div>
      </Portal>
    </tooltip.Context>
  )
}

const popupCss = css({
  maxWidth: 'min(18rem, calc(100vw - 2rem))',
  padding: `${theme.space.xs} ${theme.space.sm}`,
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.sm,
  background: theme.surface.lvl3,
  color: theme.colors.text.primary,
  boxShadow: theme.shadow.md,
  fontFamily: theme.fontFamily.sans,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.medium,
  lineHeight: theme.lineHeight.normal,
  textAlign: 'center',
})

const arrowCss = css({
  width: '10px',
  height: '5px',
  background: theme.surface.lvl3,
  clipPath: 'polygon(0 0, 100% 0, 50% 100%)',
  '&[data-side="top"]': { top: 'calc(100% - 1px)' },
  '&[data-side="bottom"]': { bottom: 'calc(100% - 1px)', rotate: '180deg' },
  '&[data-side="left"]': { left: 'calc(100% - 3px)', rotate: '-90deg' },
  '&[data-side="right"]': { right: 'calc(100% - 3px)', rotate: '90deg' },
})
