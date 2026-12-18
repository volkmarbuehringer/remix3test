import type { Handle, RemixNode } from 'remix/component'
import { createRoot, css, on } from 'remix/component'
import { animateEntrance, spring } from '@remix-run/ui/animation'
import { entrance } from '../utils/motion.ts'
import { theme } from '../ui/theme/theme.ts'

type ErrorCardProps = {
  eyebrow: string
  title: string
  message: string
  action?: RemixNode
  animated?: boolean
}

function ErrorCard(handle: Handle<ErrorCardProps>) {
  return () => {
    let { eyebrow, title, message, action, animated } = handle.props
    return (
      <div mix={animated ? [cardCss, animateEntrance(entrance(cardEntranceConfig))] : cardCss}>
        <p mix={eyebrowCss}>{eyebrow}</p>
        <h1 mix={titleCss}>{title}</h1>
        <p mix={messageCss}>{message}</p>
        {action}
      </div>
    )
  }
}

const pageCss = css({
  minHeight: '100vh',
  display: 'grid',
  placeItems: 'center',
  padding: theme.space.xxl,
  background: theme.surface.lvl0,
  color: theme.colors.text.primary,
})

const cardCss = css({
  width: '100%',
  maxWidth: '560px',
  padding: `${theme.space.xxl} ${theme.space.xl}`,
  background: theme.surface.lvl1,
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.xl,
  boxShadow: theme.shadow.lg,
})

/**
 * Entrance config for the fatal/error card. `entrance()` is evaluated at the
 * mix site so a mid-session reduced-motion change is read at insertion; WAAPI
 * ignores the shell's CSS guard.
 */
const cardEntranceConfig = {
  opacity: 0,
  transform: 'translateY(-14px) scale(0.97)',
  ...spring('smooth'),
  // Fade on a short tween while the translate/scale keeps the spring (#12220).
  transition: { opacity: { duration: 120, easing: 'ease-out' } },
} as const

const eyebrowCss = css({
  margin: `0 0 ${theme.space.md}`,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  letterSpacing: theme.letterSpacing.wide,
  textTransform: 'uppercase',
  color: theme.colors.text.muted,
})

const titleCss = css({
  margin: `0 0 ${theme.space.md}`,
  fontSize: theme.fontSize.displaySm,
  lineHeight: theme.lineHeight.tight,
  fontWeight: theme.fontWeight.bold,
})

const messageCss = css({
  margin: '0',
  fontSize: theme.fontSize.lg,
  lineHeight: theme.lineHeight.relaxed,
  color: theme.colors.text.secondary,
})

const reloadButtonCss = css({
  marginTop: theme.space.xl,
  padding: `${theme.space.md} ${theme.space.lg}`,
  border: 'none',
  borderRadius: theme.radius.full,
  background: theme.colors.action.primary.background,
  color: theme.colors.action.primary.foreground,
  fontSize: theme.fontSize.md,
  fontWeight: theme.fontWeight.semibold,
  lineHeight: theme.lineHeight.none,
  cursor: 'pointer',
  '&:hover': {
    background: theme.colors.action.primary.backgroundHover,
  },
})

const actionLinkCss = css({
  display: 'inline-flex',
  marginTop: theme.space.xl,
  padding: `${theme.space.md} ${theme.space.lg}`,
  borderRadius: theme.radius.full,
  background: theme.colors.action.primary.background,
  color: theme.colors.action.primary.foreground,
  fontSize: theme.fontSize.md,
  fontWeight: theme.fontWeight.semibold,
  lineHeight: theme.lineHeight.none,
  textDecoration: 'none',
  '&:hover': {
    background: theme.colors.action.primary.backgroundHover,
  },
})

export { ErrorCard, actionLinkCss }

export function renderFatalError(message: string) {
  createRoot(document.body).render(
    <div mix={pageCss}>
      <ErrorCard
        eyebrow="Unexpected Error"
        title="Something went wrong"
        message={message}
        animated
        action={
          <button
            mix={[
              reloadButtonCss,
              on('click', () => {
                window.location.reload()
              }),
            ]}
          >
            Reload the page
          </button>
        }
      />
    </div>,
  )
}
