import { css } from 'remix/component'
import type { Handle } from 'remix/component'
import { theme } from '../ui/theme/theme.ts'
import { Glyph } from '../ui/theme/glyph/glyph.tsx'
import { legal, routes } from '../routes.ts'
import { MainNav } from './main-nav.tsx'
import { accentText, amber, emerald, rose } from './home-colors.ts'
import { media } from './theme/breakpoints.ts'
import { motion } from './theme/motion.ts'

export function HomePage() {
  return () => (
    <div mix={rootCss}>
      <MainNav />
      <main mix={mainCss}>
        <HeroSection />
        <AiSection />
        <ValueStrip />
      </main>
      <MiniFooter />
    </div>
  )
}

function HeroSection() {
  return () => (
    <section mix={heroSectionCss}>
      <div mix={heroContentCss}>
        <div mix={heroLabelCss}>
          <span mix={heroLabelDotCss} />
          Neu — Verwaltung, die begeistert
        </div>
        <h1 mix={heroTitleCss}>
          Verwaltung, <span mix={heroTitleAccentCss}>die begeistert</span>
        </h1>
        <div mix={heroDividerCss} />
        <p mix={heroDescCss}>
          newapp vereint Terminplanung, Kundenmanagement und intelligente KI-Assistenz in einer
          Plattform, die dein Team lieben wird.
        </p>
        <div mix={heroBtnGroupCss}>
          <a href={routes.auth.register.index.href()} mix={heroBtnCss}>
            <span>Kostenlos starten</span>
            <Glyph name="arrowRight" width={16} height={16} />
          </a>
          <a href={routes.auth.login.index.href()} mix={heroGhostBtnCss}>
            Ich habe bereits ein Konto
          </a>
        </div>
        <ul mix={trustListCss}>
          {['KI-Assistenz inklusive', 'DSGVO-konform', 'Keine Tracker Dritter'].map((item) => (
            <li key={item} mix={trustItemCss}>
              <Glyph name="check" width={14} height={14} mix={trustCheckGlyphCss} />
              {item}
            </li>
          ))}
        </ul>
      </div>

      <div mix={heroVisualCss} aria-hidden="true">
        <div mix={heroMockupCss}>
          <div mix={mockupHeaderCss}>
            <div mix={mockupDotsCss}>
              <span mix={[mockupDotCss, mockupDotRoseCss]} />
              <span mix={[mockupDotCss, mockupDotAmberCss]} />
              <span mix={[mockupDotCss, mockupDotEmeraldCss]} />
            </div>
            <span mix={mockupTitleCss}>Dashboard</span>
          </div>
          <div mix={mockupBodyCss}>
            <StatBar
              label="Termine heute"
              value="8"
              color={theme.colors.brand.background}
              textColor={theme.colors.brand.accent}
            />
            <StatBar label="Offen" value="3" color={amber} textColor={accentText.amber} />
            <StatBar label="Erledigt" value="5" color={emerald} textColor={accentText.emerald} />
            <div mix={mockupGridCss}>
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} mix={mockupCellCss} />
              ))}
            </div>
          </div>
        </div>
        <div mix={heroFloatingBadge1Css}>
          <Glyph name="check" width={14} height={14} mix={heroBadge1GlyphCss} />
          KI-gestützt
        </div>
        <div mix={heroFloatingBadge2Css}>
          <Glyph name="calendar" width={14} height={14} mix={heroBadge2GlyphCss} />
          Termine sync
        </div>
      </div>
    </section>
  )
}

function StatBar(
  handle: Handle<{ label: string; value: string; color: string; textColor: string }>,
) {
  return () => {
    let { label, value, color, textColor } = handle.props
    return (
      <div mix={statBarRowCss}>
        <span mix={statBarLabelCss}>{label}</span>
        <div mix={statBarTrackCss}>
          <div
            mix={[statBarFillCss, css({ width: `${Number(value) * 10}%`, background: color })]}
          />
        </div>
        <span mix={[statBarValueCss, css({ color: textColor })]}>{value}</span>
      </div>
    )
  }
}

function AiSection() {
  return () => {
    let features = [
      {
        glyph: 'chat' as const,
        title: 'Buchen im Gespräch',
        desc: 'Kundinnen und Kunden nennen Wunsch und Zeitraum in normaler Sprache — die Assistenz findet Leistung, Ressource und freien Slot.',
        tint: theme.colors.brand.subtle,
        text: theme.colors.brand.accent,
      },
      {
        glyph: 'zap' as const,
        title: 'Abläufe im Hintergrund',
        desc: 'Bestätigungen, Erinnerungen und Absagen laufen als Workflows weiter und landen als Benachrichtigung im Postfach.',
        tint: `${amber}1a`,
        text: accentText.amber,
      },
      {
        glyph: 'shield' as const,
        title: 'Freigabe vor kritischen Aktionen',
        desc: 'Löschen oder Sperren wartet auf deine Bestätigung, bevor die Assistenz etwas Unumkehrbares ausführt.',
        tint: `${emerald}1a`,
        text: accentText.emerald,
      },
    ]
    return (
      <section mix={aiSectionCss} aria-labelledby="ki-assistenz">
        <div mix={aiHeaderCss}>
          <span mix={aiEyebrowCss}>KI-Assistenz</span>
          <h2 id="ki-assistenz" mix={aiTitleCss}>
            Assistenz, die mitdenkt — und trotzdem dir gehört
          </h2>
          <p mix={aiLeadCss}>
            Beschreibe deinen Wunsch in normaler Sprache. Die Assistenz übernimmt Suche, Buchung und
            Nachfassen; kritische Schritte bleiben in deiner Hand.
          </p>
        </div>
        <div mix={aiGridCss}>
          {features.map((f) => (
            <article key={f.title} mix={aiCardCss}>
              <div mix={[aiIconCss, css({ background: f.tint, color: f.text })]}>
                <Glyph name={f.glyph} width={20} height={20} />
              </div>
              <div mix={aiCardBodyCss}>
                <h3 mix={aiCardTitleCss}>{f.title}</h3>
                <p mix={aiCardDescCss}>{f.desc}</p>
              </div>
            </article>
          ))}
        </div>
      </section>
    )
  }
}

function ValueStrip() {
  return () => {
    let items = [
      {
        glyph: 'zap' as const,
        title: 'Blitzschnell',
        desc: 'Ohne Neuladen, ohne Wartezeit',
        tint: theme.colors.brand.subtle,
        text: theme.colors.brand.accent,
      },
      {
        glyph: 'shield' as const,
        title: 'Sicher & DSGVO',
        desc: 'Europäische Server, volle Kontrolle',
        tint: `${emerald}1a`,
        text: accentText.emerald,
      },
      {
        glyph: 'calendar' as const,
        title: 'Termine',
        desc: 'Intelligente Planung & Erinnerungen',
        tint: `${amber}1a`,
        text: accentText.amber,
      },
    ]
    return (
      <div mix={valueStripCss}>
        {items.map((it) => (
          <div key={it.title} mix={valueStripItemCss}>
            <div mix={[valueStripIconCss, css({ background: it.tint, color: it.text })]}>
              <Glyph name={it.glyph} width={18} height={18} />
            </div>
            <div mix={valueStripTextCss}>
              <span mix={valueStripTitleCss}>{it.title}</span>
              <span mix={valueStripDescCss}>{it.desc}</span>
            </div>
          </div>
        ))}
      </div>
    )
  }
}

function MiniFooter() {
  return () => (
    <footer mix={miniFooterCss}>
      <nav mix={miniFooterNavCss} aria-label="Rechtliches">
        <a href={legal.impressum.href()} mix={miniFooterLinkCss}>
          Impressum
        </a>
        <a href={legal.datenschutz.href()} mix={miniFooterLinkCss}>
          Datenschutz
        </a>
        <a href="mailto:hallo@newapp.example" mix={miniFooterLinkCss}>
          Kontakt
        </a>
      </nav>
      <p mix={miniFooterTextCss}>&copy; {new Date().getFullYear()} newapp.</p>
    </footer>
  )
}

// ── CSS ──

const rootCss = css({
  display: 'flex',
  flexDirection: 'column',
  flex: 1,
  minHeight: '100vh',
  background: theme.surface.lvl0,
  fontFamily: theme.fontFamily.display,
})

const mainCss = css({
  flex: 1,
  display: 'flex',
  flexDirection: 'column',
  // The landing content is designed to fit a 1440x900 viewport. Evenly
  // distributing leftover height keeps the sections balanced on taller
  // screens without adding top/bottom slack on the target viewport.
  justifyContent: 'space-evenly',
  gap: theme.space.xl,
  width: '100%',
  maxWidth: '1100px',
  margin: '0 auto',
  padding: `${theme.space.xl} ${theme.space.xxl}`,
  boxSizing: 'border-box',
})

// ── Hero ──

const heroSectionCss = css({
  display: 'grid',
  // A slightly wider copy column keeps the headline on one line at desktop
  // widths, which removes a full line of hero height.
  gridTemplateColumns: 'minmax(0, 1.75fr) minmax(0, 1fr)',
  gap: theme.space.xxl,
  alignItems: 'center',
  [media.lower.lg]: {
    gridTemplateColumns: '1fr',
    gap: theme.space.xl,
  },
})

const heroContentCss = css({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.space.md,
})

const heroLabelCss = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '0.5rem',
  padding: '0.25rem 0.75rem',
  borderRadius: theme.radius.full,
  background: theme.colors.brand.subtle,
  color: theme.colors.brand.accent,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  letterSpacing: theme.letterSpacing.meta,
  textTransform: 'uppercase',
  width: 'fit-content',
  border: `1px solid ${theme.colors.border.default}`,
})

const heroLabelDotCss = css({
  width: '6px',
  height: '6px',
  borderRadius: theme.radius.full,
  background: theme.colors.brand.background,
  animation: 'pulse-dim 2s ease-in-out infinite',
})

const heroTitleCss = css({
  margin: 0,
  fontSize: theme.fontSize.displayMd,
  fontWeight: theme.fontWeight.bold,
  lineHeight: theme.lineHeight.tight,
  letterSpacing: theme.letterSpacing.tight,
  color: theme.colors.text.primary,
  [media.lower.xl]: {
    fontSize: theme.fontSize.displaySm,
  },
})

// Keep the headline a solid colour. A gradient-clipped span is lost after
// client-style adoption when the gradient is built from CSS variables (the
// adopted rule drops the `background` shorthand), which left this line
// transparent while the rest of the heading remained visible.
const heroTitleAccentCss = css({
  color: theme.colors.brand.accent,
})

const heroDividerCss = css({
  width: '60px',
  height: '3px',
  borderRadius: theme.radius.full,
  background: theme.colors.brand.background,
})

const heroDescCss = css({
  margin: 0,
  fontSize: theme.fontSize.lg,
  lineHeight: theme.lineHeight.relaxed,
  color: theme.colors.text.secondary,
  maxWidth: '560px',
})

const heroBtnGroupCss = css({
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.space.md,
})

const heroBtnCss = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '0.5rem',
  padding: '0.75rem 1.5rem',
  borderRadius: theme.radius.lg,
  background: theme.colors.action.primary.background,
  color: theme.colors.action.primary.foreground,
  textDecoration: 'none',
  fontSize: theme.fontSize.md,
  fontWeight: theme.fontWeight.semibold,
  transition: `transform ${motion.duration.slow} ease, box-shadow ${motion.duration.slow} ease, background-color ${motion.duration.slow} ease`,
  boxShadow: theme.shadow.sm,
  '&:hover': {
    transform: 'translateY(-2px)',
    boxShadow: theme.shadow.md,
    background: theme.colors.action.primary.backgroundHover,
  },
})

const heroGhostBtnCss = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '0.5rem',
  padding: '0.75rem 1.25rem',
  borderRadius: theme.radius.lg,
  color: theme.colors.text.secondary,
  textDecoration: 'none',
  fontSize: theme.fontSize.md,
  fontWeight: theme.fontWeight.medium,
  border: `1px solid ${theme.colors.border.default}`,
  transition: `color ${motion.duration.base} ease, border-color ${motion.duration.base} ease, background-color ${motion.duration.base} ease`,
  '&:hover': {
    color: theme.colors.text.primary,
    borderColor: theme.colors.border.strong,
    background: theme.surface.lvl1,
  },
})

const trustListCss = css({
  display: 'flex',
  flexWrap: 'wrap',
  gap: `${theme.space.sm} ${theme.space.lg}`,
  margin: `${theme.space.md} 0 0`,
  padding: `${theme.space.md} 0 0`,
  borderTop: `1px solid ${theme.colors.border.subtle}`,
  listStyle: 'none',
})

const trustItemCss = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '0.375rem',
  fontSize: theme.fontSize.sm,
  color: theme.colors.text.secondary,
})

// The check glyph inside a trust list item. Static accent, so a css() rule
// (collected into the head) rather than an inline style attribute.
const trustCheckGlyphCss = css({
  color: accentText.emerald,
})

// ── Hero visual ──

const heroVisualCss = css({
  position: 'relative',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  minHeight: '260px',
  [media.lower.lg]: {
    minHeight: '240px',
  },
})

const heroMockupCss = css({
  position: 'relative',
  width: '100%',
  maxWidth: '380px',
  borderRadius: theme.radius.xl,
  overflow: 'hidden',
  border: `1px solid ${theme.colors.border.subtle}`,
  background: theme.surface.lvl1,
  boxShadow: theme.shadow.lg,
  transform: 'perspective(1000px) rotateY(-3deg) rotateX(2deg)',
  transition: `transform ${motion.duration.slow} ${motion.easing.standard}`,
  '&:hover': { transform: 'perspective(1000px) rotateY(0deg) rotateX(0deg)' },
})

const mockupHeaderCss = css({
  display: 'flex',
  alignItems: 'center',
  gap: '0.5rem',
  padding: '0.625rem 0.75rem',
  borderBottom: `1px solid ${theme.colors.border.subtle}`,
  background: theme.surface.lvl2,
})

const mockupDotsCss = css({
  display: 'flex',
  gap: '5px',
})

const mockupDotCss = css({
  width: '8px',
  height: '8px',
  borderRadius: theme.radius.full,
})

// Static window-dot accents for the hero mockup. Combined with mockupDotCss
// through a mix array.
const mockupDotRoseCss = css({
  background: rose,
})

const mockupDotAmberCss = css({
  background: amber,
})

const mockupDotEmeraldCss = css({
  background: emerald,
})

const mockupTitleCss = css({
  fontSize: theme.fontSize.xxs,
  fontWeight: theme.fontWeight.semibold,
  color: accentText.muted,
  letterSpacing: theme.letterSpacing.meta,
  textTransform: 'uppercase',
})

const mockupBodyCss = css({
  display: 'flex',
  flexDirection: 'column',
  gap: '0.75rem',
  padding: '1rem',
})

const statBarRowCss = css({
  display: 'flex',
  alignItems: 'center',
  gap: '0.5rem',
})

const statBarLabelCss = css({
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.secondary,
  width: '80px',
  flexShrink: 0,
})

const statBarTrackCss = css({
  flex: 1,
  height: '6px',
  borderRadius: theme.radius.full,
  background: theme.surface.lvl3,
  overflow: 'hidden',
})

const statBarFillCss = css({
  height: '100%',
  borderRadius: theme.radius.full,
  transition: `width ${motion.duration.slow} ${motion.easing.standard}`,
})

const statBarValueCss = css({
  fontSize: theme.fontSize.sm,
  fontWeight: theme.fontWeight.bold,
  width: '20px',
  textAlign: 'right',
})

const mockupGridCss = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(3, 1fr)',
  gap: '0.375rem',
  marginTop: '0.5rem',
})

const mockupCellCss = css({
  height: '24px',
  borderRadius: theme.radius.sm,
  background: theme.surface.lvl3,
})

const heroFloatingBadge1Css = css({
  position: 'absolute',
  top: '10%',
  right: '-5%',
  display: 'inline-flex',
  alignItems: 'center',
  gap: '0.375rem',
  padding: '0.375rem 0.75rem',
  borderRadius: theme.radius.full,
  background: theme.surface.lvl1,
  border: `1px solid ${theme.colors.border.subtle}`,
  boxShadow: theme.shadow.sm,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  color: accentText.emerald,
  animation: 'float 5s ease-in-out infinite',
  [media.lower.xl]: {
    right: 0,
  },
})

const heroFloatingBadge2Css = css({
  position: 'absolute',
  bottom: '20%',
  left: '-8%',
  display: 'inline-flex',
  alignItems: 'center',
  gap: '0.375rem',
  padding: '0.375rem 0.75rem',
  borderRadius: theme.radius.full,
  background: theme.surface.lvl1,
  border: `1px solid ${theme.colors.border.subtle}`,
  boxShadow: theme.shadow.sm,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.brand.accent,
  animation: 'float 6s ease-in-out infinite 1s',
  [media.lower.xl]: {
    left: 0,
  },
})

// Decorative accent glyphs inside the hero floating badges (aria-hidden).
const heroBadge1GlyphCss = css({
  color: emerald,
})

const heroBadge2GlyphCss = css({
  color: theme.colors.brand.accent,
})

// ── KI-Assistenz ──

const aiSectionCss = css({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.space.lg,
  paddingTop: theme.space.lg,
  borderTop: `1px solid ${theme.colors.border.subtle}`,
})

const aiHeaderCss = css({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.space.sm,
})

const aiEyebrowCss = css({
  display: 'inline-block',
  width: 'fit-content',
  padding: '0.125rem 0.625rem',
  borderRadius: theme.radius.full,
  background: theme.colors.brand.subtle,
  color: theme.colors.brand.accent,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  letterSpacing: theme.letterSpacing.meta,
  textTransform: 'uppercase',
  border: `1px solid ${theme.colors.border.default}`,
})

const aiTitleCss = css({
  margin: 0,
  fontSize: theme.fontSize.xxl,
  fontWeight: theme.fontWeight.bold,
  lineHeight: theme.lineHeight.tight,
  letterSpacing: theme.letterSpacing.tight,
  color: theme.colors.text.primary,
})

const aiLeadCss = css({
  margin: 0,
  fontSize: theme.fontSize.md,
  lineHeight: theme.lineHeight.relaxed,
  color: theme.colors.text.secondary,
  maxWidth: '760px',
})

const aiGridCss = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(3, 1fr)',
  gap: theme.space.md,
  [media.lower.lg]: {
    gridTemplateColumns: '1fr',
  },
})

const aiCardCss = css({
  display: 'flex',
  alignItems: 'flex-start',
  gap: theme.space.md,
  padding: theme.space.lg,
  borderRadius: theme.radius.xl,
  border: `1px solid ${theme.colors.border.subtle}`,
  background: theme.surface.lvl1,
})

const aiCardBodyCss = css({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.space.xs,
  minWidth: 0,
})

const aiIconCss = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '40px',
  height: '40px',
  borderRadius: theme.radius.lg,
  flexShrink: 0,
})

const aiCardTitleCss = css({
  margin: 0,
  fontSize: theme.fontSize.lg,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.primary,
})

const aiCardDescCss = css({
  margin: 0,
  fontSize: theme.fontSize.md,
  lineHeight: theme.lineHeight.relaxed,
  color: theme.colors.text.secondary,
})

// ── Value strip ──

const valueStripCss = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(3, 1fr)',
  gap: theme.space.md,
  paddingTop: theme.space.md,
  borderTop: `1px solid ${theme.colors.border.subtle}`,
  [media.lower.sm]: {
    gridTemplateColumns: '1fr',
  },
})

const valueStripItemCss = css({
  display: 'flex',
  alignItems: 'center',
  gap: '0.75rem',
})

const valueStripIconCss = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '40px',
  height: '40px',
  borderRadius: theme.radius.lg,
  flexShrink: 0,
})

const valueStripTextCss = css({
  display: 'flex',
  flexDirection: 'column',
  gap: '0.125rem',
  minWidth: 0,
})

const valueStripTitleCss = css({
  fontSize: theme.fontSize.md,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.primary,
})

const valueStripDescCss = css({
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.secondary,
  lineHeight: theme.lineHeight.normal,
})

// ── Footer ──

const miniFooterCss = css({
  flexShrink: 0,
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'center',
  gap: `0 ${theme.space.lg}`,
  borderTop: `1px solid ${theme.colors.border.subtle}`,
  // Match the shared layout footer's vertical footprint so the landing does
  // not read as having a second, taller footer bar.
  padding: '2px 0',
  textAlign: 'center',
})

const miniFooterNavCss = css({
  display: 'flex',
  flexWrap: 'wrap',
  justifyContent: 'center',
  gap: theme.space.lg,
})

const miniFooterLinkCss = css({
  position: 'relative',
  display: 'inline-flex',
  alignItems: 'center',
  // Keep the footer on the same single-line height as Layout (the copyright
  // line is the tallest item) while a pseudo-element gives each 12px label a
  // >=24px pointer target without growing the footer.
  lineHeight: theme.lineHeight.none,
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.secondary,
  textDecoration: 'none',
  '&::before': {
    content: '""',
    position: 'absolute',
    left: '-0.25rem',
    right: '-0.25rem',
    bottom: '-0.25rem',
    height: '1.5rem',
  },
  '&:hover': {
    color: theme.colors.text.primary,
    textDecoration: 'underline',
  },
})

const miniFooterTextCss = css({
  margin: 0,
  fontSize: theme.fontSize.xxs,
  color: accentText.muted,
})
