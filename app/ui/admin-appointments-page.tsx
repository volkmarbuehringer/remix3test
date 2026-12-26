import type { Handle } from 'remix/component'
import { css } from 'remix/component'
import { theme } from '../ui/theme/theme.ts'
import { segmentedButton } from './mixins/segmented.ts'
import button, { buttonLink } from '../ui/theme/button.ts'
import { Glyph } from '../ui/theme/glyph/glyph.tsx'
import { PageSection } from './page-primitives.tsx'

import { table } from './mixins/admin-table.ts'
import {
  verwaltungGridDensity,
  verwaltungGridFill,
  verwaltungGridWrap,
} from './mixins/verwaltung-grid.ts'
import {
  buildSortUrl,
  buildPaginationUrl,
  buildCreateUrl,
  buildEditUrl,
  formatTimestamp,
} from './mixins/admin-urls.ts'
import { GridEmptyState } from './grid/grid-empty-state.tsx'
import { GridTable } from './grid/grid-table.tsx'
import { SortHeader } from './grid/sort-header.tsx'
import { FilterAutocomplete } from './filter-autocomplete.browser.tsx'

import { routes } from '../routes.ts'
import { getSelfFrameTarget, inPlaceFrameFormAttrs } from '../utils/frame-target.ts'
import { AdminAppointmentsEditPage } from './admin-appointments-edit-page.tsx'
import { AdminAppointmentsCreatePage } from './admin-appointments-create-page.tsx'
import { RestfulForm } from './restful-form.tsx'
import { GridStateHiddenInputs } from './grid-state-hidden.tsx'
import { getTodayUtcMidnight } from '../utils/date-utils.ts'
import { AdminAppointmentsContextMenu } from '../actions/admin/public/admin-appointments-context-menu.tsx'
import { AdminRowActionsOverlay } from './admin-row-actions-overlay.browser.tsx'
import { AdminRowDeleteUndo } from './admin-row-delete-undo.browser.tsx'
import { AdminRowDeleteUndoNotice } from './admin-row-delete-undo-notice.tsx'
import { GridStateScript } from './grid-state-script.tsx'
import { ConnectionIndicator } from '../ui/connection-indicator.browser.tsx'
import type {
  AppointmentRow,
  AppointmentResourceOption,
  AppointmentUserOption,
} from '../data/appointments.ts'
import { formatDuring } from '../utils/during.ts'
import { GridPagination } from './grid-pagination.tsx'
import type { PageSizeKey } from '../utils/get-page-size.ts'
import { VERWALTUNG_UNDO_WINDOW_MS, type PendingRowUndo } from '../utils/verwaltung-undo.ts'

const ADMIN_BASE = routes.verwaltung.appointments.index.href()

function buildPeriodUrl(
  newPeriod: string | null,
  offset: number,
  sort: string,
  order: string,
  filter?: string,
  status?: string,
): string {
  let params = new URLSearchParams()
  if (offset > 0) params.set('offset', String(offset))
  params.set('sort', sort)
  params.set('order', order)
  if (filter) params.set('filter', filter)
  if (newPeriod) params.set('period', newPeriod)
  if (status) params.set('status', status)
  return ADMIN_BASE + '?' + params.toString()
}

/**
 * ICS export URL carrying the grid's active filter/period/status, so the
 * downloaded calendar matches the view the page shows.
 */
function buildIcsExportUrl(filter?: string, period?: string, status?: string): string {
  let params = new URLSearchParams()
  if (filter) params.set('filter', filter)
  if (period) params.set('period', period)
  // status === 'pending' is the neutral default; omit it to mirror the grid.
  if (status && status !== 'pending') params.set('status', status)
  return (
    routes.verwaltung.appointments.ics.href() + (params.size > 0 ? '?' + params.toString() : '')
  )
}

interface AdminAppointmentsPageProps {
  rows: AppointmentRow[]
  offset: number
  hasMore: boolean
  prevOffset: number
  nextOffset: number
  pageKey: PageSizeKey
  pageSizeOverride: number | null
  sortColumn: string
  sortDirection: 'asc' | 'desc'
  filter: string | undefined
  period?: string | undefined
  status?: string | undefined
  editRow?: AppointmentRow | null | undefined
  creating?: boolean | undefined
  resources: AppointmentResourceOption[]
  users: AppointmentUserOption[]
  titleSuggestions: string[]
  error?: string | undefined
  defaultStartMin?: number | undefined
  defaultEndMin?: number | undefined
  formValues?: Record<string, string> | undefined
  fieldErrors?: Record<string, string> | undefined
  formError?: string | undefined
  pendingUndo?: PendingRowUndo | undefined
  restoredRowId?: number | undefined
}

function formatDate(day: number): string {
  return new Date(Number(day)).toLocaleDateString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
}

// ── Styles ──

const gridRootStyle = css({
  '&:focus': { outline: 'none' },
})

const headerBarStyle = css({
  display: 'flex',
  justifyContent: 'flex-end',
  alignItems: 'center',
  marginBottom: theme.space.sm,
})

const colActionsWidth = css({ width: '96px' })
/** Short German date, leaving room for the full updated timestamp. */
const colDateWidth = css({ width: '120px' })
/** Full `20.12.2026, 11:53` timestamps need ~160px plus cell padding. */
const colUpdatedWidth = css({ width: '180px' })

const dateCellStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.space.xs,
  whiteSpace: 'nowrap',
})

// errorBannerStyle and editingRowStyle moved to mixin (table.errorBanner, table.editingRow)

// ── Component ──

export function AdminAppointmentsPage(handle: Handle<AdminAppointmentsPageProps>) {
  return () => {
    let {
      rows,
      offset,
      hasMore,
      prevOffset,
      nextOffset,
      pageKey,
      pageSizeOverride,
      sortColumn,
      sortDirection,
      filter,
      period,
      status,
      editRow = null,
      creating = false,
      resources,
      users,
      titleSuggestions,
      error,
      defaultStartMin,
      defaultEndMin,
      formValues,
      fieldErrors,
      formError,
      pendingUndo,
      restoredRowId,
    } = handle.props
    let pageStart = rows.length > 0 ? offset + 1 : 0
    let pageEnd = offset + rows.length
    let showTable = rows.length > 0 || pendingUndo !== undefined
    let gridState = {
      offset: String(offset),
      sort: sortColumn,
      order: sortDirection,
      filter: filter ?? '',
      period: period ?? '',
      status: status ?? '',
    }
    let rowActionParams = new URLSearchParams()
    if (offset > 0) rowActionParams.set('offset', String(offset))
    rowActionParams.set('sort', sortColumn)
    rowActionParams.set('order', sortDirection)
    if (filter) rowActionParams.set('filter', filter)
    if (period) rowActionParams.set('period', period)
    if (status) rowActionParams.set('status', status)
    let rowActionQuery = rowActionParams.toString()
    let rowActionSuffix = rowActionQuery ? '?' + rowActionQuery : ''

    let todayMidnight = getTodayUtcMidnight()

    // The grid filter already shows appointment/resource data; suggestions stay
    // scoped to what this page exposes (distinct titles + resource names).
    let filterSuggestions = [
      ...new Set([...titleSuggestions, ...resources.map((resource) => resource.name)]),
    ]

    let hasFormPanel = !!(editRow || creating)
    let emptyState = (
      <GridEmptyState
        message={filter ? 'Keine Termine gefunden für diese Suche.' : 'Keine Termine vorhanden.'}
      >
        {!filter && status !== 'all' ? (
          <a
            href={ADMIN_BASE + '?status=all'}
            data-rmx-target={getSelfFrameTarget()}
            mix={[table.linkPlain, buttonLink({ tone: 'secondary' })]}
          >
            Alle Termine anzeigen
          </a>
        ) : null}
        {!hasFormPanel ? (
          <a
            href={buildCreateUrl(
              ADMIN_BASE,
              offset,
              sortColumn,
              sortDirection,
              filter,
              period,
              status,
            )}
            data-rmx-target={getSelfFrameTarget()}
            mix={[table.linkPlain, buttonLink({ tone: 'primary' })]}
          >
            <Glyph name="add" width={14} height={14} /> Neu anlegen
          </a>
        ) : null}
      </GridEmptyState>
    )
    let gridSection = (
      <div
        mix={[
          table.minWidth0,
          hasFormPanel ? table.twoColumnGrid : verwaltungGridFill,
          gridRootStyle,
        ]}
        id="appointments-grid-content"
        tabIndex={-1}
        data-undo-focus-region="true"
        data-undo-restored-row={restoredRowId !== undefined ? String(restoredRowId) : undefined}
      >
        {!hasFormPanel && formError ? (
          <div mix={table.errorBanner} role="alert">
            {formError}
          </div>
        ) : null}
        {!hasFormPanel && error ? (
          <div mix={table.errorBanner} role="alert">
            {error}
          </div>
        ) : null}
        {/* Toolbar + Filter combined */}
        <form
          method="GET"
          action={routes.verwaltung.appointments.index.href()}
          data-rmx-target={getSelfFrameTarget()}
          mix={table.filterBar}
        >
          <FilterAutocomplete
            defaultValue={filter ?? ''}
            placeholder="Suche nach Titel, E-Mail oder Ressource..."
            ariaLabel="Nach Titel, E-Mail oder Ressource suchen"
            suggestions={filterSuggestions}
          />
          <button type="submit" mix={table.searchBtn}>
            <Glyph name="search" width={14} height={14} /> Suchen
          </button>
          {filter && (
            <a
              href={routes.verwaltung.appointments.index.href()}
              data-rmx-target={getSelfFrameTarget()}
              mix={table.clearLink}
            >
              Zurücksetzen
            </a>
          )}
          <span mix={table.spacer} />
          <span mix={table.filterCluster}>
            <span mix={table.filterClusterLabel}>Zeitraum</span>
            {(['', 'this-week', 'next-week', 'this-month', 'next-month'] as const).map(
              (value, i, arr) => {
                let isFirst = i === 0
                let isLast = i === arr.length - 1
                let label =
                  value === ''
                    ? 'Alle'
                    : {
                        'this-week': 'Diese Woche',
                        'next-week': 'Nächste Woche',
                        'this-month': 'Diesen Monat',
                        'next-month': 'Nächsten Monat',
                      }[value]
                let active = value === '' ? !period : period === value
                let href = active
                  ? buildPeriodUrl(null, offset, sortColumn, sortDirection, filter, status)
                  : buildPeriodUrl(value, offset, sortColumn, sortDirection, filter, status)
                if (status === 'expired') {
                  return (
                    <span>
                      <button
                        type="button"
                        disabled
                        mix={[
                          button({ tone: active ? 'primary' : 'secondary' }),
                          segmentedButton({ isFirst, isLast, disabled: true }),
                        ]}
                      >
                        {label}
                      </button>
                    </span>
                  )
                }
                // Style the link itself as the button (`buttonLink`) instead of
                // nesting a <button> in the <a>: the nested button defaults to
                // type="submit" and, inside this GET filter form, submits it —
                // dropping period/status and re-navigating to ?filter= only.
                return (
                  <a
                    href={href}
                    data-rmx-target={getSelfFrameTarget()}
                    aria-current={active || undefined}
                    mix={[
                      buttonLink({ tone: active ? 'primary' : 'secondary' }),
                      segmentedButton({ isFirst, isLast }),
                    ]}
                  >
                    {label}
                  </a>
                )
              },
            )}
          </span>
          <span mix={table.filterCluster}>
            <span mix={table.filterClusterLabel}>Status</span>
            {(['all', 'pending', 'expired'] as const).map((value, i, arr) => {
              let isFirst = i === 0
              let isLast = i === arr.length - 1
              let label =
                value === 'all' ? 'Alle' : value === 'pending' ? 'Ausstehend' : 'Abgelaufen'
              let active =
                value === 'pending'
                  ? !status || status === 'pending'
                  : value === 'expired'
                    ? status === 'expired'
                    : status === 'all'
              let params = new URLSearchParams()
              if (offset > 0) params.set('offset', String(offset))
              params.set('sort', sortColumn)
              params.set('order', sortDirection)
              if (filter) params.set('filter', filter)
              if (period) params.set('period', period)
              // Only omit `status` when this is the neutral default (pending) view;
              // re-clicking the active "Alle"/"Abgelaufen" tab must keep its own filter.
              if (!(value === 'pending' && (!status || status === 'pending'))) {
                params.set('status', value)
              }
              let href = ADMIN_BASE + '?' + params.toString()
              return (
                <a
                  href={href}
                  data-rmx-target={getSelfFrameTarget()}
                  aria-current={active || undefined}
                  mix={[
                    buttonLink({ tone: active ? 'primary' : 'secondary' }),
                    segmentedButton({ isFirst, isLast }),
                  ]}
                >
                  {label}
                </a>
              )
            })}
          </span>
          <a
            href={buildIcsExportUrl(filter, period, status)}
            data-rmx-document
            mix={[buttonLink({ tone: 'secondary' }), table.linkPlain]}
            title="Termine als Kalenderdatei exportieren"
          >
            <Glyph name="download" width={14} height={14} /> ICS
          </a>
          <a
            href={buildCreateUrl(
              ADMIN_BASE,
              offset,
              sortColumn,
              sortDirection,
              filter,
              period,
              status,
            )}
            data-rmx-target={getSelfFrameTarget()}
            mix={[table.linkPlain, buttonLink({ tone: 'primary' })]}
          >
            <Glyph name="add" width={14} height={14} /> Neu
          </a>
        </form>

        {/* Table */}
        <div
          mix={[table.wrap, table.mobileCards, verwaltungGridWrap, verwaltungGridDensity]}
          data-grid-scroll="true"
          data-appointments-table="true"
        >
          {!showTable ? (
            emptyState
          ) : (
            <GridTable
              caption="Terminliste"
              columns={[
                {},
                {},
                {},
                { mix: colDateWidth },
                {},
                { mix: colUpdatedWidth },
                { mix: [colActionsWidth, table.floatingActionsCol] },
              ]}
              head={
                <>
                  {(
                    [
                      ['a.title', 'Titel'],
                      ['u.email', 'E-Mail'],
                      ['r.description', 'Ressource'],
                      ['a.date', 'Datum'],
                      ['a.during', 'Zeit'],
                      ['a.updated_at', 'Aktualisiert'],
                    ] as const
                  ).map(([field, label]) => (
                    <SortHeader
                      key={field}
                      field={field}
                      label={label}
                      title={label}
                      href={buildSortUrl(
                        ADMIN_BASE,
                        field,
                        sortColumn,
                        sortDirection,
                        offset,
                        filter,
                        period,
                        status,
                      )}
                      activeField={sortColumn}
                      direction={sortDirection}
                      frameTarget={getSelfFrameTarget()}
                    />
                  ))}
                  <th
                    scope="col"
                    mix={[table.th, colActionsWidth, table.floatingActionsHeader]}
                    aria-label="Aktionen"
                  >
                    <span mix={table.floatingActionsHeaderText}>Aktionen</span>
                  </th>
                </>
              }
            >
              {pendingUndo ? (
                <AdminRowDeleteUndoNotice
                  id={pendingUndo.id}
                  message={`Termin „${pendingUndo.label}“ entfernt.`}
                  restoreHref={
                    routes.verwaltung.appointments.restore.href({ id: pendingUndo.id }) +
                    rowActionSuffix
                  }
                  timeoutMs={VERWALTUNG_UNDO_WINDOW_MS}
                  gridState={gridState}
                  columnCount={7}
                />
              ) : null}
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7}>{emptyState}</td>
                </tr>
              ) : null}
              {rows.map((row) => (
                <tr
                  key={row.id}
                  mix={[
                    table.row,
                    table.floatingRowReveal,
                    table.floatingTrailingFade,
                    editRow?.id === row.id ? table.editingRow : undefined,
                  ]}
                  data-row-id={row.id}
                >
                  <td mix={table.td} data-label="Titel" title={row.title}>
                    {row.title}
                  </td>
                  <td mix={table.td} data-label="E-Mail" title={row.user_email ?? ''}>
                    {row.user_email ?? '\u2014'}
                  </td>
                  <td
                    mix={table.td}
                    data-label="Ressource"
                    title={row.resource_description ?? row.resource_name ?? ''}
                  >
                    {row.resource_name ?? row.resource_description ?? '\u2014'}
                  </td>
                  <td mix={table.td} data-label="Datum" title={formatDate(row.date)}>
                    <span mix={dateCellStyle}>
                      {/* The badge only adds information when no status filter
                            is applied; otherwise every row repeats the active
                            filter and the badge eats the date column. */}
                      {status === 'all' ? (
                        <span
                          mix={[
                            table.statusBadge,
                            Number(row.date) < todayMidnight
                              ? table.statusBadgeDisabled
                              : table.statusBadgeActive,
                          ]}
                        >
                          {Number(row.date) < todayMidnight ? 'Abgelaufen' : 'Ausstehend'}
                        </span>
                      ) : null}
                      {formatDate(row.date)}
                    </span>
                  </td>
                  <td mix={table.td} data-label="Zeit" title={row.during}>
                    {formatDuring(row.during)}
                  </td>
                  <td
                    mix={table.td}
                    data-label="Aktualisiert"
                    data-floating-trailing
                    title={formatTimestamp(row.updated_at)}
                  >
                    {formatTimestamp(row.updated_at)}
                  </td>
                  <td
                    mix={[table.actionCell, table.floatingActionCell, table.mobileActionsCell]}
                    data-label="Aktionen"
                  >
                    <button
                      type="button"
                      data-row-actions-trigger
                      aria-expanded="false"
                      aria-controls={`appointment-row-actions-${row.id}`}
                      aria-label={`Weitere Aktionen für ${row.title}`}
                      title="Weitere Aktionen"
                      mix={table.floatingActionsTrigger}
                    >
                      <span aria-hidden="true">⋮</span>
                    </button>
                    <div
                      id={`appointment-row-actions-${row.id}`}
                      mix={[table.actionGroup, table.floatingActions]}
                      role="group"
                      aria-label={`Aktionen für ${row.title}`}
                      data-row-actions
                    >
                      <a
                        href={buildEditUrl(
                          ADMIN_BASE,
                          row.id,
                          offset,
                          sortColumn,
                          sortDirection,
                          filter,
                          period,
                          status,
                        )}
                        data-rmx-target={getSelfFrameTarget()}
                        mix={[table.actionSeg, table.actionSegLabeled]}
                        aria-label="Bearbeiten"
                        title="Bearbeiten"
                      >
                        <Glyph name="edit" width={14} height={14} mix={table.actionGlyph} />
                        <span data-action-label mix={table.actionLabel}>
                          Bearbeiten
                        </span>
                      </a>

                      <RestfulForm
                        method="DELETE"
                        action={routes.verwaltung.appointments.destroy.href({ id: row.id })}
                        data-delete-form={row.id}
                        data-undo-delete
                        data-rmx-target={getSelfFrameTarget()}
                        {...inPlaceFrameFormAttrs}
                        mix={css({ margin: 0, padding: 0, display: 'inline-flex' })}
                      >
                        <GridStateHiddenInputs state={gridState} />
                        <button
                          type="submit"
                          mix={[table.actionSeg, table.actionSegDanger, table.actionSegLabeled]}
                          aria-label="Löschen"
                          title="Löschen"
                        >
                          <Glyph name="trash" width={14} height={14} mix={table.actionGlyph} />
                          <span data-action-label mix={table.actionLabel}>
                            Löschen
                          </span>
                        </button>
                      </RestfulForm>
                    </div>
                  </td>
                </tr>
              ))}
            </GridTable>
          )}
        </div>

        {/* Pagination */}
        {rows.length > 0 && (
          <GridPagination
            info={
              <>
                Zeige {pageStart}–{pageEnd}
              </>
            }
            prev={{
              href:
                offset > 0
                  ? buildPaginationUrl(
                      ADMIN_BASE,
                      prevOffset,
                      sortColumn,
                      sortDirection,
                      filter,
                      period,
                      status,
                    )
                  : undefined,
              frameTarget: getSelfFrameTarget(),
              prefetch: 'viewport',
            }}
            next={{
              href: hasMore
                ? buildPaginationUrl(
                    ADMIN_BASE,
                    nextOffset,
                    sortColumn,
                    sortDirection,
                    filter,
                    period,
                    status,
                  )
                : undefined,
              frameTarget: getSelfFrameTarget(),
              prefetch: 'viewport',
            }}
            pageSizeControl={{
              action: routes.verwaltung.pageSize.href(),
              frameTarget: getSelfFrameTarget(),
              pageKey,
              pageSize: Math.max(1, nextOffset - offset),
              pageSizeOverride,
              controlId: 'appointments-page-size',
            }}
          />
        )}

        {/* Context menu data and clientEntry */}
        <GridStateScript
          id="appointments-grid-state"
          baseHref={routes.verwaltung.appointments.index.href()}
          offset={offset}
          sort={sortColumn}
          order={sortDirection}
          filter={filter}
          period={period}
          status={status}
        />
        <AdminAppointmentsContextMenu />
        <AdminRowActionsOverlay />
        <AdminRowDeleteUndo />
      </div>
    )

    let connection = (
      <div mix={headerBarStyle}>
        <ConnectionIndicator
          url={routes.verwaltung.appointments.events.href()}
          reloadMode="frame"
          skipReloadParams={['editing', 'creating']}
        />
      </div>
    )

    // Two-column layout when editing or creating
    if (editRow || creating) {
      return (
        <PageSection
          title="Termine"
          description="Termine und Buchungen verwalten, bearbeiten und exportieren."
        >
          <div mix={table.pageWide}>
            {connection}
            <div mix={table.twoColumn}>
              {gridSection}
              <div
                mix={table.stickyPanel}
                data-rmx-key={
                  editRow ? `admin-appointment-edit-${editRow.id}` : 'admin-appointment-create'
                }
              >
                {editRow ? (
                  <AdminAppointmentsEditPage
                    row={editRow}
                    resources={resources}
                    users={users}
                    titleSuggestions={titleSuggestions}
                    offset={String(offset)}
                    sort={sortColumn}
                    order={sortDirection}
                    filter={filter}
                    period={period}
                    status={status}
                    formValues={formValues}
                    fieldErrors={fieldErrors}
                    formError={formError}
                  />
                ) : creating ? (
                  <AdminAppointmentsCreatePage
                    resources={resources}
                    users={users}
                    titleSuggestions={titleSuggestions}
                    offset={String(offset)}
                    sort={sortColumn}
                    order={sortDirection}
                    filter={filter}
                    period={period}
                    status={status}
                    defaultStartMin={defaultStartMin}
                    defaultEndMin={defaultEndMin}
                    formValues={formValues}
                    fieldErrors={fieldErrors}
                    formError={formError}
                  />
                ) : null}
              </div>
            </div>
          </div>
        </PageSection>
      )
    }

    return (
      <PageSection title="Termine" compact>
        <div mix={[table.page, verwaltungGridFill]}>
          {connection}
          {gridSection}
        </div>
      </PageSection>
    )
  }
}
