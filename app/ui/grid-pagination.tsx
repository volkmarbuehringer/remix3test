import type { Handle, MixValue, RemixNode } from 'remix/component'
import { css } from 'remix/component'

import { table } from './mixins/admin-table.ts'
import { rotatedGlyphCss } from './mixins/icon.ts'
import { Glyph } from './theme/glyph/glyph.tsx'
import { theme } from './theme/theme.ts'
import { paginationWindow } from '../utils/pagination-window.ts'
import { PageSizeControl, type PageSizeControlProps } from './page-size-control.tsx'

interface GridPaginationEndProps {
  /** Absent when this end is unavailable; renders per `unavailable`. */
  href?: string | undefined
  /** Visible content. Defaults to the chevron + Zurück/Weiter word. */
  label?: RemixNode
  ariaLabel?: string | undefined
  /** `data-rmx-target`; omitted for a document-navigation link. */
  frameTarget?: string | undefined
  /** `data-rmx-prefetch`; omitted when not set. */
  prefetch?: 'viewport' | 'intent' | undefined
}

interface GridPaginationPageWindowProps {
  current: number
  total: number
  /** 1-based page number → href. */
  href: (page: number) => string
  frameTarget?: string | undefined
}

/**
 * Shared footer for the admin/verwaltung data grids.
 *
 * Every grid used to hand-roll this block, and the copies had already drifted
 * (some pages hid an unavailable end, others rendered it disabled; some showed
 * a total, others only the range; `aria-label`s and viewport prefetch were
 * present on roughly half). The component takes finished hrefs — URL building,
 * stale-page offsets, and page/keyboard state stay at the call site — and owns
 * only the layout, the end-control semantics, and the page-size slot.
 *
 * `info` is a node so each page keeps its own server-computed sentence
 * (`Zeige 1–10 von 42`, `Seite 2 von 5 · insgesamt 42 Listen`). When
 * `announce` is set the info element carries `data-pagination-info`, which the
 * shell's `GridStatusAnnouncer` mirrors into its persistent live region.
 *
 * Migrated: every admin/customer data-grid footer (users, lists, resources,
 * messages, offerings, appointments, offering-configs, webhook-requests,
 * chatlog, uploads, report1, client grid). The client grid calls
 * {@link gridPagination} directly because its unit tests inspect the returned
 * node tree.
 */

export interface GridPaginationProps {
  /** Left-hand summary. */
  info?: RemixNode
  /** Mirror `info` into the shell live region (`data-pagination-info`). */
  announce?: boolean
  /** Optional pill beside the info (e.g. `Seite 3`). */
  badge?: RemixNode
  badgeAriaLabel?: string | undefined
  prev: GridPaginationEndProps
  next: GridPaginationEndProps
  /** How an end without an href renders. Default `disable`. */
  unavailable?: 'hide' | 'disable'
  /** Page-number window between the ends (lists/messages/uploads). */
  pageWindow?: GridPaginationPageWindowProps | undefined
  /** Wraps prev/window/next in `<nav aria-label>`; omit for no landmark. */
  navLabel?: string | undefined
  /** Omit for a grid with no page-size control. */
  pageSizeControl?: PageSizeControlProps | undefined
  /** Extra mix on the page-size wrapper (mobile slot rules). */
  pageSizeSlotMix?: MixValue<HTMLElement> | undefined
  /** Merged after `table.pagination` on the footer container. */
  mix?: MixValue<HTMLElement> | undefined
  /** Replaces `table.pagination` (a grid with its own footer chrome). */
  containerMix?: MixValue<HTMLElement> | undefined
  /** Replaces the default `table.flexGapSm` controls row. */
  controlsMix?: MixValue<HTMLElement> | undefined
}

export function GridPagination(handle: Handle<GridPaginationProps>) {
  return () => gridPagination(handle.props)
}

/**
 * The plain renderer behind {@link GridPagination}. Pages whose unit tests
 * inspect the returned node tree (the client grid) call this directly so the
 * footer's links and labels stay visible without rendering nested components.
 */
export function gridPagination(props: GridPaginationProps): RemixNode {
  let {
    info,
    announce = false,
    badge,
    badgeAriaLabel,
    prev,
    next,
    unavailable = 'disable',
    pageWindow,
    navLabel,
    pageSizeControl,
    pageSizeSlotMix,
    mix,
    containerMix,
    controlsMix,
  } = props

  let infoNode =
    info !== undefined ? (
      <span mix={table.paginationInfo} {...(announce ? { 'data-pagination-info': true } : {})}>
        {info}
      </span>
    ) : null

  let ends = (
    <>
      {renderEnd(prev, 'prev', unavailable)}
      {pageWindow ? renderPageWindow(pageWindow) : null}
      {renderEnd(next, 'next', unavailable)}
    </>
  )

  let pageSize = pageSizeControl ? <PageSizeControl {...pageSizeControl} /> : null

  return (
    <div mix={[containerMix ?? table.pagination, mix]}>
      {badge ? (
        <span mix={infoGroupStyle}>
          {infoNode}
          <span mix={pageBadgeStyle} aria-label={badgeAriaLabel}>
            {badge}
          </span>
        </span>
      ) : (
        infoNode
      )}
      <div mix={controlsMix ?? table.flexGapSm}>
        {navLabel ? (
          <nav mix={pageNavStyle} aria-label={navLabel}>
            {ends}
          </nav>
        ) : (
          ends
        )}
        {pageSize ? pageSizeSlotMix ? <div mix={pageSizeSlotMix}>{pageSize}</div> : pageSize : null}
      </div>
    </div>
  )
}

function renderEnd(
  end: GridPaginationEndProps,
  side: 'prev' | 'next',
  unavailable: 'hide' | 'disable',
): RemixNode {
  let label = end.label ?? defaultEndLabel(side)

  if (end.href !== undefined) {
    return (
      <a
        href={end.href}
        data-rmx-target={end.frameTarget}
        data-rmx-prefetch={end.prefetch}
        aria-label={end.ariaLabel}
        mix={table.pageLink}
      >
        {label}
      </a>
    )
  }

  if (unavailable === 'hide') return null

  return (
    <span mix={table.pageLinkDisabled} aria-label={end.ariaLabel}>
      {label}
    </span>
  )
}

function defaultEndLabel(side: 'prev' | 'next'): RemixNode {
  return side === 'prev' ? (
    <>
      <Glyph name="chevronRight" width={14} height={14} mix={rotatedGlyphCss} /> Zurück
    </>
  ) : (
    <>
      Weiter <Glyph name="chevronRight" width={14} height={14} />
    </>
  )
}

function renderPageWindow(window: GridPaginationPageWindowProps): RemixNode {
  if (window.total <= 1) return null

  return (
    <span mix={pageNumbersStyle}>
      {paginationWindow(window.current, window.total).map((entry, index) =>
        entry === 'gap' ? (
          <span key={'gap-' + index} aria-hidden="true" mix={pageGapStyle}>
            …
          </span>
        ) : entry === window.current ? (
          <span key={'page-' + entry} aria-current="page" mix={pageCurrentStyle}>
            {entry}
          </span>
        ) : (
          <a
            key={'page-' + entry}
            href={window.href(entry)}
            data-rmx-target={window.frameTarget}
            data-rmx-prefetch="intent"
            aria-label={'Seite ' + entry}
            mix={[table.pageLink, pageNumberLinkStyle]}
          >
            {entry}
          </a>
        ),
      )}
    </span>
  )
}

/** Info + badge row; `--rmx-space-sm` is 0.5rem, matching every hand-rolled copy. */
const infoGroupStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '0.5rem',
})

const pageBadgeStyle = css({
  padding: `${theme.space.xs} ${theme.space.sm}`,
  borderRadius: theme.radius.full,
  background: theme.surface.lvl2,
  color: theme.colors.text.secondary,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  whiteSpace: 'nowrap',
})

const pageNavStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: '0.25rem',
})

const pageNumbersStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '0.25rem',
})

const pageCurrentStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  minWidth: '1.75rem',
  height: '1.75rem',
  padding: '0 0.375rem',
  borderRadius: theme.radius.md,
  background: theme.colors.action.primary.background,
  color: theme.colors.action.primary.foreground,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
})

const pageNumberLinkStyle = css({
  minWidth: '1.75rem',
  justifyContent: 'center',
})

const pageGapStyle = css({
  padding: '0 0.125rem',
  color: theme.colors.text.muted,
  fontSize: theme.fontSize.xs,
})
