import { type RemixNode, type Handle, css } from 'remix/component'
import { getContext } from 'remix/middleware/async-context'
import { currentRequestTargetsFrame, inPlaceFrameFormAttrs } from '../utils/frame-target.ts'
import { FRAME_PAGE_TRANSITION_CONTENT } from '../utils/frame-transition.ts'
import { theme } from '../ui/theme/theme.ts'

import { Layout } from './layout.tsx'
import { FrameShell } from './frame-shell.tsx'
import { FlashFragment } from './flash-fragment.tsx'
import { NavLink } from './nav-link.tsx'
import { formatRelativeTimeDE } from '../utils/date-utils.ts'
import { routes, frames } from '../routes.ts'
import { CsrfTokenInput } from './csrf-token-input.tsx'
import { ListNameEdit } from '../actions/lists/public/list-name-edit.tsx'
import { ListsSearch } from '../actions/lists/public/lists-search.tsx'
import { ListsSidebarKeyboard } from '../actions/lists/public/lists-sidebar-keyboard.tsx'
import { FilterAutocomplete } from './filter-autocomplete.browser.tsx'
import { ListsRowActions } from '../actions/lists/public/lists-row-actions.tsx'
import { ListsSidebarUndo } from '../actions/lists/public/lists-sidebar-undo.browser.tsx'
import { UNTITLED_LIST_LABEL } from '../actions/lists/public/sidebar-sync.ts'
import { LISTS_SIDEBAR_UNDO_WINDOW_MS, type PendingSidebarListUndo } from '../utils/lists-undo.ts'
import {
  shellStyle,
  sidebarStyle,
  navStyle,
  navLinkStyle,
  navActiveStyle,
  contentStyle,
  shellResponsiveStyle,
  sidebarToggleStyle,
} from './sidebar-layout.tsx'
import { SidebarToggle } from './layout/sidebar-toggle.browser.tsx'
import { Glyph } from './theme/glyph/glyph.tsx'
import { media } from './theme/breakpoints.ts'

export type ListsNavItem = 'new' | `list:${number}`

export type ListSidebarEntry = {
  id: ListsNavItem
  label: string
  count: number
  doneCount?: number
  updatedAt?: number
}

export type ListInitialState = {
  id: number
  title: string
  description: string
  items: Array<{ id: string; label: string; done?: boolean }>
  updated_at: number
} | null

export type PaginationState = {
  offset: number
  hasMore: boolean
  limit: number
  /** Total matching lists (not just the current page), when known. */
  total?: number | undefined
}

const frameTarget = frames.listsContent

/** Desktop rows reveal a compact action overlay; touch/narrow rows keep the kebab menu. */
const sidebarOverlayMedia = media.hoverHigher.lg

/**
 * The shared shell grid top-aligns its columns (align-items: start), which
 * leaves the sidebar and the editor card at different heights. Stretching both
 * columns here makes the two boxes match — the sidebar `aside` and the editor
 * card below both fill the grid row height.
 */
const shellAlignStretchStyle = css({
  alignItems: 'stretch',
})

/**
 * The /lists editor is a full-height page: `pageStyle` (in the top-level
 * Layout) is a definite-height scroll container and the Frame splices this grid
 * in as its direct child, so `height: 100%` bounds the shell to the viewport.
 * Without it the grid grew to its content height (~780px with 5 items) and the
 * element list — sitting after the header/description/add-item controls — was
 * pushed below the fold, so the last elements were unreachable and the list
 * never showed a scrollbar. Bounding the shell lets the editor card fill the
 * viewport and the element list scroll internally.
 */
const shellFullHeightStyle = css({
  height: '100%',
  gridTemplateRows: 'minmax(0, 1fr)',
})

/**
 * The sidebar panel height is fixed (independent of how many lists are on the
 * current page, so it doesn't jump during navigation). It leaves a little free
 * space below the panel — between it and the footer — by using a bottom margin,
 * while the nav still fills the panel and scrolls internally.
 */
const sidebarScrollContainerStyle = css({
  display: 'flex',
  flexDirection: 'column',
  marginBottom: theme.space.lg,
  minHeight: 0,
  overflow: 'hidden',
})

const navScrollStyle = css({
  flexGrow: 1,
  flexShrink: 1,
  flexBasis: 'auto',
  minHeight: 0,
  overflowY: 'auto',
})

const sidebarFormStyle = css({
  margin: 0,
  marginBottom: theme.space.xs,
})

const searchFormStyle = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.xs,
})

const sidebarControlsRowStyle = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.xs,
  flexWrap: 'wrap',
  marginTop: theme.space.xs,
})

const sidebarSelectStyle = css({
  // A 140px basis makes the two selects wrap onto their own rows instead of
  // squeezing to ~100px (which truncated "Zuletzt geändert" / "15 pro Seite")
  // when the sidebar sits at its 220px minimum width. They still share one
  // row on a wide desktop sidebar.
  flex: '1 1 140px',
  minWidth: 0,
  padding: `${theme.space.xs} ${theme.space.sm}`,
  borderRadius: theme.radius.sm,
  border: `1px solid ${theme.colors.border.control}`,
  background: theme.surface.lvl0,
  color: theme.colors.text.primary,
  fontFamily: theme.fontFamily.sans,
  fontSize: theme.fontSize.xxs,
})

const sidebarResultCountStyle = css({
  flexBasis: '100%',
  fontSize: theme.fontSize.xxs,
  color: theme.colors.text.muted,
})

const navUndoFocusStyle = css({
  '&:focus': { outline: 'none' },
})

const sidebarUndoNoticeStyle = css({
  margin: `${theme.space.xs} 0`,
  padding: theme.space.sm,
  borderRadius: theme.radius.md,
  border: `1px solid ${theme.colors.border.default}`,
  backgroundColor: theme.surface.lvl2,
  fontSize: theme.fontSize.xs,
  lineHeight: theme.lineHeight.normal,
})

const sidebarUndoContentStyle = css({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: theme.space.xs,
})

const sidebarUndoTextStyle = css({
  color: theme.colors.text.secondary,
  overflowWrap: 'anywhere',
})

const sidebarUndoFormStyle = css({
  margin: 0,
  padding: 0,
})

const sidebarUndoButtonStyle = css({
  font: 'inherit',
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.link,
  background: 'none',
  border: 'none',
  padding: `${theme.space.xs} 0`,
  minHeight: '32px',
  cursor: 'pointer',
  textDecoration: 'underline',
  '&:focus-visible': {
    outline: `2px solid ${theme.colors.focus.ring}`,
    outlineOffset: '2px',
  },
})

const sidebarUndoProgressStyle = css({
  display: 'block',
  height: '2px',
  marginTop: theme.space.xs,
  backgroundColor: theme.colors.focus.ring,
  transformOrigin: 'left center',
})

const emptyStateStyle = css({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: theme.space.xs,
  padding: `${theme.space.sm} 0`,
})

const emptyCtaStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: '44px',
  padding: `0 ${theme.space.sm}`,
  borderRadius: theme.radius.md,
  border: `1px solid ${theme.colors.border.strong}`,
  background: theme.surface.lvl0,
  color: theme.colors.text.primary,
  fontFamily: theme.fontFamily.sans,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  textDecoration: 'none',
})

const countRingStyle = css({
  width: '14px',
  height: '14px',
  flexShrink: 0,
  borderRadius: theme.radius.full,
  border: `1px solid ${theme.colors.border.default}`,
})

const searchButtonStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  width: '28px',
  height: '28px',
  padding: 0,
  // Shared by the submit button and the clear-search link (the link replaces
  // the button while a filter is active).
  boxSizing: 'border-box',
  textDecoration: 'none',
  border: `1px solid ${theme.colors.border.control}`,
  borderRadius: theme.radius.sm,
  background: theme.surface.lvl0,
  color: theme.colors.text.secondary,
  cursor: 'pointer',
  '&:hover': {
    background: theme.surface.lvl2,
    color: theme.colors.text.primary,
  },
  '&:focus-visible': {
    outline: `2px solid ${theme.colors.focus.ring}`,
    outlineOffset: '1px',
  },
})

function isFrameRequest(): boolean {
  return currentRequestTargetsFrame(frameTarget)
}

export function renderListsPage(
  render: (node: RemixNode, init?: ResponseInit) => Response,
  activeItem: ListsNavItem,
  sidebarEntries: ListSidebarEntry[],
  content: RemixNode,
  pagination?: PaginationState,
  pendingUndo?: PendingSidebarListUndo,
  init?: ResponseInit,
) {
  return render(
    <ShellOrFragment
      activeItem={activeItem}
      sidebarEntries={sidebarEntries}
      pagination={pagination}
      pendingUndo={pendingUndo}
    >
      {content}
    </ShellOrFragment>,
    init,
  )
}

function ShellOrFragment(
  handle: Handle<{
    activeItem: ListsNavItem
    sidebarEntries: ListSidebarEntry[]
    pagination?: PaginationState | undefined
    pendingUndo?: PendingSidebarListUndo | undefined
    children?: RemixNode
  }>,
) {
  return () => {
    let { activeItem, sidebarEntries, pagination, pendingUndo, children } = handle.props
    if (isFrameRequest()) {
      return (
        <ListsLayout
          activeItem={activeItem}
          sidebarEntries={sidebarEntries}
          pagination={pagination}
          pendingUndo={pendingUndo}
        >
          {/* The lists editor is its own frame shell, so a PRG that follows
              in-frame has to surface the flash here; the document path renders
              through Layout instead. */}
          <FlashFragment>{children}</FlashFragment>
        </ListsLayout>
      )
    }
    if (getContext().request.method !== 'GET') {
      return (
        <Layout>
          <ListsLayout
            activeItem={activeItem}
            sidebarEntries={sidebarEntries}
            pagination={pagination}
            pendingUndo={pendingUndo}
          >
            {children}
          </ListsLayout>
        </Layout>
      )
    }
    // Blocking: the shell content must be in the initial HTML so a
    // JavaScript-disabled browser sees the list page (see app/ui/frame-shell.tsx).
    return <FrameShell name={frameTarget} blocking />
  }
}

/**
 * The active sidebar search term from the current frame URL. List links and
 * pagination links must carry it forward, otherwise paging out of a filtered
 * result set silently shows unfiltered lists (the admin grid already preserves
 * its filter across pagination).
 */
function currentFilter(): string | null {
  return new URL(getContext().request.url).searchParams.get('filter')
}

function currentSort(): 'recent' | 'name' | 'count' {
  let value = new URL(getContext().request.url).searchParams.get('sort')
  return value === 'name' || value === 'count' ? value : 'recent'
}

function currentSize(): string | null {
  let value = new URL(getContext().request.url).searchParams.get('size')
  if (value === 'all') return 'all'
  if (value && /^[0-9]+$/.test(value)) return value
  return null
}

/** Sidebar view state that must survive search, pagination and list links. */
function appendSidebarParams(params: URLSearchParams) {
  let filter = currentFilter()
  if (filter) params.set('filter', filter)
  let sort = currentSort()
  if (sort !== 'recent') params.set('sort', sort)
  let size = currentSize()
  if (size) params.set('size', size)
}

/**
 * Append the current sidebar state to a form action. POST forms do not pick up
 * the page query automatically, so the copy/delete controllers otherwise see
 * an empty URL and redirect back to an unfiltered first page.
 */
function withSidebarState(href: string): string {
  let params = new URLSearchParams()
  let offset = new URL(getContext().request.url).searchParams.get('offset')
  if (offset) params.set('offset', offset)
  appendSidebarParams(params)
  let query = params.toString()
  if (!query) return href
  return href + (href.includes('?') ? '&' : '?') + query
}

function buildListHref(listId: number, pagination?: PaginationState): string {
  let params = new URLSearchParams()
  params.set('load', String(listId))
  appendSidebarParams(params)
  if (pagination && pagination.offset > 0) {
    params.set('offset', String(pagination.offset))
  }
  return routes.lists.index.href() + '?' + params.toString()
}

/**
 * Link target for the sidebar's clear-search control. It keeps the open list
 * and the sort/page-size choices but drops the filter and the page offset (a
 * filtered result set has different pages than the unfiltered one).
 */
function buildClearSearchHref(activeId: number | null): string {
  let params = new URLSearchParams()
  if (activeId != null) params.set('load', String(activeId))
  let sort = currentSort()
  if (sort !== 'recent') params.set('sort', sort)
  let size = currentSize()
  if (size) params.set('size', size)
  let query = params.toString()
  return routes.lists.index.href() + (query ? '?' + query : '')
}

function sidebarUndoLabel(undo: PendingSidebarListUndo): string {
  let title = undo.title.trim()
  if (title) return title
  let description = undo.description.trim()
  if (description) return description
  return UNTITLED_LIST_LABEL
}

function buildPageHref(
  offset: number,
  _pagination: PaginationState,
  activeId: number | null,
): string {
  let params = new URLSearchParams()
  params.set('offset', String(offset))
  let loadParam = new URL(getContext().request.url).searchParams.get('load')
  // Carry the open list across pagination too. A list opened by the default
  // "most recent" rule has no `load` in the URL, so fall back to the active id
  // or paging would reset the editor to the new-list form.
  if (loadParam) {
    params.set('load', loadParam)
  } else if (activeId != null) {
    params.set('load', String(activeId))
  }
  appendSidebarParams(params)
  return routes.lists.index.href() + '?' + params.toString()
}

function ListsLayout(
  handle: Handle<{
    activeItem: ListsNavItem
    sidebarEntries: ListSidebarEntry[]
    pagination?: PaginationState | undefined
    pendingUndo?: PendingSidebarListUndo | undefined
    children?: RemixNode
  }>,
) {
  return () => {
    let { activeItem, sidebarEntries, pagination, pendingUndo, children } = handle.props
    let activeListId =
      typeof activeItem === 'string' && activeItem.startsWith('list:')
        ? Number(activeItem.slice(5))
        : null
    let filterValue = currentFilter() ?? ''
    // The sidebar already receives each visible list's label; derive suggestions
    // only from that page-local data, never from item labels it does not expose.
    let filterSuggestions = [
      ...new Set(sidebarEntries.map((entry) => entry.label.trim()).filter(Boolean)),
    ]
    let pageLimit = pagination?.limit ?? 15
    let sizeValue = currentSize() ?? (pageLimit >= 100 ? 'all' : String(pageLimit))
    let sizeOptions =
      sizeValue === 'all' || ['15', '30', '50'].includes(sizeValue)
        ? ['15', '30', '50']
        : ['15', '30', '50', sizeValue].toSorted((a, b) => Number(a) - Number(b))
    let resultCount = pagination?.total ?? sidebarEntries.length
    let resultLabel = filterValue
      ? `${resultCount} Treffer`
      : `${resultCount} ${resultCount === 1 ? 'Liste' : 'Listen'}`
    return (
      <div
        mix={[
          shellStyle,
          shellAlignStretchStyle,
          shellFullHeightStyle,
          shellResponsiveStyle,
          listsShellResponsiveStyle,
          listsSidebarColumnsStyle,
        ]}
      >
        <aside
          id="sidebar-shell-nav"
          mix={[
            sidebarStyle,
            compactSidebarStyle,
            sidebarScrollContainerStyle,
            listsSidebarResponsiveStyle,
          ]}
        >
          <nav
            mix={[navStyle, navScrollStyle, navUndoFocusStyle]}
            tabIndex={-1}
            data-undo-focus-region="true"
          >
            {/*
              A real GET form (not a JS-driven URL builder): the browser
              serializes `filter` and the hidden `load` id into /lists, so search
              works without JS. The lists frame reloads on submit with JS.
            */}
            <form
              method="get"
              action={routes.lists.index.href()}
              data-rmx-target={frameTarget}
              data-rmx-reset-focus="manual"
              data-rmx-history="replace"
              data-lists-search="true"
              mix={sidebarFormStyle}
            >
              <div mix={searchFormStyle}>
                <FilterAutocomplete
                  id="lists-sidebar-search"
                  type="search"
                  variant="sidebar"
                  defaultValue={filterValue}
                  placeholder="Listen oder Einträge suchen…"
                  ariaLabel="Listen und Einträge suchen"
                  suggestions={filterSuggestions}
                />
                {activeListId !== null ? (
                  <input type="hidden" name="load" value={activeListId} />
                ) : null}
                <ListsSearch />
                {filterValue ? (
                  /*
                    The field clears itself on Escape in the enhanced browser
                    runtime, but Firefox has no native clear button for
                    <input type="search">. Add an explicit reset link while a
                    filter is active (works without JS). The submit button
                    stays: without it a no-JS user could not apply the
                    sort/page-size selects either.
                  */
                  <a
                    href={buildClearSearchHref(activeListId)}
                    data-rmx-target={frameTarget}
                    aria-label="Suche zurücksetzen"
                    title="Suche zurücksetzen"
                    data-lists-search-clear
                    mix={searchButtonStyle}
                  >
                    <Glyph name="close" width={14} height={14} />
                  </a>
                ) : null}
                <button
                  type="submit"
                  aria-label="Listen und Einträge suchen"
                  title="Suchen"
                  mix={searchButtonStyle}
                >
                  <Glyph name="search" width={14} height={14} />
                </button>
              </div>
              <div mix={sidebarControlsRowStyle}>
                <select
                  name="sort"
                  data-lists-sidebar-select
                  defaultValue={currentSort()}
                  aria-label="Listen sortieren"
                  title="Sortierung der Seitenleiste"
                  mix={sidebarSelectStyle}
                >
                  <option value="recent">Zuletzt geändert</option>
                  <option value="name">Name A–Z</option>
                  <option value="count">Meiste Einträge</option>
                </select>
                <select
                  name="size"
                  data-lists-sidebar-select
                  defaultValue={sizeValue}
                  aria-label="Listen pro Seite"
                  title="Anzahl der Listen pro Seite"
                  mix={sidebarSelectStyle}
                >
                  {sizeOptions.map((value) => (
                    <option key={value} value={value}>
                      {value} pro Seite
                    </option>
                  ))}
                  <option value="all">Alle (max. 100)</option>
                </select>
                <span
                  mix={sidebarResultCountStyle}
                  data-sidebar-result-count
                  title={
                    pagination?.total != null
                      ? `${sidebarEntries.length} von ${pagination.total} sichtbar`
                      : undefined
                  }
                >
                  {resultLabel}
                </span>
              </div>
            </form>
            <NavLink
              key="new"
              href={routes.lists.index.href() + '?new=1'}
              target={frameTarget}
              active={activeItem === 'new'}
              mix={[
                navLinkStyle,
                compactNavLinkStyle,
                newListEntryStyle,
                activeItem === 'new' && navActiveStyle,
              ].filter(Boolean)}
            >
              <span mix={newListPlusStyle} aria-hidden="true">
                +
              </span>
              Neue Liste
            </NavLink>
            {pendingUndo ? (
              <div
                key={`undo-${pendingUndo.id}`}
                data-undo-notice=""
                data-undo-id={String(pendingUndo.id)}
                data-undo-timeout={String(LISTS_SIDEBAR_UNDO_WINDOW_MS)}
                mix={sidebarUndoNoticeStyle}
              >
                <div mix={sidebarUndoContentStyle}>
                  <span role="status" mix={sidebarUndoTextStyle}>
                    Liste „{sidebarUndoLabel(pendingUndo)}“ entfernt.
                  </span>
                  <form
                    method="POST"
                    action={withSidebarState(routes.lists.restore.href({ id: pendingUndo.id }))}
                    data-rmx-target={frameTarget}
                    data-undo-restore={String(pendingUndo.id)}
                    {...inPlaceFrameFormAttrs}
                    mix={sidebarUndoFormStyle}
                  >
                    <CsrfTokenInput />
                    <button type="submit" data-undo-action="" mix={sidebarUndoButtonStyle}>
                      Rückgängig
                    </button>
                  </form>
                </div>
                <span aria-hidden="true" data-undo-progress="" mix={sidebarUndoProgressStyle} />
              </div>
            ) : null}
            {sidebarEntries.map((entry) => {
              let listId =
                typeof entry.id === 'string' && entry.id.startsWith('list:')
                  ? Number(entry.id.slice(5))
                  : null
              let href =
                listId !== null ? buildListHref(listId, pagination) : routes.lists.index.href()
              let noDescription = !entry.label.trim()
              let displayName = noDescription ? UNTITLED_LIST_LABEL : entry.label
              return (
                <div
                  key={entry.id}
                  mix={entryRowStyle}
                  draggable="true"
                  data-list-id={listId ?? undefined}
                  data-list-untitled={noDescription ? '' : undefined}
                  data-updated-at={entry.updatedAt ?? undefined}
                >
                  <NavLink
                    href={href}
                    target={frameTarget}
                    active={activeItem === entry.id}
                    mix={[
                      navLinkStyle,
                      compactNavLinkStyle,
                      entryNavLinkStyle,
                      activeItem === entry.id && navActiveStyle,
                    ].filter(Boolean)}
                    title={displayName}
                  >
                    <span mix={nameColumnStyle}>
                      <span
                        mix={[noDescription ? descEmptyStyle : undefined, truncateStyle].filter(
                          Boolean,
                        )}
                        data-list-name
                      >
                        {displayName}
                      </span>
                      {entry.updatedAt != null && (
                        <span mix={updatedAtStyle} data-list-updated-at>
                          {formatRelativeTimeDE(entry.updatedAt)}
                        </span>
                      )}
                    </span>
                    <span
                      mix={countBadgeStyle}
                      data-list-count
                      title={
                        entry.doneCount != null
                          ? `${entry.doneCount} von ${entry.count} erledigt`
                          : `${entry.count} Eintr${entry.count !== 1 ? 'äge' : 'ag'}`
                      }
                      aria-label={
                        entry.doneCount != null
                          ? `${entry.doneCount} von ${entry.count} erledigt`
                          : `${entry.count} Eintr${entry.count !== 1 ? 'äge' : 'ag'}`
                      }
                    >
                      {entry.doneCount != null && (
                        <span
                          aria-hidden="true"
                          mix={[
                            countRingStyle,
                            css({
                              background: `conic-gradient(${theme.colors.success.background} ${
                                entry.count > 0
                                  ? Math.round((entry.doneCount / entry.count) * 100)
                                  : 0
                              }%, ${theme.colors.border.default} 0)`,
                            }),
                          ]}
                        />
                      )}
                      {entry.doneCount != null ? `${entry.doneCount}/${entry.count}` : entry.count}
                    </span>
                  </NavLink>
                  {listId !== null && (
                    <>
                      {/*
                        The kebab stays visible for touch/keyboard and as the menu
                        trigger. On desktop, hovering or focusing the row reveals a
                        compact action overlay just to its left; the same action
                        group becomes the inline touch menu below 901px.
                      */}
                      <button
                        type="button"
                        draggable="false"
                        data-list-menu-button
                        aria-expanded="false"
                        aria-controls={`list-row-menu-${listId}`}
                        aria-label={`Weitere Aktionen für "${displayName}"`}
                        title="Weitere Aktionen"
                        mix={listMenuButtonStyle}
                      >
                        <span aria-hidden="true">⋯</span>
                      </button>
                      <div
                        id={`list-row-menu-${listId}`}
                        data-list-menu
                        data-list-actions-overlay={listId}
                        role="group"
                        aria-label={`Aktionen für "${displayName}"`}
                        draggable="false"
                        mix={listMenuStyle}
                      >
                        <button
                          type="button"
                          draggable="false"
                          data-list-rename-btn
                          mix={[listMenuItemStyle, listOverlayActionStyle]}
                          aria-label={`Liste "${displayName}" umbenennen`}
                          title="Liste umbenennen"
                        >
                          <span aria-hidden="true" mix={listActionGlyphStyle}>
                            <Glyph name="edit" width={14} height={14} />
                          </span>
                          <span mix={listActionLabelStyle}>Umbenennen</span>
                        </button>
                        <button
                          type="button"
                          draggable="false"
                          data-list-copy-here-btn
                          mix={[listMenuItemStyle, listOverlayActionStyle]}
                          aria-label={`Elemente der geöffneten Liste in "${displayName}" kopieren`}
                          title="Elemente der geöffneten Liste hierher kopieren"
                        >
                          <span aria-hidden="true" mix={listActionGlyphStyle}>
                            <Glyph name="arrowRight" width={14} height={14} />
                          </span>
                          <span mix={listActionLabelStyle}>Elemente hierher kopieren</span>
                        </button>
                        <form
                          method="POST"
                          action={withSidebarState(routes.lists.copy.href({ id: listId }))}
                          data-rmx-target={frameTarget}
                          {...inPlaceFrameFormAttrs}
                          mix={listMenuFormStyle}
                        >
                          <CsrfTokenInput />
                          <button
                            type="submit"
                            draggable="false"
                            data-list-copy-btn
                            mix={[listMenuItemStyle, listOverlayActionStyle]}
                            aria-label={`Liste "${displayName}" duplizieren`}
                            title="Liste duplizieren"
                          >
                            <span aria-hidden="true" mix={listActionGlyphStyle}>
                              <Glyph name="copy" width={14} height={14} />
                            </span>
                            <span mix={listActionLabelStyle}>Duplizieren</span>
                          </button>
                        </form>
                        <a
                          href={routes.lists.pdf.href({ id: listId })}
                          data-rmx-document
                          data-list-pdf={listId}
                          draggable="false"
                          mix={[listMenuItemStyle, listOverlayActionStyle]}
                          aria-label={`Liste "${displayName}" als PDF exportieren`}
                          title="Als PDF exportieren"
                        >
                          <span aria-hidden="true" mix={listActionGlyphStyle}>
                            <Glyph name="download" width={14} height={14} />
                          </span>
                          <span mix={listActionLabelStyle}>PDF exportieren</span>
                        </a>
                        <form
                          method="POST"
                          action={withSidebarState(routes.lists.destroy.href({ id: listId }))}
                          data-rmx-target={frameTarget}
                          data-undo-delete=""
                          {...inPlaceFrameFormAttrs}
                          mix={listMenuFormStyle}
                        >
                          <CsrfTokenInput />
                          <button
                            type="submit"
                            draggable="false"
                            data-list-delete-btn
                            mix={[listMenuItemStyle, listOverlayActionStyle, listMenuDeleteStyle]}
                            aria-label={`Liste "${displayName}" löschen`}
                            title="Liste löschen"
                          >
                            <span aria-hidden="true" mix={listActionGlyphStyle}>
                              <Glyph name="trash" width={14} height={14} />
                            </span>
                            <span mix={listActionLabelStyle}>Löschen</span>
                          </button>
                        </form>
                      </div>
                    </>
                  )}
                </div>
              )
            })}
            <ListNameEdit />
            <ListsSidebarKeyboard />
            <ListsRowActions />
            <ListsSidebarUndo />
            {sidebarEntries.length === 0 && (
              <div mix={emptyStateStyle} data-lists-empty-state>
                <p mix={emptyHintStyle}>
                  {filterValue ? 'Keine Treffer' : 'Keine gespeicherten Listen'}
                </p>
                {filterValue ? (
                  <a
                    href={buildClearSearchHref(activeListId)}
                    data-rmx-target={frameTarget}
                    mix={emptyCtaStyle}
                    data-lists-search-reset
                  >
                    Suche zurücksetzen
                  </a>
                ) : (
                  <NavLink
                    href={routes.lists.index.href() + '?new=1'}
                    target={frameTarget}
                    mix={emptyCtaStyle}
                  >
                    + Erste Liste erstellen
                  </NavLink>
                )}
              </div>
            )}
          </nav>
          {/* Kept outside the scrolling <nav> so the controls stay pinned to the
              bottom of the sidebar instead of scrolling out of / clipping at the
              panel edge. */}
          {pagination && sidebarEntries.length > 0 && (
            <div mix={paginationStyle}>
              {pagination.offset > 0 ? (
                <NavLink
                  href={buildPageHref(
                    pagination.offset - pagination.limit,
                    pagination,
                    activeListId,
                  )}
                  target={frameTarget}
                  prefetch="intent"
                  mix={paginationBtnStyle}
                  aria-label="Vorherige Seite"
                  title="Vorherige Seite"
                >
                  ←
                </NavLink>
              ) : (
                <span mix={paginationBtnDisabledStyle} aria-hidden="true">
                  ←
                </span>
              )}
              <span mix={pageIndicatorStyle}>
                Seite {Math.floor(pagination.offset / pagination.limit) + 1}
              </span>
              {pagination.hasMore ? (
                <NavLink
                  href={buildPageHref(
                    pagination.offset + pagination.limit,
                    pagination,
                    activeListId,
                  )}
                  target={frameTarget}
                  prefetch="intent"
                  mix={paginationBtnStyle}
                  aria-label="Nächste Seite"
                  title="Nächste Seite"
                >
                  →
                </NavLink>
              ) : (
                <span mix={paginationBtnDisabledStyle} aria-hidden="true">
                  →
                </span>
              )}
            </div>
          )}
        </aside>
        <section mix={contentStyle} data-frame-transition-page={FRAME_PAGE_TRANSITION_CONTENT}>
          <button
            id="sidebar-shell-toggle"
            type="button"
            aria-expanded="false"
            aria-controls="sidebar-shell-nav"
            mix={sidebarToggleStyle}
          >
            <Glyph name="menu" width={16} height={16} /> Listen
          </button>
          {children}
        </section>
        {/*
          The confirm dialog is fixed-position. Mounting it inside the sticky
          sidebar trapped it in that stacking context: after a list-to-list
          drag, the editor section painted above the dialog and swallowed its
          clicks. Keeping it as a direct child of the page grid preserves the
          viewport-wide overlay.
        */}
        <SidebarToggle />
      </div>
    )
  }
}

const countBadgeStyle = css({
  marginLeft: 'auto',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '4px',
  minWidth: '20px',
  height: '20px',
  padding: '0 6px',
  background: theme.colors.border.default,
  borderRadius: theme.radius.full,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.secondary,
})

const descEmptyStyle = css({
  fontStyle: 'italic',
  color: theme.colors.text.muted,
  fontSize: theme.fontSize.xs,
})

const emptyHintStyle = css({
  padding: `${theme.space.sm} ${theme.space.md}`,
  color: theme.colors.text.muted,
  fontSize: theme.fontSize.xs,
})

const entryRowStyle = css({
  display: 'flex',
  // The inline touch menu wraps onto its own line inside the row. On desktop
  // the same action container is absolutely positioned over the row instead.
  flexWrap: 'wrap',
  alignItems: 'center',
  rowGap: '2px',
  position: 'relative',
  '&:focus-visible': {
    outline: `2px solid ${theme.colors.focus.ring}`,
    outlineOffset: '-2px',
  },
  // Reveal the desktop overlay only after the pointer reaches the kebab, then
  // keep it open while the pointer is inside the action group. Revealing it on
  // row hover made the overlay appear underneath the cursor and steal clicks
  // intended for the list link. Keyboard focus still reveals it for discovery.
  '&:has([data-list-menu-button]:hover, [data-list-menu]:hover) [data-list-menu]': {
    opacity: '1',
    pointerEvents: 'auto',
  },
  '&:has(:focus-visible) [data-list-menu]': {
    opacity: '1',
    pointerEvents: 'auto',
  },
  [sidebarOverlayMedia]: {
    // The overlay covers this edge of the row; hide the count instead of
    // letting it peek out from behind the buttons.
    '&:has([data-list-menu-button]:hover, [data-list-menu]:hover) [data-list-count]': {
      opacity: '0',
    },
    '&:has(:focus-visible) [data-list-count]': { opacity: '0' },
  },
})

/**
 * One visible 44px kebab per row. It stays beside the link at every width; on
 * desktop the hover overlay appears immediately to its left, and on touch the
 * trigger opens the inline menu.
 */
const listMenuButtonStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  width: '44px',
  height: '44px',
  padding: 0,
  border: 'none',
  borderRadius: theme.radius.sm,
  background: 'transparent',
  color: theme.colors.text.secondary,
  cursor: 'pointer',
  fontFamily: theme.fontFamily.sans,
  fontSize: theme.fontSize.md,
  lineHeight: theme.lineHeight.none,
  ':hover': {
    background: theme.surface.lvl2,
    color: theme.colors.text.primary,
  },
  '&[aria-expanded="true"]': {
    background: theme.surface.lvl2,
    color: theme.colors.text.primary,
  },
  '&:focus-visible': {
    outline: `2px solid ${theme.colors.focus.ring}`,
    outlineOffset: '-2px',
  },
})

/**
 * Inline menu: a second flex line inside the row. Rendering it inline (rather
 * than position: absolute) keeps it out of the sidebar scroller's clip. It is
 * display: none while closed, which also removes its buttons from the tab order.
 */
const listMenuStyle = css({
  flexBasis: '100%',
  display: 'none',
  gridTemplateColumns: '1fr',
  gap: '2px',
  // Touch/narrow fallback: the menu is an inline second flex line so it cannot
  // be clipped by the scrolling <nav>.
  margin: `0 ${theme.space.xs} ${theme.space.xs}`,
  padding: '2px',
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.md,
  backgroundColor: theme.surface.lvl0,
  boxShadow: theme.shadow.xs,
  '&[data-list-menu-open]': {
    display: 'grid',
  },
  [sidebarOverlayMedia]: {
    // Desktop: the action group is a joined overlay immediately left of the
    // kebab, which remains visible and clickable. display is forced because the
    // base rule hides the inline touch menu while closed;
    // opacity/pointer-events handle the hover reveal instead.
    flexBasis: 'auto',
    display: 'inline-flex !important',
    gridTemplateColumns: 'none',
    alignItems: 'stretch',
    gap: 0,
    position: 'absolute',
    top: '50%',
    // Match the kebab's 44px footprint so the trigger stays outside the overlay.
    right: '44px',
    transform: 'translateY(-50%)',
    margin: 0,
    padding: 0,
    borderRadius: theme.radius.md,
    borderColor: theme.colors.border.control,
    backgroundColor: theme.surface.lvl2,
    boxShadow: theme.shadow.sm,
    overflow: 'hidden',
    opacity: 0,
    pointerEvents: 'none',
    zIndex: 2,
  },
})

const listMenuFormStyle = css({
  margin: 0,
  padding: 0,
  display: 'flex',
  [sidebarOverlayMedia]: {
    // Let the form's button become a direct flex child of the overlay group.
    display: 'contents',
  },
})

const listMenuItemStyle = css({
  display: 'flex',
  alignItems: 'center',
  width: '100%',
  minHeight: '44px',
  padding: `0 ${theme.space.sm}`,
  border: 'none',
  borderRadius: theme.radius.sm,
  background: 'transparent',
  color: theme.colors.text.secondary,
  fontFamily: theme.fontFamily.sans,
  fontSize: theme.fontSize.sm,
  textAlign: 'left',
  textDecoration: 'none',
  cursor: 'pointer',
  ':hover': {
    background: theme.surface.lvl2,
    color: theme.colors.text.primary,
  },
  '&:focus-visible': {
    outline: `2px solid ${theme.colors.focus.ring}`,
    outlineOffset: '-2px',
  },
})

/** Desktop-only compact segment; touch/narrow keeps the full-width menu item. */
const listOverlayActionStyle = css({
  [sidebarOverlayMedia]: {
    display: 'inline-flex !important',
    alignItems: 'center',
    justifyContent: 'center',
    width: '30px !important',
    minHeight: '28px !important',
    height: '28px',
    padding: '0 !important',
    border: 'none',
    borderRight: `1px solid ${theme.colors.border.control}`,
    borderRadius: `${theme.radius.none} !important`,
    background: theme.surface.lvl2,
    color: theme.colors.text.secondary,
    textAlign: 'center',
    ':hover': {
      background: theme.surface.lvl3,
      color: theme.colors.text.primary,
    },
    '&:focus-visible': {
      position: 'relative',
      outline: `2px solid ${theme.colors.focus.ring}`,
      outlineOffset: '-2px',
      zIndex: 1,
    },
  },
})

const listActionGlyphStyle = css({
  display: 'none',
  [sidebarOverlayMedia]: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
})

/** Hide the text label only where the icon-only overlay is active. */
const listActionLabelStyle = css({
  [sidebarOverlayMedia]: {
    display: 'none',
  },
})

const listMenuDeleteStyle = css({
  color: theme.surface.dangerText,
  ':hover': {
    background: theme.colors.action.danger.background,
    color: theme.colors.action.danger.foreground,
  },
  [sidebarOverlayMedia]: {
    borderRight: 'none',
  },
})

/**
 * Reclaims the sidebar's horizontal padding so the saved-list rows (name +
 * count badge) get the width instead of empty gutters.
 */
const compactSidebarStyle = css({
  paddingLeft: theme.space.xs,
  paddingRight: theme.space.xs,
})

/**
 * Tighter rhythm than the shared `navLinkStyle` so more saved lists fit in the
 * sidebar before it scrolls and each row has more horizontal room.
 */
const compactNavLinkStyle = css({
  paddingTop: theme.space.xs,
  paddingBottom: theme.space.xs,
  paddingLeft: theme.space.xs,
  paddingRight: theme.space.xs,
})

const entryNavLinkStyle = css({
  flex: 1,
  minWidth: 0,
})

/**
 * The "Neue Liste" entry is an action, not a saved row: a dashed outline, a
 * leading plus and an accent label separate it from the list rows below so it
 * can't be mistaken for one of them.
 */
const newListEntryStyle = css({
  gap: theme.space.xs,
  marginBottom: theme.space.xs,
  border: `1px dashed ${theme.colors.border.strong}`,
  borderRadius: theme.radius.md,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.focus.ring,
})

const newListPlusStyle = css({
  fontSize: theme.fontSize.md,
  lineHeight: theme.lineHeight.none,
  fontWeight: theme.fontWeight.bold,
})

const nameColumnStyle = css({
  display: 'flex',
  flexDirection: 'column',
  minWidth: 0,
  flex: 1,
})

const updatedAtStyle = css({
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.muted,
  lineHeight: theme.lineHeight.tight,
})

const truncateStyle = css({
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
})

const paginationStyle = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.space.xs,
  padding: `${theme.space.sm} calc(${theme.space.xs} + 3px)`,
  borderTop: `1px solid ${theme.colors.border.default}`,
  // Pin the pagination to the bottom of the full-height sidebar so there is no
  // empty space below it; a short list leaves the free space above it instead.
  marginTop: 'auto',
})

// 32x32 keeps the paging arrows above the WCAG 2.2 minimum target (24x24)
// and makes the only two pagination controls in the sidebar comfortable to
// hit; the old padded text link measured 23x25.
const paginationBtnStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  width: '32px',
  height: '32px',
  padding: 0,
  whiteSpace: 'nowrap',
  fontSize: theme.fontSize.md,
  borderRadius: theme.radius.sm,
  color: theme.colors.text.secondary,
  textDecoration: 'none',
  ':hover': {
    background: theme.surface.lvl2,
    color: theme.colors.text.primary,
  },
  '&:focus-visible': {
    outline: `2px solid ${theme.colors.focus.ring}`,
    outlineOffset: '1px',
  },
})

const paginationBtnDisabledStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  width: '32px',
  height: '32px',
  padding: 0,
  whiteSpace: 'nowrap',
  fontSize: theme.fontSize.md,
  color: theme.colors.text.muted,
  opacity: 0.5,
})

const pageIndicatorStyle = css({
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.muted,
  whiteSpace: 'nowrap',
})

/**
 * Phone layout for the /lists shell. The custom full-height grid used to omit
 * any responsive overrides, so on phones the fixed 220px sidebar column left the
 * editor in a ~60px sliver. On <=768px the shell drops the viewport-height
 * constraint and the sidebar becomes a toggleable panel above the editor; the
 * top-level Layout page container already scrolls.
 */
const listsShellResponsiveStyle = css({
  [media.lower.md]: {
    height: 'auto',
    gridTemplateRows: 'auto',
  },
})

/**
 * /lists is a list-of-lists navigator, so its sidebar needs more room than the
 * shared 220px shell column: the row name is the only thing that identifies a
 * list and it was truncating after ~15 characters. Adaptive, and scoped to
 * desktop so it cannot fight the single-column phone layout.
 */
const listsSidebarColumnsStyle = css({
  [media.higher.md]: {
    gridTemplateColumns: 'clamp(220px, 24vw, 300px) minmax(0, 1fr)',
  },
})

/** Phone panel for the saved-lists sidebar: hidden until the "Listen" toggle
 *  adds the is-open class (wired by the shared SidebarToggle client entry). */
const listsSidebarResponsiveStyle = css({
  [media.lower.md]: {
    display: 'none',
    position: 'static',
    maxHeight: '70vh',
    '&.is-open': {
      display: 'flex',
      flexDirection: 'column',
      overflowY: 'auto',
    },
  },
})
