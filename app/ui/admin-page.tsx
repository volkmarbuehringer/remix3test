import type { Handle } from 'remix/component'
import { css, Frame } from 'remix/component'
import { Glyph, type GlyphName } from './theme/glyph/glyph.tsx'
import { theme } from '../ui/theme/theme.ts'
import { cardLift } from './mixins/card-lift.ts'
import { FrameFallback } from './frame-fallback.browser.tsx'

import { frames, routes } from '../routes.ts'
import type { DashboardStats } from '../data/admin-dashboard.ts'
import { adminNavLabel } from './navigation.ts'

interface AdminDashboardContentProps {
  stats?: DashboardStats
  /** Frame target of the enclosing fragment; omitted on a full document. */
  frameTarget?: string | undefined
}

interface NavCardProps {
  icon: GlyphName
  title: string
  desc: string
  href: string
  frameTarget?: string | undefined
}

function formatCount(n: number): string {
  return n.toLocaleString('de-DE')
}

// ── Card base ───────────────────────────────────────────────────

const cardBaseCss = {
  background: theme.surface.lvl0,
  borderRadius: theme.radius.lg,
  padding: '1.5rem',
  boxShadow: theme.shadow.sm,
  border: `1px solid ${theme.colors.border.default}`,
}

/** Whole-card navigation link — the entire card is the hit target. */
const cardLinkStyle = css({
  ...cardBaseCss,
  ...cardLift,
  display: 'flex',
  flexDirection: 'column',
  color: 'inherit',
  textDecoration: 'none',
  '&:focus-visible': {
    outline: `2px solid ${theme.colors.focus.ring}`,
    outlineOffset: '2px',
  },
})

const pageHeaderStyle = css({
  marginBottom: theme.space.md,
})

const headingStyle = css({
  fontSize: theme.fontSize.xl,
  lineHeight: theme.lineHeight.tight,
  fontWeight: theme.fontWeight.semibold,
  margin: 0,
})

const subtitleStyle = css({
  color: theme.colors.text.secondary,
  fontSize: theme.fontSize.sm,
  marginTop: theme.space.xs,
})

const sectionTitleStyle = css({
  fontSize: theme.fontSize.sm,
  fontWeight: theme.fontWeight.semibold,
  textTransform: 'uppercase',
  letterSpacing: theme.letterSpacing.meta,
  color: theme.colors.text.muted,
  margin: `0 0 ${theme.space.md}`,
})

// ── KPI stat tiles ──────────────────────────────────────────────

const kpiGridStyle = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
  gap: theme.space.md,
  marginBottom: theme.space.lg,
})

const kpiTileStyle = css({
  ...cardBaseCss,
  padding: theme.space.lg,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.space.xs,
})

const kpiLabelStyle = css({
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.muted,
  fontWeight: theme.fontWeight.medium,
})

const kpiValueStyle = css({
  fontSize: theme.fontSize.xxl,
  fontWeight: theme.fontWeight.bold,
  color: theme.colors.text.primary,
  fontVariantNumeric: 'tabular-nums',
  lineHeight: theme.lineHeight.tight,
})

const kpiHintStyle = css({
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.muted,
})

const kpiValueDangerStyle = css({
  color: theme.surface.dangerText,
})

const kpiValueSuccessStyle = css({
  // success.background is the pale tile fill (#f0fdf4); using it as text made
  // the value ~1.05:1 on the card in light mode (and just as unreadable in dark).
  // success.foreground is the token intended for text: dark green / light green.
  color: theme.colors.success.foreground,
})

// ── Navigation cards ────────────────────────────────────────────

const navGridStyle = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
  gap: theme.space.md,
  marginBottom: theme.space.lg,
})

const titleRowStyle = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.sm,
  marginBottom: '0.5rem',
})

const iconStyle = css({
  color: theme.colors.brand.accent,
  flexShrink: 0,
})

const navTitleStyle = css({
  fontSize: theme.fontSize.xl,
  fontWeight: theme.fontWeight.semibold,
  margin: 0,
})

const navDescStyle = css({
  color: theme.colors.text.secondary,
  fontSize: theme.fontSize.md,
  margin: `0 0 ${theme.space.lg}`,
})

const navActionStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.space.xs,
  marginTop: 'auto',
  color: theme.colors.brand.accent,
  fontWeight: theme.fontWeight.semibold,
  fontSize: theme.fontSize.md,
})

// ── Frame sections ──────────────────────────────────────────────

const frameGridStyle = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))',
  gap: theme.space.xl,
})

/**
 * Reserves the height of a deferred dashboard card.
 *
 * Both frames below the fold use the runtime's built-in lazy loading, so the
 * server ships this slot instead of the resolved card. 15.5rem is the measured
 * card height in the dashboard's two-column desktop layout (1280×720) — enough
 * to keep the section from collapsing and reflowing the page when the frame
 * lands. Wider cards with wrapped stat tiles can still exceed it; this is a
 * floor, not a fixed height.
 */
const deferredSlotStyle = css({
  minHeight: '15.5rem',
})

/** A single navigation destination rendered as a fully clickable card. */
function NavCard(handle: Handle<NavCardProps>) {
  return () => {
    let { icon, title, desc, href, frameTarget } = handle.props
    return (
      <a href={href} data-rmx-target={frameTarget} mix={cardLinkStyle}>
        <div mix={titleRowStyle}>
          <Glyph name={icon} width={20} height={20} mix={iconStyle} />
          <h2 mix={navTitleStyle}>{title}</h2>
        </div>
        <p mix={navDescStyle}>{desc}</p>
        <span mix={navActionStyle}>
          Öffnen
          <Glyph name="arrowRight" width={14} height={14} />
        </span>
      </a>
    )
  }
}

/** A single at-a-glance figure shown in the KPI strip. */
function KpiTile(
  handle: Handle<{
    label: string
    value: string
    hint?: string
    kind?: 'normal' | 'danger' | 'success'
  }>,
) {
  return () => {
    let { label, value, hint, kind } = handle.props
    let valueClass =
      kind === 'danger' ? kpiValueDangerStyle : kind === 'success' ? kpiValueSuccessStyle : null

    return (
      <div mix={kpiTileStyle}>
        <div mix={kpiLabelStyle}>{label}</div>
        <div mix={[kpiValueStyle, valueClass].filter(Boolean)}>{value}</div>
        {hint ? <div mix={kpiHintStyle}>{hint}</div> : null}
      </div>
    )
  }
}

export function AdminDashboardContent(handle: Handle<AdminDashboardContentProps>) {
  return () => {
    let stats = handle.props.stats
    let frameTarget = handle.props.frameTarget
    let pending = formatCount(stats?.appointmentsPending ?? 0)
    let expired = formatCount(stats?.appointmentsExpired ?? 0)
    let offerings = formatCount(stats?.offerings ?? 0)
    let resources = formatCount(stats?.resources ?? 0)
    let configs = formatCount(stats?.offeringConfigs ?? 0)

    let navCards: NavCardProps[] = [
      {
        icon: 'chat',
        title: adminNavLabel('chatlog'),
        desc: 'Zeigt den Verlauf der KI-Konversationen aus Chat und Agent.',
        href: routes.admin.chatlog.index.href(),
      },
      {
        icon: 'menu',
        title: adminNavLabel('lists'),
        desc: 'Listeneinträge aus der gesamten App anzeigen und verwalten.',
        href: routes.admin.lists.index.href(),
      },
      {
        icon: 'shield',
        title: adminNavLabel('support'),
        desc: 'Frage zu Benutzern, Terminen und Systemdaten.',
        href: routes.admin.supportAgent.index.href(),
      },
      {
        icon: 'user',
        title: adminNavLabel('clients'),
        desc: 'CRUD-Tabelle mit Paginierung, Sortierung und Filterung.',
        href: routes.admin.clients.index.href(),
      },
    ]

    return (
      <div>
        <div mix={pageHeaderStyle}>
          <h1 mix={headingStyle}>Dashboard</h1>
          <p mix={subtitleStyle}>Überblick über Termine, Angebote und Systemdaten.</p>
        </div>

        {/* At-a-glance business figures — driven by real database counts */}
        <div mix={kpiGridStyle}>
          <KpiTile label="Ausstehende Termine" value={pending} kind="success" hint="ab heute" />
          <KpiTile label="Abgelaufene Termine" value={expired} kind="danger" hint="vor heute" />
          <KpiTile label="Angebote" value={offerings} hint="Buchungszeiträume" />
          <KpiTile label="Ressourcen" value={resources} hint="verfügbare Ressourcen" />
          <KpiTile label="Konfigurationen" value={configs} hint="Zeitraster-Regeln" />
        </div>

        {/* Quick access — whole-card links to the main sections */}
        <p mix={sectionTitleStyle}>Schnellzugriff</p>
        <div mix={navGridStyle}>
          {navCards.map((card) => (
            <NavCard key={card.title} {...card} frameTarget={frameTarget} />
          ))}
        </div>

        {/* Frame-based dashboard sections. Both are below the fold, so they use
            the runtime's built-in lazy loading: only the reserved-height
            fallback ships, and each fragment is fetched once when the section
            enters the page scroller's viewport. They stay eager-under-lazy — an
            ancestor reload still refreshes them and the loaded content stays
            mounted. Trade-off: without JS these two cards show the fallback's
            noscript copy; every other dashboard figure is server-rendered. */}
        <p mix={sectionTitleStyle}>System & Aktivität</p>
        <div mix={frameGridStyle}>
          <div>
            <Frame
              name={frames.adminStats}
              src={routes.admin.fragments.stats.href()}
              loading="lazy"
              fallback={
                <div mix={deferredSlotStyle}>
                  <FrameFallback
                    label="Server-Statistiken werden geladen…"
                    name={frames.adminStats}
                  />
                </div>
              }
            />
          </div>

          <div>
            <Frame
              name={frames.adminRecentActivity}
              src={routes.admin.fragments.recentActivity.href()}
              loading="lazy"
              fallback={
                <div mix={deferredSlotStyle}>
                  <FrameFallback
                    label="Letzte Aktivitäten werden geladen…"
                    name={frames.adminRecentActivity}
                  />
                </div>
              }
            />
          </div>
        </div>
      </div>
    )
  }
}
