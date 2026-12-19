import { css, type Handle } from 'remix/component'
import { Glyph } from '../ui/theme/glyph/glyph.tsx'
import { theme } from '../ui/theme/theme.ts'
import { getContext } from 'remix/middleware/async-context'
import { getCsrfToken } from 'remix/middleware/csrf'
import { getCurrentUserSafely } from '../utils/context.ts'
import { routes } from '../routes.ts'
import { ADMIN_NAV_GROUPS } from './navigation.ts'
import { MOBILE_ITEMS, navSectionsForRole } from './nav.ts'
import { NavToggle } from '../ui/layout/nav-toggle.browser.tsx'
import { NavSessionActions } from './layout/nav-session-actions.browser.tsx'
import { navCollapseCss } from './layout/nav-actions-styles.ts'
import { CommandPaletteHost, type CommandPaletteItem } from './command-palette.browser.tsx'
import { NotificationBell } from './notification-bell.browser.tsx'
import { ThemeToggle } from './theme-toggle.browser.tsx'
import { media } from './theme/breakpoints.ts'
import { motion } from './theme/motion.ts'

interface MainNavProps {
  /**
   * Product pages use the 1200px Layout grid; the landing/legal pages use the
   * 1100px marketing grid. Align the nav inner container with whichever
   * surface owns the page so the logo and actions share its content edges.
   */
  surface?: 'public' | 'app'
}

export function MainNav(handle: Handle<MainNavProps>) {
  return () => {
    let surface = handle.props.surface ?? 'public'
    let user = getCurrentUserSafely()

    let currentPath = ''
    try {
      currentPath = new URL(getContext().request.url).pathname
    } catch {
      /* SSR-only */
    }

    let csrfToken: string | undefined
    try {
      csrfToken = getCsrfToken(getContext())
    } catch {
      /* CSRF may not be active */
    }

    // `path + '/'` in startsWith prevents collision between /appointment
    // and /appointments/new — the trailing slash ensures exact segment matching
    let isActive = (path: string) => {
      if (!currentPath) return false
      return currentPath === path || currentPath.startsWith(path + '/')
    }

    // Determine if a link navigates to a different top-level section.
    // Cross-section navigations from Frame-relay pages need data-rmx-document
    // to avoid Remix 3 entering a frame-resolution loop.
    let isCrossSection = (href: string) => {
      if (!currentPath || !href || href === '/') return false
      let linkSection = href.split('/')[1] || ''
      let currentSection = currentPath.split('/')[1] || ''
      return linkSection !== currentSection
    }

    let visibleSections = navSectionsForRole(user?.role)
    let mobileAuthItems = MOBILE_ITEMS.filter((it) => it.requireAuth)
    // The drawer mirrors the section nav so admin-only destinations survive the
    // mobile collapse of the desktop links, minus anything the mobile items
    // already cover (e.g. the "Neuer Termin" CTA targeting /appointments/new).
    let coveredByMobileItems = new Set(mobileAuthItems.map((it) => it.href))
    // Role-filtered palette entries. The host receives plain serializable data
    // and lazily downloads the dialog code on first intent.
    let paletteItems: CommandPaletteItem[] = []
    let seenPaletteHrefs = new Set<string>()
    let addPaletteItem = (label: string, href: string, group: string) => {
      if (seenPaletteHrefs.has(href)) return
      seenPaletteHrefs.add(href)
      paletteItems.push({ label, href, group })
    }
    // Register the more specific admin destinations first so `/admin` is
    // searchable as "Dashboard" instead of being deduped behind the top-level
    // "Admin" section link.
    if (user?.role === 'admin') {
      for (let group of ADMIN_NAV_GROUPS) {
        for (let item of group.items) {
          addPaletteItem(item.label, item.route.href(), 'label' in group ? group.label : 'Admin')
        }
      }
    }
    for (let section of visibleSections) {
      for (let item of section.items) {
        addPaletteItem(item.label, item.href, section.label ?? 'Navigation')
      }
    }
    if (user) {
      for (let item of MOBILE_ITEMS) {
        if (item.requireAuth) addPaletteItem(item.label, item.href, 'Schnellzugriff')
      }
    }
    let extraSectionItems = visibleSections
      .flatMap((section) => section.items)
      .filter((item) => !coveredByMobileItems.has(item.href))

    return (
      <>
        <header mix={navWrapCss}>
          <div mix={surface === 'app' ? navInnerAppCss : navInnerCss}>
            <a href={routes.home.href()} mix={logoGroupCss}>
              <svg width="24" height="24" viewBox="0 0 28 28" fill="none" mix={logoSvgCss}>
                <defs>
                  <linearGradient id="logo-grad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color={theme.colors.brand.accent} />
                    <stop offset="100%" stop-color={theme.colors.brand.accentHover} />
                  </linearGradient>
                </defs>
                <rect width="28" height="28" rx="8" fill="url(#logo-grad)" />
                <path
                  d="M8 20V8h5.2c2.133 0 3.733.4 4.8 1.2 1.067.8 1.6 2 1.6 3.6 0 1.067-.267 1.933-.8 2.6-.533.667-1.333 1.133-2.4 1.4L19 20h-3.2l-2.6-3.2H11V20H8zm3-5.6h2c1.067 0 1.833-.2 2.3-.6.467-.4.7-1 .7-1.8 0-.8-.233-1.367-.7-1.7-.467-.333-1.233-.5-2.3-.5H11v4.6z"
                  fill="white"
                />
              </svg>
              <span mix={logoNameCss}>
                new<span mix={logoAccentCss}>app</span>
              </span>
            </a>

            <nav mix={navLinksCss}>
              {/*
              Section links collapse into the drawer below 900px, but the
              notification bell stays in the header at every width: it is the
              only unread-count indicator, and hiding it with the links made
              unread notifications invisible between 769px and 900px.
            */}
              <div mix={navCollapseCss}>
                {visibleSections.map((section, i) => {
                  let items = section.items
                  if (items.length === 0) return null
                  return (
                    <div key={i} mix={sectionGroupCss}>
                      {section.label ? <span mix={sectionLabelCss}>{section.label}</span> : null}
                      {items.map((item) => (
                        <a
                          key={item.href}
                          href={item.href}
                          {...(item.href && isCrossSection(item.href)
                            ? { 'data-rmx-document': '' }
                            : {})}
                          mix={[
                            navLinkCss,
                            item.href && isActive(item.href) ? navActiveCss : null,
                          ].filter(Boolean)}
                        >
                          {item.label}
                        </a>
                      ))}
                    </div>
                  )
                })}
              </div>
              <CommandPaletteHost items={paletteItems} />
              {user ? (
                <>
                  <NotificationBell
                    eventsUrl={routes.notifications.events.href()}
                    unreadCountUrl={routes.notifications.unreadCount.href()}
                    inboxUrl={routes.notifications.index.href()}
                  />
                  {/* Settings and logout move into the drawer with the links. */}
                  <NavSessionActions
                    csrfToken={csrfToken}
                    logoutAction={routes.auth.logout.href()}
                    settingsDocument={isCrossSection(routes.settings.index.href())}
                    settingsHref={routes.settings.index.href()}
                  />
                </>
              ) : (
                <>
                  <div mix={navCollapseCss}>
                    <a
                      href={routes.auth.login.index.href()}
                      {...(isCrossSection(routes.auth.login.index.href())
                        ? { 'data-rmx-document': '' }
                        : {})}
                      mix={navBtnCss}
                    >
                      <Glyph name="open" width={14} height={14} />
                      Anmelden
                    </a>
                  </div>
                </>
              )}
            </nav>

            <div mix={[headerActionsCss, mobileOnlyCss]}>
              <button
                id="nav-toggle"
                aria-label="Menü"
                aria-expanded="false"
                aria-controls="nav-drawer"
                mix={hamburgerBtnCss}
                type="button"
              >
                <Glyph name="menu" width={20} height={20} />
              </button>
            </div>

            <ThemeToggle />
          </div>
        </header>

        <NavToggle />
        <dialog id="nav-drawer" aria-label="Navigation" mix={navDrawerCss}>
          <div mix={drawerHeaderCss}>
            <a href={routes.home.href()} mix={drawerLogoGroupCss}>
              <span mix={drawerLogoTextCss}>
                new<span mix={logoAccentCss}>app</span>
              </span>
            </a>
            <button id="nav-close" mix={drawerCloseCss} type="button" aria-label="Menü schließen">
              <Glyph name="close" width={20} height={20} />
            </button>
          </div>
          <div mix={drawerBodyCss}>
            {user ? (
              <>
                {MOBILE_ITEMS.filter((it) => it.requireAuth).map((item) =>
                  item.cta ? (
                    <a
                      key={item.href}
                      href={item.href}
                      {...(isCrossSection(item.href) ? { 'data-rmx-document': '' } : {})}
                      mix={drawerCtaCss}
                    >
                      {item.label}
                    </a>
                  ) : (
                    <a
                      key={item.href}
                      href={item.href}
                      {...(isCrossSection(item.href) ? { 'data-rmx-document': '' } : {})}
                      mix={drawerLinkCss}
                    >
                      {item.label}
                    </a>
                  ),
                )}
                {extraSectionItems.map((item) => (
                  <a
                    key={item.href}
                    href={item.href}
                    {...(isCrossSection(item.href) ? { 'data-rmx-document': '' } : {})}
                    mix={drawerLinkCss}
                  >
                    {item.label}
                  </a>
                ))}
                <form method="POST" action={routes.auth.logout.href()} mix={drawerLogoutFormCss}>
                  {csrfToken ? <input type="hidden" name="_csrf" value={csrfToken} /> : null}
                  <button type="submit" mix={drawerLogoutBtnCss}>
                    Abmelden
                  </button>
                </form>
              </>
            ) : (
              <a
                href={routes.auth.login.index.href()}
                {...(isCrossSection(routes.auth.login.index.href())
                  ? { 'data-rmx-document': '' }
                  : {})}
                mix={drawerCtaCss}
              >
                Anmelden
              </a>
            )}
          </div>
        </dialog>
      </>
    )
  }
}

// ── CSS ──

const navWrapCss = css({
  position: 'sticky',
  top: 0,
  zIndex: 100,
  backdropFilter: 'blur(12px)',
  background: `${theme.surface.lvl0}cc`,
  borderBottom: `1px solid ${theme.colors.border.subtle}`,
  // Cross-document View Transitions pair this element with the same name in
  // the destination document, so the header morphs instead of cross-fading.
  viewTransitionName: 'app-header',
})

const navInnerCss = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  maxWidth: '1100px',
  margin: '0 auto',
  padding: '0.5rem 2rem',
})

const navInnerAppCss = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  maxWidth: '1200px',
  margin: '0 auto',
  // Matches Layout's 16px page gutter in the 1200px product grid.
  padding: '0.5rem 1rem',
})

const logoGroupCss = css({
  display: 'flex',
  alignItems: 'center',
  gap: '0.625rem',
  // 44px pointer target; the mark itself stays 24px.
  minHeight: '2.75rem',
  textDecoration: 'none',
})

const logoSvgCss = css({
  flexShrink: 0,
})

const logoNameCss = css({
  fontSize: theme.fontSize.lg,
  fontWeight: theme.fontWeight.bold,
  color: theme.colors.text.primary,
  letterSpacing: theme.letterSpacing.tight,
})

const logoAccentCss = css({
  color: theme.colors.brand.accent,
})

const navLinksCss = css({
  display: 'flex',
  gap: '0.25rem',
  alignItems: 'center',
  // At the drawer breakpoint the section links and the settings/logout icons
  // are hidden, but the bell stays. Pushing the nav group right keeps the
  // bell next to the hamburger instead of stranding it beside the logo.
  [media.lower.lg]: {
    marginLeft: 'auto',
  },
})

const sectionGroupCss = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.xs,
  '& + &': {
    borderLeft: `1px solid ${theme.colors.border.subtle}`,
    paddingLeft: theme.space.md,
  },
})

const sectionLabelCss = css({
  fontSize: theme.fontSize.xxs,
  fontWeight: theme.fontWeight.semibold,
  letterSpacing: theme.letterSpacing.meta,
  textTransform: 'uppercase',
  color: theme.colors.text.muted,
  marginRight: theme.space.xs,
})

const navLinkCss = css({
  color: theme.colors.text.secondary,
  textDecoration: 'none',
  fontSize: theme.fontSize.sm,
  fontWeight: theme.fontWeight.medium,
  padding: '0.375rem 0.75rem',
  borderRadius: theme.radius.md,
  transition: `color ${motion.duration.base} ease, background-color ${motion.duration.base} ease`,
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  fontFamily: 'inherit',
  '&:hover': { color: theme.colors.text.primary, background: theme.surface.lvl2 },
})

const navActiveCss = css({
  color: theme.colors.text.primary,
  fontWeight: theme.fontWeight.semibold,
})

const navBtnCss = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '0.375rem',
  color: theme.colors.action.primary.foreground,
  textDecoration: 'none',
  fontSize: theme.fontSize.sm,
  fontWeight: theme.fontWeight.semibold,
  padding: '0.375rem 1rem',
  borderRadius: theme.radius.md,
  background: theme.colors.action.primary.background,
  marginLeft: theme.space.sm,
  transition: `background-color ${motion.duration.slow} ease, transform ${motion.duration.slow} ease`,
  '&:hover': {
    background: theme.colors.action.primary.backgroundHover,
    transform: 'translateY(-1px)',
  },
})

// The top-level nav switches to the drawer at 900px rather than at the
// 768px phone step: the full link row plus its icon controls needs ~860px,
// so at 820px the theme toggle sat 41px past the viewport and forced a
// page-wide horizontal scrollbar. The /lists shell keeps its own 768px
// breakpoint — this only affects the global header.
const mobileOnlyCss = css({
  display: 'none',
  [media.lower.lg]: {
    display: 'flex',
  },
})

const headerActionsCss = css({
  display: 'flex',
  alignItems: 'center',
  gap: '0.25rem',
  // The nav group carries the auto margin at the drawer breakpoint (the bell
  // sits there); the hamburger follows it on the right.
})

const hamburgerBtnCss = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  color: theme.colors.text.secondary,
  minWidth: '2.75rem',
  minHeight: '2.75rem',
  borderRadius: theme.radius.md,
  '&:hover': { color: theme.colors.text.primary, background: theme.surface.lvl2 },
})

const navDrawerCss = css({
  // Native <dialog>: UA styles hide it until showModal() adds `[open]` and
  // place it in the top layer. The explicit box overrides the UA dialog
  // margin/width/border so the drawer keeps covering the viewport.
  position: 'fixed',
  inset: 0,
  zIndex: 200,
  width: '100%',
  maxWidth: 'none',
  height: '100%',
  maxHeight: 'none',
  margin: 0,
  padding: 0,
  border: 'none',
  boxSizing: 'border-box',
  flexDirection: 'column',
  background: theme.surface.lvl0,
  '&[open]': {
    display: 'flex',
  },
  // The dialog itself is the full-screen surface; there is no visible
  // backdrop to tint (a click on the drawer still dismisses it).
  '&::backdrop': {
    background: 'transparent',
  },
  [media.higher.lg]: {
    display: 'none !important',
    // If the viewport grows while the drawer is open, keep it visible instead
    // of hiding an open modal in the top layer (which would leave the page
    // inert with no visible way to close it).
    '&[open]': {
      display: 'flex !important',
    },
  },
})

const drawerHeaderCss = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: '0.5rem 2rem',
  borderBottom: `1px solid ${theme.colors.border.subtle}`,
})

const drawerLogoGroupCss = css({
  display: 'flex',
  alignItems: 'center',
  textDecoration: 'none',
})

const drawerLogoTextCss = css({
  fontSize: theme.fontSize.lg,
  fontWeight: theme.fontWeight.bold,
  color: theme.colors.text.primary,
  letterSpacing: theme.letterSpacing.tight,
})

const drawerCloseCss = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  color: theme.colors.text.secondary,
  padding: '0.375rem',
  borderRadius: theme.radius.md,
  '&:hover': { color: theme.colors.text.primary, background: theme.surface.lvl2 },
})

const drawerBodyCss = css({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  // Top-aligned and scrollable: the drawer now carries the full role-gated nav,
  // which can exceed the viewport height on a phone. A centered flex column
  // would clip the first items out of reach once it overflows.
  justifyContent: 'flex-start',
  flex: 1,
  minHeight: 0,
  overflowY: 'auto',
  gap: '0.75rem',
  padding: '1.5rem 2rem',
})

const drawerCtaCss = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '0.375rem',
  color: theme.colors.action.primary.foreground,
  textDecoration: 'none',
  fontSize: theme.fontSize.xl,
  fontWeight: theme.fontWeight.semibold,
  padding: '0.75rem 2rem',
  borderRadius: theme.radius.md,
  background: theme.colors.action.primary.background,
  transition: `background ${motion.duration.slow} ease`,
  '&:hover': { background: theme.colors.action.primary.backgroundHover },
})

const drawerLinkCss = css({
  color: theme.colors.text.secondary,
  textDecoration: 'none',
  fontSize: theme.fontSize.lg,
  fontWeight: theme.fontWeight.medium,
  padding: '0.5rem 1rem',
  borderRadius: theme.radius.md,
  '&:hover': { color: theme.colors.text.primary, background: theme.surface.lvl2 },
})

const drawerLogoutFormCss = css({
  display: 'flex',
  alignItems: 'center',
  margin: 0,
  padding: 0,
  width: '100%',
  justifyContent: 'center',
})

const drawerLogoutBtnCss = css({
  color: theme.colors.text.secondary,
  textDecoration: 'none',
  fontSize: theme.fontSize.lg,
  fontWeight: theme.fontWeight.medium,
  padding: '0.5rem 1rem',
  borderRadius: theme.radius.md,
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  fontFamily: 'inherit',
  '&:hover': { color: theme.colors.text.primary, background: theme.surface.lvl2 },
})
