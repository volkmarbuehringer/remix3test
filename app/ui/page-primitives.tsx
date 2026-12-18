import { css } from 'remix/component'
import type { Handle, RemixNode, MixValue } from 'remix/component'
import { theme } from '../ui/theme/theme.ts'

interface PageSectionProps {
  children: RemixNode
  description?: string
  title?: string
  /** Tighter header-to-content gap (8px instead of 16px). Used by the
   *  Verwaltung grids so more table rows fit above the fold. */
  compact?: boolean
  /** Optional extra styles merged with `sectionCss` (e.g. `flex: '1 1 0'` so a
   *  viewport-bounded page's content can fill the remaining height). */
  mix?: MixValue<HTMLElement>
}

export function PageSection(handle: Handle<PageSectionProps>) {
  return () => {
    let { children, description, title, compact, mix } = handle.props
    return (
      <section mix={[compact ? sectionCompactCss : sectionCss, mix].filter(Boolean)}>
        {title || description ? (
          <div mix={sectionHeaderCss}>
            {title ? <h1 mix={sectionTitleCss}>{title}</h1> : null}
            {description ? <p mix={sectionDescriptionCss}>{description}</p> : null}
          </div>
        ) : null}
        {children}
      </section>
    )
  }
}

// ── Shared CSS primitives ──

export const panelCss = css({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.space.md,
  padding: theme.space.lg,
  border: `1px solid ${theme.colors.border.subtle}`,
  borderRadius: theme.radius.lg,
  backgroundColor: theme.surface.lvl0,
  boxShadow: theme.shadow.xs,
  // The author `display` above beats the UA `[hidden]{display:none}` rule, so
  // anything toggled via the `hidden` attribute (e.g. inactive settings tabs)
  // needs this nested guard in the same descriptor to actually hide.
  '&[hidden]': { display: 'none' },
})

export const bodyTextCss = css({
  margin: 0,
  fontSize: theme.fontSize.sm,
  lineHeight: theme.lineHeight.relaxed,
  color: theme.colors.text.secondary,
})

// ── Private CSS for primitives ──

const sectionCss = css({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.space.lg,
})

const sectionCompactCss = css({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.space.sm,
})

const sectionHeaderCss = css({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.space.xs,
  maxWidth: '48rem',
})

const sectionTitleCss = css({
  margin: 0,
  fontSize: theme.fontSize.xl,
  lineHeight: theme.lineHeight.tight,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.primary,
})

const sectionDescriptionCss = css({
  margin: 0,
  fontSize: theme.fontSize.sm,
  lineHeight: theme.lineHeight.relaxed,
  color: theme.colors.text.secondary,
})
