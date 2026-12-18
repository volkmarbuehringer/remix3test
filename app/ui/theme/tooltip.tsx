import * as tooltip from '@remix-run/ui/tooltip'
import { css, Portal, type Handle, type RemixNode } from 'remix/component'

import { theme } from './theme.ts'
import { motion } from './motion.ts'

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
  // Dense surfaces (the lists editor renders one of these per row action)
  // should not carry a hidden portal until the control is actually used. The
  // popup mounts on the first open and stays mounted so exit transitions and
  // reopen-during-exit behave normally.
  let mounted = false

  return () => (
    <tooltip.Context
      onOpenChange={(open) => {
        if (!open || mounted) return
        mounted = true
        void handle.update()
      }}
    >
      {handle.props.children}
      {mounted ? (
        <Portal>
          <div mix={[tooltip.popup({ placement: 'top', offset: 8 }), popupCss]} data-app-tooltip>
            {handle.props.label}
            <span mix={[tooltip.arrow(), arrowCss]} />
          </div>
        </Portal>
      ) : null}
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
  opacity: 0,
  transform: 'translateY(2px) scale(0.98)',
  transformOrigin: 'bottom center',
  transition: `opacity ${motion.duration.fast} ease, transform ${motion.duration.fast} ease`,
  '&[data-state="open"]': {
    opacity: 1,
    transform: 'none',
    '@starting-style': { opacity: 0, transform: 'translateY(2px) scale(0.98)' },
  },
  // Warm group swaps open the next tooltip without a delay, so a fade would
  // make the pair read as two surfaces. Match the instant state change.
  '&[data-instant]': { transition: 'none' },
  '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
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
