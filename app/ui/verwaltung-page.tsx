import { css, type Handle } from 'remix/component'
import { Glyph, type GlyphName } from '../ui/theme/glyph/glyph.tsx'
import { theme } from '../ui/theme/theme.ts'
import { cardLift } from './mixins/card-lift.ts'
import { PageSection } from './page-primitives.tsx'

import { routes } from '../routes.ts'
import type { DashboardStats } from '../data/admin-dashboard.ts'
import { motion } from './theme/motion.ts'

interface VerwaltungDashboardContentProps {
  stats?: DashboardStats
  /** Frame target of the enclosing fragment; omitted on a full document. */
  frameTarget?: string | undefined
}

interface Badge {
  text: string
  danger?: boolean
  /** When set the badge is its own link, e.g. "16 abgelaufen" -> ?status=expired */
  href?: string
}

interface NavCardProps {
  icon: GlyphName
  title: string
  desc: string
  href: string
  frameTarget?: string | undefined
  badges?: Badge[]
}

const cardBaseCss = {
  background: theme.surface.lvl0,
  borderRadius: theme.radius.lg,
  padding: '1.25rem',
  boxShadow: theme.shadow.sm,
  border: '1px solid ' + theme.colors.border.default,
  minWidth: 0,
}

const cardStyle = css(cardBaseCss)

/**
 * Interactive navigation card. The whole surface stays clickable, but the card
 * itself is a <div>: a transparent overlay <a> (labelled with the title) covers
 * it. That is what lets the count badges be independent links — nesting them
 * inside a whole-card <a> would emit invalid interactive content.
 */
const cardNavStyle = css({
  ...cardBaseCss,
  ...cardLift,
  position: 'relative',
  display: 'flex',
  flexDirection: 'column',
})

const cardOverlayStyle = css({
  position: 'absolute',
  inset: 0,
  zIndex: 0,
  borderRadius: theme.radius.lg,
  '&:focus-visible': {
    outline: '2px solid ' + theme.colors.focus.ring,
    outlineOffset: '2px',
  },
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

const cardTitleStyle = css({
  fontSize: theme.fontSize.xl,
  fontWeight: theme.fontWeight.semibold,
  overflowWrap: 'anywhere',
})

const cardDescStyle = css({
  color: theme.colors.text.secondary,
  fontSize: theme.fontSize.md,
  marginBottom: '1rem',
})

const countStyle = css({
  position: 'relative',
  zIndex: 1,
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.space.xs,
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.secondary,
  marginBottom: '1rem',
})

const countBadgeStyle = css({
  display: 'inline-block',
  padding: '0.1rem 0.5rem',
  borderRadius: theme.radius.full,
  backgroundColor: theme.colors.action.secondary.background,
  color: theme.colors.action.secondary.foreground,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
})

const countExpiredStyle = css({
  display: 'inline-block',
  padding: '0.1rem 0.5rem',
  borderRadius: theme.radius.full,
  backgroundColor: theme.colors.action.danger.background,
  color: theme.colors.action.danger.foreground,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
})

const badgeLinkStyle = css({
  textDecoration: 'none',
  '&:hover': { textDecoration: 'underline' },
})

const cardActionStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.space.xs,
  marginTop: 'auto',
  color: theme.colors.brand.accent,
  fontWeight: theme.fontWeight.semibold,
  fontSize: theme.fontSize.md,
})

const toolbarStyle = css({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.space.md,
})

const searchFormStyle = css({
  display: 'flex',
  flex: '1 1 320px',
  maxWidth: '480px',
  gap: theme.space.xs,
})

const searchInputStyle = css({
  flex: 1,
  padding: '0.5rem 0.75rem',
  fontSize: theme.fontSize.md,
  border: '1px solid ' + theme.colors.border.control,
  borderRadius: theme.radius.md,
  background: theme.surface.lvl1,
  color: theme.colors.text.primary,
  '&::placeholder': { color: theme.colors.text.muted },
  '&:focus-visible': {
    outline: 'none',
    borderColor: theme.colors.focus.ring,
    boxShadow: '0 0 0 2px ' + theme.colors.focus.ring,
  },
})

const searchBtnStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.space.xs,
  padding: '0.5rem 1rem',
  background: theme.colors.action.primary.background,
  color: theme.colors.action.primary.foreground,
  border: 'none',
  borderRadius: theme.radius.md,
  fontSize: theme.fontSize.md,
  fontWeight: theme.fontWeight.semibold,
  cursor: 'pointer',
  transition: `background ${motion.duration.slow}`,
  '&:hover': { background: theme.colors.action.primary.backgroundHover },
})

const quickCreateStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.space.xs,
  padding: '0.5rem 1rem',
  color: theme.colors.action.primary.foreground,
  background: theme.colors.action.primary.background,
  textDecoration: 'none',
  borderRadius: theme.radius.md,
  fontSize: theme.fontSize.md,
  fontWeight: theme.fontWeight.semibold,
  transition: `background ${motion.duration.slow}`,
  '&:hover': { background: theme.colors.action.primary.backgroundHover },
})

const attentionBannerStyle = css({
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: theme.space.sm,
  padding: `${theme.space.sm} ${theme.space.md}`,
  border: `1px solid ${theme.colors.warning.border}`,
  borderRadius: theme.radius.md,
  background: theme.colors.warning.background,
  color: theme.colors.warning.foreground,
  fontSize: theme.fontSize.sm,
})

const attentionLinkStyle = css({
  marginLeft: 'auto',
  color: 'inherit',
  fontWeight: theme.fontWeight.semibold,
  textDecoration: 'underline',
  whiteSpace: 'nowrap',
})

// ── KPI tiles (mirrors the /admin dashboard strip) ──

const kpiGridStyle = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
  gap: theme.space.md,
})

const kpiTileStyle = css({
  ...cardBaseCss,
  padding: theme.space.lg,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.space.xs,
})

const kpiTileLinkStyle = css({
  ...cardBaseCss,
  padding: theme.space.lg,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.space.xs,
  color: 'inherit',
  textDecoration: 'none',
  transition: `transform ${motion.duration.base} ease, box-shadow ${motion.duration.base} ease, border-color ${motion.duration.base} ease`,
  '&:hover': {
    transform: 'translateY(-2px)',
    boxShadow: theme.shadow.md,
    borderColor: theme.colors.action.primary.background,
  },
  '&:focus-visible': {
    outline: '2px solid ' + theme.colors.focus.ring,
    outlineOffset: '2px',
  },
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

const navGridStyle = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
  gap: theme.space.xl,
  alignItems: 'start',
})

const sectionLabelStyle = css({
  fontSize: theme.fontSize.sm,
  fontWeight: theme.fontWeight.semibold,
  textTransform: 'uppercase',
  letterSpacing: theme.letterSpacing.meta,
  color: theme.colors.text.muted,
  margin: 0,
})

const exportRowStyle = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.space.md,
  padding: theme.space.sm + ' 0',
  borderBottom: '1px solid ' + theme.colors.border.default,
  '&:last-child': { borderBottom: 'none' },
})

const exportLinkStyle = css({
  color: theme.colors.brand.accent,
  textDecoration: 'none',
  fontWeight: theme.fontWeight.semibold,
  fontSize: theme.fontSize.md,
  '&:hover': {
    textDecoration: 'underline',
  },
})

const exportLabelStyle = css({
  fontSize: theme.fontSize.lg,
  fontWeight: theme.fontWeight.semibold,
})

const exportDescStyle = css({
  color: theme.colors.text.secondary,
  fontSize: theme.fontSize.xs,
})

function formatCount(n: number): string {
  return n.toLocaleString('de-DE')
}

/** A single navigation destination rendered as an interactive card. */
function NavCard(handle: Handle<NavCardProps>) {
  return () => {
    let { icon, title, desc, href, frameTarget, badges } = handle.props
    return (
      <div mix={cardNavStyle}>
        <a href={href} data-rmx-target={frameTarget} aria-label={title} mix={cardOverlayStyle} />
        <span mix={titleRowStyle}>
          <Glyph name={icon} width={20} height={20} mix={iconStyle} />
          <h2 mix={cardTitleStyle}>{title}</h2>
        </span>
        <p mix={cardDescStyle}>{desc}</p>
        {badges && badges.length > 0 ? (
          <div mix={countStyle}>
            {badges.map((b) => {
              let badgeMix = b.danger ? countExpiredStyle : countBadgeStyle
              return b.href ? (
                <a
                  key={b.text}
                  href={b.href}
                  data-rmx-target={frameTarget}
                  mix={[badgeMix, badgeLinkStyle]}
                >
                  {b.text}
                </a>
              ) : (
                <span key={b.text} mix={badgeMix}>
                  {b.text}
                </span>
              )
            })}
          </div>
        ) : null}
        <span mix={cardActionStyle}>
          Öffnen
          <Glyph name="arrowRight" width={14} height={14} />
        </span>
      </div>
    )
  }
}

interface KpiTileProps {
  label: string
  value: string
  hint?: string
  href?: string
  frameTarget?: string | undefined
}

/** A single at-a-glance figure; links to its section when actionable. */
function KpiTile(handle: Handle<KpiTileProps>) {
  return () => {
    let { label, value, hint, href, frameTarget } = handle.props
    let body = (
      <>
        <div mix={kpiLabelStyle}>{label}</div>
        <div mix={kpiValueStyle}>{value}</div>
        {hint ? <div mix={kpiHintStyle}>{hint}</div> : null}
      </>
    )
    return href ? (
      <a href={href} data-rmx-target={frameTarget} mix={kpiTileLinkStyle}>
        {body}
      </a>
    ) : (
      <div mix={kpiTileStyle}>{body}</div>
    )
  }
}

export function VerwaltungDashboardContent(handle: Handle<VerwaltungDashboardContentProps>) {
  return () => {
    let stats = handle.props.stats
    let frameTarget = handle.props.frameTarget
    let pending = formatCount(stats?.appointmentsPending ?? 0)
    let expired = formatCount(stats?.appointmentsExpired ?? 0)
    let offerings = formatCount(stats?.offerings ?? 0)
    let resources = formatCount(stats?.resources ?? 0)
    let configs = formatCount(stats?.offeringConfigs ?? 0)
    let pastOfferings = stats?.offeringsPast ?? 0

    let appointments = routes.verwaltung.appointments.index.href()
    let pendingUrl = appointments + '?status=pending'
    let expiredUrl = appointments + '?status=expired'
    let offeringsUrl = routes.verwaltung.offerings.index.href()
    let offeringsPastUrl = offeringsUrl + '?status=expired'
    let resourcesUrl = routes.verwaltung.resources.index.href()
    let configsUrl = routes.verwaltung.offeringConfigs.index.href()

    return (
      <PageSection
        title="Verwaltung"
        description="Überblick über Termine, Angebote und Ressourcen."
      >
        <div mix={toolbarStyle}>
          <form
            method="GET"
            action={appointments}
            data-rmx-target={frameTarget}
            mix={searchFormStyle}
          >
            <input
              type="search"
              name="filter"
              placeholder="Termine durchsuchen..."
              aria-label="Termine durchsuchen"
              mix={searchInputStyle}
            />
            <button type="submit" mix={searchBtnStyle}>
              <Glyph name="search" width={14} height={14} />
              Suchen
            </button>
          </form>
          <a href={appointments + '?creating=true'} data-rmx-document mix={quickCreateStyle}>
            <Glyph name="add" width={14} height={14} />
            Neuer Termin
          </a>
        </div>

        {pastOfferings > 0 ? (
          <div mix={attentionBannerStyle}>
            <Glyph name="info" width={16} height={16} />
            <span>
              {pastOfferings === 1
                ? '1 vergangener Buchungszeitraum kann aufgeräumt werden.'
                : `${formatCount(pastOfferings)} vergangene Buchungszeiträume können aufgeräumt werden.`}
            </span>
            <a href={offeringsPastUrl} data-rmx-target={frameTarget} mix={attentionLinkStyle}>
              Aufräumen
            </a>
          </div>
        ) : null}

        <div mix={kpiGridStyle}>
          <KpiTile
            label="Kommende Termine"
            value={pending}
            hint="ab heute"
            href={pendingUrl}
            frameTarget={frameTarget}
          />
          <KpiTile
            label="Abgelaufene Termine"
            value={expired}
            hint="vor heute"
            href={expiredUrl}
            frameTarget={frameTarget}
          />
          <KpiTile
            label="Angebote"
            value={offerings}
            hint="Buchungszeiträume"
            href={offeringsUrl}
            frameTarget={frameTarget}
          />
          <KpiTile
            label="Ressourcen"
            value={resources}
            hint="verfügbare Ressourcen"
            href={resourcesUrl}
            frameTarget={frameTarget}
          />
          <KpiTile
            label="Konfigurationen"
            value={configs}
            hint="Zeitraster-Regeln"
            href={configsUrl}
            frameTarget={frameTarget}
          />
        </div>

        <p mix={sectionLabelStyle}>Schnellzugriff</p>

        <div mix={navGridStyle}>
          <NavCard
            icon="calendar"
            title="Termine"
            desc="Termine und Buchungen verwalten."
            href={appointments}
            frameTarget={frameTarget}
            badges={[
              { text: pending + ' kommend', href: pendingUrl },
              { text: expired + ' abgelaufen', danger: true, href: expiredUrl },
            ]}
          />

          <NavCard
            icon="clock"
            title="Angebote"
            desc="Angebote und Buchungszeiträume verwalten."
            href={offeringsUrl}
            frameTarget={frameTarget}
            badges={[{ text: offerings + ' Buchungszeiträume', href: offeringsUrl }]}
          />

          <NavCard
            icon="cog"
            title="Ressourcen"
            desc="Ressourcen anlegen und verwalten."
            href={resourcesUrl}
            frameTarget={frameTarget}
            badges={[{ text: resources + ' Ressourcen', href: resourcesUrl }]}
          />

          <NavCard
            icon="edit"
            title="Angebotskonfigurationen"
            desc="Zeitraster-Konfigurationen für Ressourcen."
            href={configsUrl}
            frameTarget={frameTarget}
            badges={[{ text: configs + ' konfiguriert', href: configsUrl }]}
          />

          <NavCard
            icon="info"
            title="Monatsauswertung"
            desc="Termine pro Benutzer nach Monat auswerten."
            href={routes.verwaltung.report1.index.href()}
            frameTarget={frameTarget}
          />

          <div id="exporte" mix={cardStyle}>
            <span mix={titleRowStyle}>
              <Glyph name="open" width={20} height={20} mix={iconStyle} />
              <h2 mix={cardTitleStyle}>Exporte & Berichte</h2>
            </span>
            <p mix={cardDescStyle}>Termine und Benutzer als PDF/Export herunterladen.</p>
            <div>
              <div mix={exportRowStyle}>
                <div>
                  <div mix={exportLabelStyle}>Alle Termine</div>
                  <div mix={exportDescStyle}>Gesamte Buchungsliste als PDF.</div>
                </div>
                <a
                  href={routes.verwaltung.pdf.index.href()}
                  data-rmx-document
                  mix={exportLinkStyle}
                >
                  PDF
                </a>
              </div>
              <div mix={exportRowStyle}>
                <div>
                  <div mix={exportLabelStyle}>Benutzerübersicht</div>
                  <div mix={exportDescStyle}>Alle Benutzer mit Terminsumme als PDF.</div>
                </div>
                <a
                  href={routes.verwaltung.usersPdf.index.href()}
                  data-rmx-document
                  mix={exportLinkStyle}
                >
                  PDF
                </a>
              </div>
              <div mix={exportRowStyle}>
                <div>
                  <div mix={exportLabelStyle}>Benutzer im Zeitraum</div>
                  <div mix={exportDescStyle}>Benutzer mit Terminen in einem Zeitraum als PDF.</div>
                </div>
                <a
                  href={routes.verwaltung.usersExport.index.href()}
                  data-rmx-target={frameTarget}
                  mix={exportLinkStyle}
                >
                  Export
                </a>
              </div>
            </div>
          </div>
        </div>
      </PageSection>
    )
  }
}
