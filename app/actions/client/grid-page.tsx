import type { Handle } from 'remix/component'
import { css } from 'remix/component'
import { buttonLink } from '../../ui/theme/button.ts'
import { Glyph } from '../../ui/theme/glyph/glyph.tsx'

import type { Client } from '../../data/schema.ts'
import { FrameRefreshButton } from './public/grid-refresh-button.tsx'
import { routes } from '../../routes.ts'
import { getSelfFrameTarget, inPlaceFrameFormAttrs } from '../../utils/frame-target.ts'
import { RestfulForm } from '../../ui/restful-form.tsx'
import { GridStateHiddenInputs } from '../../ui/grid-state-hidden.tsx'
import { table } from '../../ui/mixins/admin-table.ts'
import {
  buildSortUrl,
  buildPaginationUrl,
  buildCreateUrl,
  buildEditUrl,
  buildFilterParams,
} from '../../ui/mixins/admin-urls.ts'
import { GridEmptyState } from '../../ui/grid/grid-empty-state.tsx'
import { GridTable } from '../../ui/grid/grid-table.tsx'
import { SortHeader } from '../../ui/grid/sort-header.tsx'
import { GridStateScript } from '../../ui/grid-state-script.tsx'
import { gridPagination } from '../../ui/grid-pagination.tsx'
import { dataGridFill, dataGridWrap } from '../../ui/mixins/data-grid.ts'
import { PAGE_SIZE_KEYS, type PageSizeKey } from '../../utils/get-page-size.ts'
import { formatUtcDateDE } from '../../utils/date-utils.ts'
import { ClientsContextMenu } from './public/clients-context-menu.tsx'
import { AdminRowDeleteUndo } from '../../ui/admin-row-delete-undo.browser.tsx'
import { clientStatusIsActive, clientStatusLabel } from './client-status.ts'
import { AdminRowActionsOverlay } from '../../ui/admin-row-actions-overlay.browser.tsx'
import { FilterAutocomplete } from '../../ui/filter-autocomplete.browser.tsx'
import { CLIENT_UNDO_WINDOW_MS, type PendingClientUndo } from './undo-state.ts'
import { clientEditItemTransition } from './public/client-edit-transition.ts'
import { theme } from '../../ui/theme/theme.ts'

type Row = Client

interface ClientGridPageProps {
  rows: Row[]
  offset: number
  hasPrev: boolean
  hasNext: boolean
  total?: number | undefined
  sortField?: string | null
  sortOrder?: 'asc' | 'desc'
  filter?: string | undefined
  status?: string | undefined
  pageSize?: number
  pageKey?: PageSizeKey
  pageSizeOverride?: number | null
  editingId?: number | null
  creating?: boolean
  pendingUndo?: PendingClientUndo | undefined
}

const ADMIN_BASE = routes.admin.clients.index.href()

/** Keep an open edit/create panel on grid navigations (sort, paging, tabs). */
function withPanelState(
  href: string,
  editingId: number | null | undefined,
  creating: boolean,
): string {
  let panel = editingId ? `editing=${editingId}` : creating ? 'creating=true' : ''
  if (!panel) return href
  return href + (href.includes('?') ? '&' : '?') + panel
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const smallBtnStyle = css({
  minHeight: '1.75rem',
  paddingInline: '0.5rem',
  fontSize: theme.fontSize.xs,
})

/** Focused grid shown beside the edit/create panel in the narrow sidebar shell. */
const focusedTableStyle = css({
  minWidth: '480px !important',
})

// Server-rendered inline undo notice. The client entry only owns its
// countdown/focus behavior; the restore form is already in the HTML, so undo
// also works without JavaScript until the next navigation.
const undoNoticeCellStyle = css({
  padding: `${theme.space.sm} ${theme.space.md}`,
  backgroundColor: theme.surface.lvl1,
  borderBottom: `1px solid ${theme.colors.border.subtle}`,
  color: theme.colors.text.secondary,
  fontSize: theme.fontSize.sm,
  lineHeight: theme.lineHeight.normal,
  whiteSpace: 'normal',
  textAlign: 'left',
})

const undoNoticeContentStyle = css({
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: theme.space.sm,
})

const undoNoticeTextStyle = css({
  color: theme.colors.text.secondary,
})

const undoNoticeFormStyle = css({
  display: 'inline-flex',
  margin: 0,
  padding: 0,
})

const undoNoticeButtonStyle = css({
  font: 'inherit',
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.link,
  background: 'none',
  border: 'none',
  padding: `${theme.space.xs} ${theme.space.sm}`,
  cursor: 'pointer',
  textDecoration: 'underline',
  '&:focus-visible': {
    outline: `2px solid ${theme.colors.focus.ring}`,
    outlineOffset: '2px',
  },
})

const undoProgressStyle = css({
  display: 'block',
  height: '2px',
  marginTop: theme.space.xs,
  backgroundColor: theme.colors.focus.ring,
  transformOrigin: 'left center',
})

const gridRootStyle = css({
  '&:focus': { outline: 'none' },
})

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

function ClientGridPage(handle: Handle<ClientGridPageProps>) {
  return () => {
    let {
      rows,
      offset,
      hasPrev,
      hasNext,
      total,
      sortField = null,
      sortOrder = 'desc',
      filter,
      status,
      pageSize = 15,
      pageKey = PAGE_SIZE_KEYS.adminClients,
      pageSizeOverride = null,
      editingId,
      creating = false,
      pendingUndo,
    } = handle.props
    let sortCol = sortField ?? 'registered'
    let pageStart = rows.length > 0 ? offset + 1 : 0
    let pageEnd = offset + rows.length
    let currentPage = pageSize > 0 ? Math.floor(offset / pageSize) + 1 : 0
    let totalPages = total != null && pageSize > 0 ? Math.ceil(total / pageSize) : 0
    let statusFilter = status ?? ''
    let isStatusFilter = statusFilter === 'active' || statusFilter === 'inactive'
    let hasPanel = Boolean(editingId || creating)
    let columnCount = hasPanel ? 5 : 7
    let showTable = rows.length > 0 || pendingUndo !== undefined
    let preservePanel = (href: string) => withPanelState(href, editingId, creating)
    let statusTabHref = (nextStatus?: 'active' | 'inactive') =>
      preservePanel(
        ADMIN_BASE +
          '?' +
          buildFilterParams(filter ?? '', sortCol, sortOrder, 0, undefined, nextStatus),
      )
    let clearSearchHref = preservePanel(
      ADMIN_BASE +
        '?' +
        buildFilterParams(
          '',
          sortCol,
          sortOrder,
          0,
          undefined,
          isStatusFilter ? statusFilter : undefined,
        ),
    )

    // Suggestions stay scoped to the rows this page already exposes. The
    // autocomplete filters locally, so no cross-page or cross-tenant query is
    // needed to make suggestions useful.
    let filterSuggestions = [
      ...new Set(
        rows
          .flatMap((row) => [row.name, row.email, String(row.id)])
          .map((value) => value.trim())
          .filter(Boolean),
      ),
    ]

    // Shared grid state carried across row actions / tab filter links.
    let gridState = {
      offset: String(offset),
      sort: sortCol,
      order: sortOrder,
      filter: filter ?? '',
      status: statusFilter,
    }

    // Row action URLs carry the same state as the hidden inputs so a reload of
    // the frame's committed action path resolves to the same page and sort.
    let rowActionParams = new URLSearchParams()
    if (offset > 0) rowActionParams.set('offset', String(offset))
    rowActionParams.set('sort', sortCol)
    rowActionParams.set('order', sortOrder)
    if (filter) rowActionParams.set('filter', filter)
    if (statusFilter) rowActionParams.set('status', statusFilter)
    let rowActionQuery = rowActionParams.toString()
    let rowActionSuffix = rowActionQuery ? '?' + rowActionQuery : ''

    return (
      <div
        mix={[dataGridFill, gridRootStyle]}
        id="client-grid-content"
        tabIndex={-1}
        data-undo-focus-region="true"
      >
        {/* Toolbar + Filter bar (single GET form → frame navigation) */}
        <form
          method="GET"
          action={ADMIN_BASE}
          data-rmx-target={getSelfFrameTarget()}
          data-rmx-history="replace"
          mix={table.filterBar}
        >
          <div mix={table.filterGroup}>
            {/* Status tabs always reset to the first page: keeping the previous
                offset while the result set changes can land on an empty page. */}
            <a
              href={statusTabHref()}
              data-rmx-target={getSelfFrameTarget()}
              aria-current={!isStatusFilter ? 'page' : undefined}
              mix={[table.filterTab, !isStatusFilter ? table.filterTabActive : undefined]}
            >
              Alle
            </a>
            <a
              href={statusTabHref('active')}
              data-rmx-target={getSelfFrameTarget()}
              aria-current={statusFilter === 'active' ? 'page' : undefined}
              mix={[table.filterTab, statusFilter === 'active' ? table.filterTabActive : undefined]}
            >
              Aktiv
            </a>
            <a
              href={statusTabHref('inactive')}
              data-rmx-target={getSelfFrameTarget()}
              aria-current={statusFilter === 'inactive' ? 'page' : undefined}
              mix={[
                table.filterTab,
                statusFilter === 'inactive' ? table.filterTabActive : undefined,
              ]}
            >
              Inaktiv
            </a>
          </div>
          {/* Preserve the active sort when searching so submitting the query does
              not silently reset the ordering. The offset is intentionally absent so
              a new search starts on page 1. */}
          <input type="hidden" name="sort" value={sortCol} />
          <input type="hidden" name="order" value={sortOrder} />
          {isStatusFilter ? <input type="hidden" name="status" value={statusFilter} /> : null}
          <FilterAutocomplete
            defaultValue={filter ?? ''}
            placeholder="Name, E-Mail oder ID..."
            ariaLabel="Nach Name, E-Mail oder ID suchen"
            suggestions={filterSuggestions}
          />
          <button type="submit" mix={table.searchBtn}>
            <Glyph name="search" width={14} height={14} /> Suchen
          </button>
          {filter ? (
            <a href={clearSearchHref} data-rmx-target={getSelfFrameTarget()} mix={table.clearLink}>
              Zurücksetzen
            </a>
          ) : null}
          <span mix={table.spacer} />
          {editingId ? <input type="hidden" name="editing" value={editingId} /> : null}
          {creating ? <input type="hidden" name="creating" value="true" /> : null}
          <FrameRefreshButton />
          {/* A link styled as a button, not an <a> wrapping a <button> (invalid
              nesting). buttonLink() applies the button styles to the link itself. */}
          <a
            href={buildCreateUrl(
              ADMIN_BASE,
              offset,
              sortCol,
              sortOrder,
              filter,
              undefined,
              statusFilter,
            )}
            data-rmx-target={getSelfFrameTarget()}
            mix={[buttonLink({ tone: 'primary' }), smallBtnStyle]}
          >
            <Glyph name="add" width={14} height={14} /> Neu anlegen
          </a>
        </form>

        {/* Table */}
        {!showTable ? (
          <div mix={table.wrap}>
            <GridEmptyState
              message={
                filter ? 'Keine Kunden für diese Suche gefunden.' : 'Keine Kunden vorhanden.'
              }
            />
          </div>
        ) : (
          <div
            mix={[table.wrap, table.mobileCards, dataGridWrap]}
            data-grid-scroll="true"
            data-clients-table-wrap="true"
            data-clients-table="true"
          >
            <GridTable
              caption="Kundenliste"
              hasPanel={hasPanel}
              mix={hasPanel ? focusedTableStyle : undefined}
              columns={[
                { hiddenWhenPanel: true, mix: css({ width: '80px' }) },
                {},
                {},
                { mix: css({ width: '90px' }) },
                { mix: css({ width: '100px' }) },
                { hiddenWhenPanel: true, mix: css({ width: '110px' }) },
                { mix: [css({ width: '120px' }), table.floatingActionsCol] },
              ]}
              head={
                <>
                  {(
                    [
                      ['id', 'ID'],
                      ['name', 'Name'],
                      ['email', 'E-Mail'],
                      ['role', 'Rolle'],
                      ['status', 'Status'],
                      ['registered', 'Registriert'],
                    ] as const
                  )
                    .filter(([field]) => !hasPanel || (field !== 'id' && field !== 'registered'))
                    .map(([field, label]) => (
                      <SortHeader
                        key={field}
                        field={field}
                        label={label}
                        href={preservePanel(
                          buildSortUrl(
                            ADMIN_BASE,
                            field,
                            sortCol,
                            sortOrder,
                            offset,
                            filter,
                            undefined,
                            statusFilter,
                          ),
                        )}
                        activeField={sortCol}
                        direction={sortOrder}
                        frameTarget={getSelfFrameTarget()}
                      />
                    ))}
                  <th
                    scope="col"
                    mix={[table.th, table.floatingActionsHeader]}
                    aria-label="Aktionen"
                  >
                    <span mix={table.floatingActionsHeaderText}>Aktionen</span>
                  </th>
                </>
              }
            >
              {pendingUndo ? (
                <tr
                  key={`undo-${pendingUndo.id}`}
                  data-undo-notice=""
                  data-undo-id={String(pendingUndo.id)}
                  data-undo-timeout={String(CLIENT_UNDO_WINDOW_MS)}
                >
                  <td colSpan={columnCount} mix={undoNoticeCellStyle}>
                    <div mix={undoNoticeContentStyle}>
                      <span role="status" mix={undoNoticeTextStyle}>
                        Kunde „{pendingUndo.name}“ entfernt.
                      </span>
                      <RestfulForm
                        method="POST"
                        action={
                          routes.admin.clients.restore.href({ id: pendingUndo.id }) +
                          rowActionSuffix
                        }
                        data-undo-restore={String(pendingUndo.id)}
                        data-rmx-target={getSelfFrameTarget()}
                        {...inPlaceFrameFormAttrs}
                        mix={undoNoticeFormStyle}
                      >
                        <GridStateHiddenInputs state={gridState} />
                        <button type="submit" data-undo-action="" mix={undoNoticeButtonStyle}>
                          Rückgängig
                        </button>
                      </RestfulForm>
                    </div>
                    <span aria-hidden="true" data-undo-progress="" mix={undoProgressStyle} />
                  </td>
                </tr>
              ) : null}
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={columnCount}>
                    <GridEmptyState
                      message={
                        filter
                          ? 'Keine Kunden für diese Suche gefunden.'
                          : 'Keine Kunden vorhanden.'
                      }
                    />
                  </td>
                </tr>
              ) : null}
              {rows.map((row) => (
                <tr
                  key={row.id}
                  data-row-id={row.id}
                  data-status={row.status}
                  mix={[
                    table.row,
                    table.floatingRowReveal,
                    table.floatingTrailingFade,
                    editingId === row.id ? table.editingRow : undefined,
                  ]}
                >
                  {!hasPanel ? (
                    <td
                      mix={[
                        table.td,
                        editingId === row.id ? undefined : clientEditItemTransition(row.id),
                      ]}
                      title={String(row.id)}
                      data-label="ID"
                    >
                      {row.id}
                    </td>
                  ) : null}
                  <td mix={table.td} title={row.name} data-label="Name">
                    {row.name}
                  </td>
                  <td mix={table.td} title={row.email} data-label="E-Mail">
                    {row.email}
                  </td>
                  <td mix={table.td} data-label="Rolle">
                    {row.role}
                  </td>
                  <td
                    mix={table.td}
                    data-label="Status"
                    {...(hasPanel ? { 'data-floating-trailing': '' } : {})}
                  >
                    <span
                      mix={[
                        table.statusBadge,
                        clientStatusIsActive(row.status)
                          ? table.statusBadgeActive
                          : table.statusBadgeDisabled,
                      ]}
                    >
                      {clientStatusLabel(row.status)}
                    </span>
                  </td>
                  {!hasPanel ? (
                    <td
                      mix={table.td}
                      title={formatUtcDateDE(row.registered as number)}
                      data-label="Registriert"
                      data-floating-trailing
                    >
                      {formatUtcDateDE(row.registered as number)}
                    </td>
                  ) : null}
                  <td mix={[table.actionCell, table.floatingActionCell]} data-label="Aktionen">
                    <button
                      type="button"
                      data-row-actions-trigger
                      aria-expanded="false"
                      aria-controls={`row-actions-${row.id}`}
                      aria-label={`Weitere Aktionen für ${row.name}`}
                      title="Weitere Aktionen"
                      mix={table.floatingActionsTrigger}
                    >
                      <span aria-hidden="true">⋮</span>
                    </button>
                    <div
                      id={`row-actions-${row.id}`}
                      mix={[table.actionGroup, table.floatingActions]}
                      role="group"
                      aria-label={`Aktionen für ${row.name}`}
                      data-row-actions
                    >
                      <a
                        href={buildEditUrl(
                          ADMIN_BASE,
                          row.id,
                          offset,
                          sortCol,
                          sortOrder,
                          filter,
                          undefined,
                          statusFilter,
                        )}
                        data-rmx-target={getSelfFrameTarget()}
                        aria-label="Bearbeiten"
                        title="Bearbeiten"
                        mix={table.actionSeg}
                      >
                        <Glyph name="edit" width={13} height={13} />
                      </a>
                      <RestfulForm
                        method="POST"
                        action={
                          routes.admin.clients.toggleStatus.href({ id: row.id }) + rowActionSuffix
                        }
                        data-toggle-form={row.id}
                        data-rmx-target={getSelfFrameTarget()}
                        {...inPlaceFrameFormAttrs}
                        mix={css({ margin: 0, padding: 0, display: 'inline-flex' })}
                      >
                        <GridStateHiddenInputs state={gridState} />
                        <input
                          type="hidden"
                          name="desired_status"
                          value={clientStatusIsActive(row.status) ? 'Inactive' : 'Active'}
                        />
                        <button
                          type="submit"
                          aria-label={
                            clientStatusIsActive(row.status) ? 'Deaktivieren' : 'Aktivieren'
                          }
                          title={clientStatusIsActive(row.status) ? 'Deaktivieren' : 'Aktivieren'}
                          mix={table.actionSeg}
                        >
                          <Glyph
                            name={clientStatusIsActive(row.status) ? 'shield' : 'check'}
                            width={13}
                            height={13}
                          />
                        </button>
                      </RestfulForm>
                      <RestfulForm
                        method="DELETE"
                        action={routes.admin.clients.destroy.href({ id: row.id }) + rowActionSuffix}
                        data-delete-form={row.id}
                        data-undo-delete
                        data-rmx-target={getSelfFrameTarget()}
                        {...inPlaceFrameFormAttrs}
                        mix={css({ margin: 0, padding: 0, display: 'inline-flex' })}
                      >
                        <GridStateHiddenInputs state={gridState} />
                        <button
                          type="submit"
                          aria-label="Löschen"
                          title="Löschen"
                          mix={[table.actionSeg, table.actionSegDanger]}
                        >
                          <Glyph name="trash" width={13} height={13} />
                        </button>
                      </RestfulForm>
                    </div>
                  </td>
                </tr>
              ))}
            </GridTable>
          </div>
        )}

        {/* Pagination */}
        {(offset > 0 || hasNext || rows.length > 0) &&
          gridPagination({
            info:
              rows.length > 0 ? (
                <>
                  Zeige {pageStart}–{pageEnd}
                  {total != null ? ` von ${total}` : ''}
                </>
              ) : undefined,
            badge:
              currentPage > 0
                ? `Seite ${currentPage}${totalPages > 0 ? ` von ${totalPages}` : ''}`
                : undefined,
            badgeAriaLabel:
              currentPage > 0
                ? `Seite ${currentPage}${totalPages > 0 ? ` von ${totalPages}` : ''}`
                : undefined,
            prev: {
              href: hasPrev
                ? preservePanel(
                    buildPaginationUrl(
                      ADMIN_BASE,
                      offset - pageSize,
                      sortCol,
                      sortOrder,
                      filter,
                      undefined,
                      statusFilter,
                    ),
                  )
                : undefined,
              frameTarget: getSelfFrameTarget(),
              prefetch: 'viewport',
            },
            next: {
              href: hasNext
                ? preservePanel(
                    buildPaginationUrl(
                      ADMIN_BASE,
                      offset + pageSize,
                      sortCol,
                      sortOrder,
                      filter,
                      undefined,
                      statusFilter,
                    ),
                  )
                : undefined,
              frameTarget: getSelfFrameTarget(),
              prefetch: 'viewport',
            },
            pageSizeControl: {
              action: routes.admin.pageSize.href(),
              frameTarget: getSelfFrameTarget(),
              pageKey,
              pageSize,
              pageSizeOverride,
              controlId: 'clients-page-size',
            },
          })}

        {/* Context menu data and clientEntry */}
        <GridStateScript
          id="clients-grid-state"
          baseHref={ADMIN_BASE}
          offset={offset}
          sort={sortCol}
          order={sortOrder}
          filter={filter}
          status={statusFilter}
        />
        <ClientsContextMenu />
        <AdminRowActionsOverlay />
        <AdminRowDeleteUndo />
      </div>
    )
  }
}

export { ClientGridPage }
