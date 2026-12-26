import type { RemixNode, Handle } from 'remix/component'
import { css } from 'remix/component'
import { getContext } from 'remix/middleware/async-context'
import { currentFrameTarget, currentRequestTargetsFrame } from '../utils/frame-target.ts'
import { FRAME_PAGE_TRANSITION_CONTENT } from '../utils/frame-transition.ts'
import { theme } from '../ui/theme/theme.ts'
import { Glyph } from '../ui/theme/glyph/glyph.tsx'

import { Layout } from './layout.tsx'
import { FrameShell } from './frame-shell.tsx'
import { FlashFragment } from './flash-fragment.tsx'
import { Breadcrumbs, getBreadcrumbs } from './breadcrumbs.tsx'
import { NavLink } from './nav-link.tsx'
import type { BaseNavItem } from './nav.ts'
import { SidebarToggle } from './layout/sidebar-toggle.browser.tsx'
import { media } from './theme/breakpoints.ts'
import { motion } from './theme/motion.ts'

// ── Types ──────────────────────────────────────────────────────

type NavItem<ID extends string> = BaseNavItem & {
  id: ID
  route?: { href: () => string }
  /** When false, the link forces a full-page navigation instead of frame-based. */
  iframeNav?: boolean
}

type NavGroup<ID extends string> = {
  label?: string
  items: readonly NavItem<ID>[]
}

type SidebarLayoutConfig<ID extends string> = {
  /** The frame target name used for X-Remix-Target header matching. */
  frameTarget: string
  /** Additional frame targets that also trigger frame-only rendering. */
  acceptFrameTargets?: string[]
  /** Frame targets that render only the page content, without the sidebar shell. */
  contentOnlyTargets?: string[]
  /** Navigation groups to render in the sidebar. */
  navGroups: readonly NavGroup<ID>[]
  /** Function that returns an icon RemixNode for a given nav item ID. */
  navIcon: (id: ID) => RemixNode
  /** Icon to display in the sidebar header. */
  headerIcon: RemixNode
  /** Label text for the sidebar header (e.g. "Admin" or "AI"). */
  headerLabel: string
  /** Optional extra content rendered below the navigation (e.g. a view toggle). */
  sidebarExtras?: RemixNode
  /** Pathname prefixes whose content should fill the available height instead of
   *  growing to content height (e.g. full-height chat pages). Matched exactly or
   *  with a trailing slash path. */
  fullHeightTargets?: string[]
}

// ── Factory ─────────────────────────────────────────────────────

export function createSidebarLayout<ID extends string>(config: SidebarLayoutConfig<ID>) {
  let {
    frameTarget,
    acceptFrameTargets,
    contentOnlyTargets,
    navGroups,
    navIcon,
    headerIcon,
    headerLabel,
    sidebarExtras,
    fullHeightTargets,
  } = config

  let acceptedTargets = acceptFrameTargets
    ? new Set([frameTarget, ...acceptFrameTargets])
    : new Set([frameTarget])

  let contentOnlyTargetSet = new Set(contentOnlyTargets ?? [])

  function isFrameRequest(): boolean {
    return currentRequestTargetsFrame(...acceptedTargets)
  }

  type PageProps = {
    activeItem: ID
    /** Per-render full-height override; falls back to `fullHeightTargets`. */
    fullHeight?: boolean | undefined
    /**
     * Inline the self-relay frame content instead of streaming it behind a
     * fallback. Defaults to true so a JavaScript-disabled browser sees the
     * page; pass false to stream the shell for a faster first paint.
     */
    blockingFrame?: boolean | undefined
    children?: RemixNode
  }

  /** `ResponseInit` plus app-only render options that must not reach the response. */
  type RenderInit = ResponseInit & {
    fullHeight?: boolean | undefined
    blockingFrame?: boolean | undefined
  }

  function ShellOrFragment(handle: Handle<PageProps>) {
    return () => {
      let { activeItem, fullHeight, blockingFrame = true, children } = handle.props
      let target = currentFrameTarget()
      if (target != null && contentOnlyTargetSet.has(target)) {
        // A page embedded in an agent panel is still a frame response: keep the
        // one-shot flash owned by the fragment path (no shell is rendered here).
        return <FlashFragment>{children}</FlashFragment>
      }
      if (isFrameRequest()) {
        return (
          <LayoutComponent activeItem={activeItem} fullHeight={fullHeight}>
            {children}
          </LayoutComponent>
        )
      }
      if (getContext().request.method !== 'GET') {
        return (
          <Layout>
            <LayoutComponent activeItem={activeItem} fullHeight={fullHeight}>
              {children}
            </LayoutComponent>
          </Layout>
        )
      }
      return <FrameShell name={frameTarget} blocking={blockingFrame} />
    }
  }

  function LayoutComponent(handle: Handle<PageProps>) {
    return () => {
      let { activeItem, fullHeight: fullHeightOverride, children } = handle.props
      let fullHeight =
        fullHeightOverride ??
        fullHeightTargets?.some((path) => {
          let pathname = new URL(getContext().request.url).pathname
          return pathname === path || pathname.startsWith(path + '/')
        }) ??
        false

      return (
        <div
          mix={[shellStyle, shellResponsiveStyle, fullHeight && shellFullHeightStyle].filter(
            Boolean,
          )}
        >
          <aside id="sidebar-shell-nav" mix={[sidebarStyle, sidebarResponsiveStyle]}>
            <div mix={sidebarHeaderStyle}>
              <span mix={headerIconWrapStyle}>{headerIcon}</span>
              <span>{headerLabel}</span>
            </div>
            <div mix={headerDividerStyle} />
            <nav mix={navStyle}>
              {navGroups.map((group) => (
                <div key={group.label ?? '__root'}>
                  {group.label && <p mix={groupLabelStyle}>{group.label}</p>}
                  {group.items.map((item) => (
                    <NavLink
                      key={item.id}
                      href={item.href}
                      route={item.route}
                      {...(item.iframeNav === false ? { document: true } : { target: frameTarget })}
                      prefetch={
                        item.iframeNav === false || activeItem === item.id ? undefined : 'intent'
                      }
                      active={activeItem === item.id}
                      mix={[navLinkStyle, activeItem === item.id && navActiveStyle].filter(Boolean)}
                    >
                      <span mix={navIconStyle}>{navIcon(item.id)}</span>
                      {item.label}
                    </NavLink>
                  ))}
                </div>
              ))}
            </nav>
            {sidebarExtras && (
              <>
                <div mix={headerDividerStyle} />
                {sidebarExtras}
              </>
            )}
          </aside>
          <section
            mix={[contentStyle, fullHeight && contentFullHeightStyle].filter(Boolean)}
            data-frame-transition-page={FRAME_PAGE_TRANSITION_CONTENT}
          >
            <button
              id="sidebar-shell-toggle"
              type="button"
              aria-expanded="false"
              aria-controls="sidebar-shell-nav"
              mix={sidebarToggleStyle}
            >
              <Glyph name="menu" width={16} height={16} /> Bereiche
            </button>
            {/* Admin pages render as frame fragments through this shell (not the
                top-level Layout), so the one-shot PRG flash is surfaced here
                when the shell is the response root. On a document render the
                top-level Layout owns it instead (the shell is then inlined in
                that Layout, either directly on a POST re-render or through the
                blocking self-relay frame), so `FlashFragment` only renders it
                for a frame response — see `app/ui/flash-fragment.tsx`. */}
            <FlashFragment>
              <Breadcrumbs
                items={getBreadcrumbs(new URL(getContext().request.url).pathname)}
                frameTarget={currentFrameTarget() ?? undefined}
              />
              {children}
            </FlashFragment>
          </section>
          <SidebarToggle />
        </div>
      )
    }
  }

  function renderPage(
    render: (node: RemixNode, init?: ResponseInit) => Response,
    activeItem: ID,
    content: RemixNode,
    init?: RenderInit,
  ) {
    let { fullHeight, blockingFrame, ...responseInit } = init ?? {}
    return render(
      <ShellOrFragment
        activeItem={activeItem}
        fullHeight={fullHeight}
        blockingFrame={blockingFrame}
      >
        {content}
      </ShellOrFragment>,
      responseInit,
    )
  }

  return { renderPage, Layout: LayoutComponent, isFrameRequest }
}

// ── Shared styles ──────────────────────────────────────────────
// Re-exported for use by custom layouts (e.g. lists-layout.tsx)

export const shellStyle = css({
  display: 'grid',
  gridTemplateColumns: '220px minmax(0, 1fr)',
  gap: '1.25rem',
  alignItems: 'start',
})

export const sidebarStyle = css({
  position: 'sticky',
  top: '1.5rem',
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.xl,
  background: theme.surface.lvl1,
  padding: theme.space.lg,
  boxShadow: theme.shadow.sm,
  // Shared by the admin and lists shells. Cross-document View Transitions
  // pair it with the same name on the destination page so a section-to-section
  // full-document navigation keeps the sidebar visually stable.
  viewTransitionName: 'app-sidebar',
})

const sidebarHeaderStyle = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.sm,
  color: theme.colors.text.secondary,
  fontSize: theme.fontSize.xs,
  textTransform: 'uppercase',
  letterSpacing: theme.letterSpacing.meta,
  fontWeight: theme.fontWeight.semibold,
})

const headerIconWrapStyle = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  opacity: 0.65,
})

const headerDividerStyle = css({
  margin: '0.625rem 0 0.75rem',
  height: '1px',
  background: theme.colors.border.subtle,
})

export const navStyle = css({
  display: 'flex',
  flexDirection: 'column',
  gap: '0.125rem',
})

export const navLinkStyle = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.sm,
  color: theme.colors.text.secondary,
  textDecoration: 'none',
  fontSize: theme.fontSize.sm,
  padding: `${theme.space.sm} ${theme.space.md}`,
  borderRadius: theme.radius.md,
  borderLeft: '3px solid transparent',
  transition: `background-color ${motion.duration.base} ease, color ${motion.duration.base} ease, border-left-color ${motion.duration.base} ease`,
  '&:hover': {
    background: theme.surface.lvl3,
    color: theme.colors.text.primary,
    borderLeftColor: theme.colors.border.strong,
  },
})

const navIconStyle = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
})

export const navActiveStyle = css({
  color: theme.colors.text.primary,
  fontWeight: theme.fontWeight.semibold,
  background: theme.surface.lvl2,
  borderLeftColor: theme.colors.action.primary.background,
})

const groupLabelStyle = css({
  margin: '1rem 0 0.25rem',
  padding: `0 ${theme.space.md}`,
  color: theme.colors.text.muted,
  fontSize: theme.fontSize.xs,
  textTransform: 'uppercase',
  letterSpacing: theme.letterSpacing.meta,
  fontWeight: theme.fontWeight.semibold,
})

export const contentStyle = css({
  minWidth: 0,
  alignSelf: 'stretch',
  display: 'flex',
  flexDirection: 'column',
  minHeight: 0,
})

/** Applied to `shellStyle` when the layout runs in full-height mode: the grid
 *  fills the scroll container and the single row consumes all vertical space. */
const shellFullHeightStyle = css({
  height: '100%',
  gridTemplateRows: 'minmax(0, 1fr)',
})

/** Applied to `contentStyle` in full-height mode so its flex children can fill
 *  the available height (e.g. chat pages with `flex: 1; min-height: 0`). */
const contentFullHeightStyle = css({
  height: '100%',
})

/** Collapses the shell to a single column on phones so the page content is not
 *  squeezed into the sliver left over by the fixed 220px sidebar column. */
export const shellResponsiveStyle = css({
  [media.lower.md]: {
    gridTemplateColumns: 'minmax(0, 1fr)',
    gap: theme.space.md,
  },
})

/** On phones the sidebar is a drawer: hidden until the toggle opens it. */
const sidebarResponsiveStyle = css({
  [media.lower.md]: {
    display: 'none',
    position: 'static',
    '&.is-open': {
      display: 'block',
    },
  },
})

/** Phone-only button that opens the sidebar drawer. */
export const sidebarToggleStyle = css({
  display: 'none',
  [media.lower.md]: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: theme.space.xs,
    alignSelf: 'flex-start',
    marginBottom: theme.space.sm,
    minHeight: '44px',
    padding: `${theme.space.xs} ${theme.space.sm}`,
    border: `1px solid ${theme.colors.border.default}`,
    borderRadius: theme.radius.md,
    background: theme.surface.lvl2,
    color: theme.colors.text.secondary,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
    cursor: 'pointer',
  },
})
