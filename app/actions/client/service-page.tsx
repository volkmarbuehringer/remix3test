import type { Handle } from 'remix/component'
import { css } from 'remix/component'

import type {
  ServiceClient,
  ServiceClientSortField,
  ServiceClientSortOrder,
  ServiceClientStatusFilter,
} from '../../data/clients-service.ts'
import { AdminRowActionsOverlay } from '../../ui/admin-row-actions-overlay.browser.tsx'
import { FilterAutocomplete } from '../../ui/filter-autocomplete.browser.tsx'
import { buttonLink } from '../../ui/theme/button.ts'
import { Glyph } from '../../ui/theme/glyph/glyph.tsx'
import { GridEmptyState } from '../../ui/grid/grid-empty-state.tsx'
import { GridTable } from '../../ui/grid/grid-table.tsx'
import { SortHeader } from '../../ui/grid/sort-header.tsx'
import { gridPagination } from '../../ui/grid-pagination.tsx'
import { table } from '../../ui/mixins/admin-table.ts'
import { dataGridFill, dataGridWrap } from '../../ui/mixins/data-grid.ts'
import { RestfulForm } from '../../ui/restful-form.tsx'
import { GridStateHiddenInputs } from '../../ui/grid-state-hidden.tsx'
import { getSelfFrameTarget } from '../../utils/frame-target.ts'
import { routes } from '../../routes.ts'
import { formatUtcDateDE } from '../../utils/date-utils.ts'
import { theme } from '../../ui/theme/theme.ts'
import { ClientCreatePage } from './create-page.tsx'
import { ClientEditPage } from './edit-page.tsx'
import { FrameRefreshButton } from './public/grid-refresh-button.tsx'
import {
  serviceClientActionHref,
  serviceClientsHref,
  type ServiceClientListState,
} from './service-grid-state.ts'

interface ServiceClientPageProps {
  rows: ServiceClient[]
  page: number
  pageSize: number
  total: number
  totalPages: number
  sort: ServiceClientSortField
  order: ServiceClientSortOrder
  filter?: string | undefined
  status?: ServiceClientStatusFilter | undefined
  editRow?: ServiceClient | null
  creating?: boolean
  formValues?: Record<string, string> | undefined
  fieldErrors?: Record<string, string> | undefined
  formError?: string | undefined
  loadError?: string | undefined
}

const serviceNoticeStyle = css({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.space.sm,
  marginBottom: theme.space.md,
  padding: `${theme.space.sm} ${theme.space.md}`,
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.md,
  background: theme.surface.lvl1,
  color: theme.colors.text.secondary,
  fontSize: theme.fontSize.xs,
})

const serviceBadgeStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  padding: `2px ${theme.space.sm}`,
  borderRadius: theme.radius.full,
  background: theme.colors.action.primary.background,
  color: theme.colors.action.primary.foreground,
  fontSize: theme.fontSize.xxs,
  fontWeight: theme.fontWeight.semibold,
  letterSpacing: theme.letterSpacing.meta,
  textTransform: 'uppercase',
})

const serviceSubtitleStyle = css({
  margin: `0 0 ${theme.space.md}`,
  color: theme.colors.text.muted,
  fontSize: theme.fontSize.sm,
})

const smallBtnStyle = css({
  minHeight: '1.75rem',
  paddingInline: '0.5rem',
  fontSize: theme.fontSize.xs,
})

const ADMIN_BASE = routes.admin.clientsService.index.href()

function ServiceClientPage(handle: Handle<ServiceClientPageProps>) {
  return () => {
    let {
      rows,
      page,
      pageSize,
      total,
      totalPages,
      sort,
      order,
      filter,
      status,
      editRow = null,
      creating = false,
      formValues,
      fieldErrors,
      formError,
      loadError,
    } = handle.props
    let hasSidebar = editRow || creating
    let hasPrev = page > 1
    let hasNext = page < totalPages
    let pageStart = rows.length > 0 ? (page - 1) * pageSize + 1 : 0
    let pageEnd = (page - 1) * pageSize + rows.length
    let isStatusFilter = status === 'active' || status === 'inactive'
    // Names, emails and ids come from the service page rows already rendered
    // here; keeping the source page-local avoids an unscoped cross-tenant query.
    let filterSuggestions = [
      ...new Set(
        rows
          .flatMap((row) => [row.name, row.email, String(row.id)])
          .map((value) => value.trim())
          .filter(Boolean),
      ),
    ]
    let state: ServiceClientListState = { page, sort, order, filter, status }
    let displayState = { offset: '', sort, order, filter: filter ?? '', status: status ?? '' }
    let statusTabHref = (nextStatus?: ServiceClientStatusFilter) =>
      serviceClientsHref(state, { page: 1, status: nextStatus ?? null })
    let sortHref = (field: ServiceClientSortField) =>
      serviceClientsHref(state, {
        page: 1,
        sort: field,
        order: field === sort ? (order === 'asc' ? 'desc' : 'asc') : 'asc',
      })
    let createHref = serviceClientsHref(state, { creating: true })
    let clearSearchHref = serviceClientsHref(state, { page: 1, filter: null })

    let gridSection = (
      <div mix={[table.minWidth0, dataGridFill]} id="client-grid-content">
        <div mix={serviceNoticeStyle}>
          <span mix={serviceBadgeStyle}>Go-Webservice</span>
          <span>
            Liste, Sortierung, Filter, Pagination und Schreibvorgänge laufen über HTTP; die App
            benutzt für diese Route nicht die lokale Client-Tabelle.
          </span>
          <span mix={table.spacer} />
          <FrameRefreshButton />
        </div>

        <form
          method="GET"
          action={ADMIN_BASE}
          data-rmx-target={getSelfFrameTarget()}
          data-rmx-history="replace"
          mix={table.filterBar}
        >
          <div mix={table.filterGroup}>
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
              aria-current={status === 'active' ? 'page' : undefined}
              mix={[table.filterTab, status === 'active' ? table.filterTabActive : undefined]}
            >
              Aktiv
            </a>
            <a
              href={statusTabHref('inactive')}
              data-rmx-target={getSelfFrameTarget()}
              aria-current={status === 'inactive' ? 'page' : undefined}
              mix={[table.filterTab, status === 'inactive' ? table.filterTabActive : undefined]}
            >
              Inaktiv
            </a>
          </div>

          {/* A search or status-tab change resets the page. The hidden sort/order
              values keep the active ordering; the service owns all filtering. */}
          <input type="hidden" name="sort" value={sort} />
          <input type="hidden" name="order" value={order} />
          {status ? <input type="hidden" name="status" value={status} /> : null}
          <FilterAutocomplete
            defaultValue={filter ?? ''}
            placeholder="Suche nach Name, E-Mail oder ID..."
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
          <a
            href={createHref}
            data-rmx-target={getSelfFrameTarget()}
            mix={[buttonLink({ tone: 'primary' }), smallBtnStyle]}
          >
            <Glyph name="add" width={14} height={14} /> Neu anlegen
          </a>
        </form>

        {loadError ? (
          <div role="alert" mix={table.errorBanner}>
            {loadError}
          </div>
        ) : null}

        {rows.length === 0 ? (
          <div mix={table.wrap}>
            <GridEmptyState
              message={
                loadError
                  ? 'Keine Daten vom Client-Service.'
                  : filter
                    ? 'Keine Kunden für diese Suche gefunden.'
                    : isStatusFilter
                      ? 'Keine Kunden für diesen Status gefunden.'
                      : 'Keine Kunden vorhanden.'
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
              caption="Kundenliste aus dem Client-Service"
              columns={[
                { mix: css({ width: '60px' }) },
                {},
                {},
                { mix: css({ width: '90px' }) },
                { mix: css({ width: '100px' }) },
                { mix: css({ width: '110px' }) },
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
                  ).map(([field, label]) => (
                    <SortHeader
                      key={field}
                      field={field}
                      label={label}
                      href={sortHref(field)}
                      activeField={sort}
                      direction={order}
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
              {rows.map((row) => (
                <tr
                  key={row.id}
                  data-row-id={row.id}
                  data-status={row.status}
                  mix={[
                    table.row,
                    table.floatingRowReveal,
                    table.floatingTrailingFade,
                    editRow?.id === row.id ? table.editingRow : undefined,
                  ]}
                >
                  <td mix={table.td} title={String(row.id)} data-label="ID">
                    {row.id}
                  </td>
                  <td mix={table.td} title={row.name} data-label="Name">
                    {row.name}
                  </td>
                  <td mix={table.td} title={row.email} data-label="E-Mail">
                    {row.email}
                  </td>
                  <td mix={table.td} data-label="Rolle">
                    {row.role}
                  </td>
                  <td mix={table.td} data-label="Status">
                    <span
                      mix={[
                        table.statusBadge,
                        row.status === 'Active'
                          ? table.statusBadgeActive
                          : table.statusBadgeDisabled,
                      ]}
                    >
                      {row.status}
                    </span>
                  </td>
                  <td
                    mix={table.td}
                    title={formatUtcDateDE(row.registered)}
                    data-label="Registriert"
                    data-floating-trailing
                  >
                    {formatUtcDateDE(row.registered)}
                  </td>
                  <td mix={[table.actionCell, table.floatingActionCell]} data-label="Aktionen">
                    <button
                      type="button"
                      data-row-actions-trigger
                      aria-expanded="false"
                      aria-controls={`service-row-actions-${row.id}`}
                      aria-label={`Weitere Aktionen für ${row.name}`}
                      title="Weitere Aktionen"
                      mix={table.floatingActionsTrigger}
                    >
                      <span aria-hidden="true">⋮</span>
                    </button>
                    <div
                      id={`service-row-actions-${row.id}`}
                      mix={[table.actionGroup, table.floatingActions]}
                      role="group"
                      aria-label={`Aktionen für ${row.name}`}
                      data-row-actions
                    >
                      <a
                        href={serviceClientsHref(state, { editing: row.id })}
                        data-rmx-target={getSelfFrameTarget()}
                        aria-label="Bearbeiten"
                        title="Bearbeiten"
                        mix={table.actionSeg}
                      >
                        <Glyph name="edit" width={13} height={13} />
                      </a>
                      <RestfulForm
                        method="POST"
                        action={serviceClientActionHref(
                          routes.admin.clientsService.toggleStatus.href({ id: row.id }),
                          state,
                        )}
                        data-toggle-form={row.id}
                        data-rmx-target={getSelfFrameTarget()}
                        mix={css({ margin: 0, padding: 0, display: 'inline-flex' })}
                      >
                        <GridStateHiddenInputs state={displayState} />
                        <input
                          type="hidden"
                          name="desired_status"
                          value={row.status === 'Active' ? 'Inactive' : 'Active'}
                        />
                        <button
                          type="submit"
                          aria-label={row.status === 'Active' ? 'Deaktivieren' : 'Aktivieren'}
                          title={row.status === 'Active' ? 'Deaktivieren' : 'Aktivieren'}
                          mix={table.actionSeg}
                        >
                          <Glyph
                            name={row.status === 'Active' ? 'shield' : 'check'}
                            width={13}
                            height={13}
                          />
                        </button>
                      </RestfulForm>
                      <RestfulForm
                        method="DELETE"
                        action={serviceClientActionHref(
                          routes.admin.clientsService.destroy.href({ id: row.id }),
                          state,
                        )}
                        data-delete-form={row.id}
                        data-confirm={`Kunde "${row.name}" wirklich löschen?`}
                        data-rmx-target={getSelfFrameTarget()}
                        mix={css({ margin: 0, padding: 0, display: 'inline-flex' })}
                      >
                        <GridStateHiddenInputs state={displayState} />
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

        {(total > 0 || rows.length > 0) &&
          gridPagination({
            info:
              rows.length > 0 ? (
                <>
                  Zeige {pageStart}–{pageEnd} von {total}
                </>
              ) : undefined,
            badge:
              page > 0 ? `Seite ${page}${totalPages > 0 ? ` von ${totalPages}` : ''}` : undefined,
            badgeAriaLabel:
              page > 0 ? `Seite ${page}${totalPages > 0 ? ` von ${totalPages}` : ''}` : undefined,
            prev: {
              href: hasPrev ? serviceClientsHref(state, { page: page - 1 }) : undefined,
              frameTarget: getSelfFrameTarget(),
              prefetch: 'viewport',
            },
            next: {
              href: hasNext ? serviceClientsHref(state, { page: page + 1 }) : undefined,
              frameTarget: getSelfFrameTarget(),
              prefetch: 'viewport',
            },
            pageWindow:
              totalPages > 1
                ? {
                    current: page,
                    total: totalPages,
                    href: (nextPage) => serviceClientsHref(state, { page: nextPage }),
                    frameTarget: getSelfFrameTarget(),
                  }
                : undefined,
            navLabel: 'Kundenseiten',
          })}

        <AdminRowActionsOverlay />
      </div>
    )

    if (hasSidebar) {
      return (
        <div mix={[table.pageWide, dataGridFill]}>
          <h2 mix={table.title}>Client-Test (Service)</h2>
          <p mix={serviceSubtitleStyle}>
            Daten, Sortierung, Filter und Pagination kommen vom Go-Webservice.
          </p>
          {formError ? (
            <div role="alert" mix={table.errorBanner}>
              {formError}
            </div>
          ) : null}
          <div mix={table.twoColumn}>
            {gridSection}
            <div mix={table.stickyPanel}>
              {editRow ? (
                <ClientEditPage
                  row={editRow}
                  offset=""
                  sort={sort}
                  order={order}
                  filter={filter ?? ''}
                  status={status ?? ''}
                  formValues={formValues}
                  fieldErrors={fieldErrors}
                  actionHref={serviceClientActionHref(
                    routes.admin.clientsService.update.href({ id: editRow.id }),
                    state,
                  )}
                  cancelHref={serviceClientsHref(state)}
                />
              ) : (
                <ClientCreatePage
                  offset=""
                  sort={sort}
                  order={order}
                  filter={filter ?? ''}
                  status={status ?? ''}
                  formValues={formValues}
                  fieldErrors={fieldErrors}
                  actionHref={serviceClientsHref(state)}
                  cancelHref={serviceClientsHref(state)}
                />
              )}
            </div>
          </div>
        </div>
      )
    }

    return (
      <div mix={[table.page, dataGridFill]}>
        <h2 mix={table.title}>Client-Test (Service)</h2>
        <p mix={serviceSubtitleStyle}>
          Daten, Sortierung, Filter und Pagination kommen vom Go-Webservice.
        </p>
        {formError ? (
          <div role="alert" mix={table.errorBanner}>
            {formError}
          </div>
        ) : null}
        {gridSection}
      </div>
    )
  }
}

export { ServiceClientPage }
