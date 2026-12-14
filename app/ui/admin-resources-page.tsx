import type { Handle } from 'remix/component'
import { css } from 'remix/component'
import { theme } from '../ui/theme/theme.ts'
import { buttonLink } from '../ui/theme/button.ts'
import { Glyph } from '../ui/theme/glyph/glyph.tsx'
import { PageSection } from './page-primitives.tsx'
import { input } from './mixins/input.ts'
import { table } from './mixins/admin-table.ts'
import { GridPagination } from './grid-pagination.tsx'
import { AdminFormPanel } from './grid/admin-form-panel.tsx'
import { GridEmptyState } from './grid/grid-empty-state.tsx'
import { GridFilterBar } from './grid/grid-filter-bar.tsx'
import { GridTable } from './grid/grid-table.tsx'
import { SortHeader } from './grid/sort-header.tsx'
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
  buildCancelUrl,
  formatTimestamp,
} from './mixins/admin-urls.ts'

import { routes } from '../routes.ts'
import { getSelfFrameTarget } from '../utils/frame-target.ts'
import type { Resource } from '../data/schema.ts'
import { RestfulForm } from './restful-form.tsx'
import { GridStateHiddenInputs } from './grid-state-hidden.tsx'
import { PendingSubmitButton } from './pending-submit.browser.tsx'
import { GridStateScript } from './grid-state-script.tsx'
import { FilterAutoSubmit } from './filter-autosubmit.browser.tsx'
import { dedupeFilterSuggestions, shortCapabilitySuggestions } from './filter-suggestions.ts'
import { AdminResourcesContextMenu } from '../actions/admin/public/admin-resources-context-menu.tsx'
import { AdminRowActionsOverlay } from './admin-row-actions-overlay.browser.tsx'
import type { PageSizeKey } from '../utils/get-page-size.ts'

interface AdminResourcesPageProps {
  rows: Resource[]
  total: number
  offset: number
  hasMore: boolean
  prevOffset: number
  nextOffset: number
  pageKey: PageSizeKey
  pageSizeOverride: number | null
  sortColumn: string
  sortDirection: 'asc' | 'desc'
  filter: string | undefined
  editRow?: Resource | null | undefined
  creating?: boolean | undefined
  formValues?: Record<string, string> | undefined
  fieldErrors?: Record<string, string> | undefined
  formError?: string | undefined
}

const ADMIN_BASE = routes.verwaltung.resources.index.href()

// ── Styles ──

/** Resource name is the row's primary target: it opens the edit panel. */
const nameLinkStyle = css({
  display: 'block',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  color: theme.colors.text.primary,
  fontWeight: theme.fontWeight.medium,
  textDecoration: 'none',
  '&:hover': { color: theme.colors.action.primary.background, textDecoration: 'underline' },
})

/**
 * The Verwaltung shell makes the grid fill the viewport; keep the shared empty
 * state centred instead of floating at the top of a tall empty panel.
 */
const resourcesEmptyStyle = css({
  minHeight: '220px',
  justifyContent: 'center',
})

/**
 * Reserves the second line even when a resource has no capabilities, so rows
 * keep a uniform height instead of alternating one- and two-line layouts.
 */
const capabilityLineStyle = css({ minHeight: '1.2em' })

/**
 * The two-line description cell. On phones the parent `td` becomes a
 * `justify-content: space-between` row, so the value stack has to shrink and
 * right-align itself; without `min-width: 0` its no-wrap lines push the card
 * wider than the grid and the card's right edge scrolls out of view.
 */
const descriptionStackStyle = css({
  minWidth: 0,
  '@media (max-width: 768px)': {
    flex: '1 1 auto',
    alignItems: 'flex-end',
    textAlign: 'right',
  },
})

/** Caps a line's width so its ellipsis engages inside the phone card's row. */
const descriptionLineStyle = css({
  maxWidth: '100%',
  '@media (max-width: 768px)': { textAlign: 'right' },
})

const fieldHintStyle = css({
  marginTop: theme.space.xs,
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.muted,
})

const panelIdStyle = css({
  fontFamily: theme.fontFamily.mono,
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.muted,
})

const fieldErrorStyle = css({
  color: theme.colors.action.danger.background,
  fontSize: theme.fontSize.xs,
  marginTop: theme.space.xs,
})

/**
 * One-line preview of the capabilities text for the grid. The full value is
 * still available through the cell's `title` and in the edit panel; the grid
 * only has room for enough to tell two rooms apart.
 */
function capabilitiesPreview(capabilities: string | null | undefined): string {
  if (!capabilities) return ''
  let text = capabilities.replace(/\s+/g, ' ').trim()
  return text.length > 90 ? `${text.slice(0, 89).trimEnd()}…` : text
}

// ── Component ──

export function AdminResourcesPage(handle: Handle<AdminResourcesPageProps>) {
  return () => {
    let {
      rows,
      total,
      offset,
      hasMore,
      prevOffset,
      nextOffset,
      pageKey,
      pageSizeOverride,
      sortColumn,
      sortDirection,
      filter,
      editRow = null,
      creating = false,
      formValues,
      fieldErrors,
      formError,
    } = handle.props
    let pageSize = Math.max(1, nextOffset - offset)
    let pageStart = rows.length > 0 ? offset + 1 : 0
    let pageEnd = offset + rows.length
    let currentPage = Math.floor(offset / pageSize) + 1
    let hasFormPanel = !!(editRow || creating)
    // Suggestions come only from the resources already loaded for this page.
    let filterSuggestions = dedupeFilterSuggestions(
      rows.flatMap((row) => [
        row.name,
        row.description,
        ...shortCapabilitySuggestions(row.capabilities),
      ]),
    )
    // A delete or a filter change can leave the URL on a page that no longer
    // exists. Distinguish that from a genuinely empty result set.
    let stalePage = rows.length === 0 && offset > 0
    let emptyMessage = stalePage
      ? 'Keine Ressourcen auf dieser Seite.'
      : filter
        ? `Keine Ressourcen gefunden für „${filter}“.`
        : 'Noch keine Ressourcen vorhanden. Legen Sie die erste an.'

    let gridSection = (
      <div mix={[table.minWidth0, hasFormPanel ? table.twoColumnGrid : verwaltungGridFill]}>
        {!hasFormPanel && formError ? (
          <div mix={table.errorBanner} role="alert">
            {formError}
          </div>
        ) : null}
        {/* Toolbar + Filter */}
        <GridFilterBar
          action={routes.verwaltung.resources.index.href()}
          ariaLabel="Ressourcen durchsuchen"
          frameTarget={getSelfFrameTarget()}
          history="replace"
          formAttrs={{ 'data-rmx-reset-focus': 'manual', 'data-resources-filter': true }}
          hidden={{ sort: sortColumn, order: sortDirection }}
          filterValue={filter ?? ''}
          filterPlaceholder="Name, Beschreibung, Ausstattung…"
          filterAriaLabel="Nach Name, Beschreibung oder Ausstattung suchen"
          filterSuggestions={filterSuggestions}
          resetHref={filter ? routes.verwaltung.resources.index.href() : undefined}
          trailing={
            <>
              <span mix={table.spacer} />
              <a
                href={buildCreateUrl(ADMIN_BASE, offset, sortColumn, sortDirection, filter)}
                data-rmx-target={getSelfFrameTarget()}
                mix={[table.linkPlain, buttonLink({ tone: 'primary' })]}
              >
                <Glyph name="add" width={14} height={14} /> Neu anlegen
              </a>
            </>
          }
        />
        {/* Debounced live search: typing re-runs the GET form instead of waiting
            for the Suchen button (which remains the no-JS path). Disabled while
            an edit/create panel is open, because each reload replaces the panel
            and would discard half-typed edits without the dirty-form prompt. */}
        {!hasFormPanel ? <FilterAutoSubmit formSelector="form[data-resources-filter]" /> : null}

        {/* Table */}
        <div
          mix={[table.wrap, table.mobileCards, verwaltungGridWrap, verwaltungGridDensity]}
          data-grid-scroll="true"
          data-resources-table="true"
        >
          {rows.length === 0 ? (
            <GridEmptyState message={emptyMessage} mix={resourcesEmptyStyle}>
              {stalePage ? (
                <a
                  href={buildPaginationUrl(ADMIN_BASE, 0, sortColumn, sortDirection, filter)}
                  data-rmx-target={getSelfFrameTarget()}
                  mix={[table.linkPlain, buttonLink({ tone: 'secondary' })]}
                >
                  Zur ersten Seite
                </a>
              ) : null}
              {filter ? (
                <a
                  href={routes.verwaltung.resources.index.href()}
                  data-rmx-target={getSelfFrameTarget()}
                  mix={[table.linkPlain, buttonLink({ tone: 'secondary' })]}
                >
                  Filter zurücksetzen
                </a>
              ) : null}
              {!hasFormPanel ? (
                <a
                  href={buildCreateUrl(ADMIN_BASE, offset, sortColumn, sortDirection, filter)}
                  data-rmx-target={getSelfFrameTarget()}
                  mix={[table.linkPlain, buttonLink({ tone: 'primary' })]}
                >
                  <Glyph name="add" width={14} height={14} /> Neu anlegen
                </a>
              ) : null}
            </GridEmptyState>
          ) : (
            <GridTable
              caption="Ressourcenliste"
              columns={[
                { mix: css({ width: '180px' }) },
                {},
                { mix: css({ width: '160px' }) },
                { mix: css({ width: '160px' }) },
                { mix: [table.actionsCol, table.floatingActionsCol] },
              ]}
              head={
                <>
                  <SortHeader
                    field="name"
                    label="Name"
                    href={buildSortUrl(
                      ADMIN_BASE,
                      'name',
                      sortColumn,
                      sortDirection,
                      offset,
                      filter,
                    )}
                    activeField={sortColumn}
                    direction={sortDirection}
                    frameTarget={getSelfFrameTarget()}
                    title="Nach Name sortieren"
                  />
                  <SortHeader
                    field="description"
                    label="Beschreibung"
                    href={buildSortUrl(
                      ADMIN_BASE,
                      'description',
                      sortColumn,
                      sortDirection,
                      offset,
                      filter,
                    )}
                    activeField={sortColumn}
                    direction={sortDirection}
                    frameTarget={getSelfFrameTarget()}
                    title="Nach Beschreibung sortieren"
                  />
                  <SortHeader
                    field="created_at"
                    label="Erstellt"
                    href={buildSortUrl(
                      ADMIN_BASE,
                      'created_at',
                      sortColumn,
                      sortDirection,
                      offset,
                      filter,
                    )}
                    activeField={sortColumn}
                    direction={sortDirection}
                    frameTarget={getSelfFrameTarget()}
                    title="Nach Erstellungsdatum sortieren"
                  />
                  <SortHeader
                    field="updated_at"
                    label="Aktualisiert"
                    href={buildSortUrl(
                      ADMIN_BASE,
                      'updated_at',
                      sortColumn,
                      sortDirection,
                      offset,
                      filter,
                    )}
                    activeField={sortColumn}
                    direction={sortDirection}
                    frameTarget={getSelfFrameTarget()}
                    title="Nach Änderungsdatum sortieren"
                  />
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
              {rows.map((row) => {
                let capsPreview = capabilitiesPreview(row.capabilities)
                let editHref = buildEditUrl(
                  ADMIN_BASE,
                  row.id,
                  offset,
                  sortColumn,
                  sortDirection,
                  filter,
                )
                return (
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
                    <td mix={table.td} data-label="Name" title={row.name ?? ''}>
                      <a
                        href={editHref}
                        data-rmx-target={getSelfFrameTarget()}
                        mix={nameLinkStyle}
                        title={`${row.name ?? 'Ressource'} bearbeiten`}
                      >
                        {row.name ?? '\u2014'}
                      </a>
                    </td>
                    <td mix={table.td} data-label="Beschreibung">
                      <span mix={[table.cellStack, descriptionStackStyle]}>
                        <span mix={[table.cellTitle, descriptionLineStyle]} title={row.description}>
                          {row.description}
                        </span>
                        {capsPreview ? (
                          <span
                            mix={[table.cellMeta, capabilityLineStyle, descriptionLineStyle]}
                            title={row.capabilities ?? ''}
                          >
                            {capsPreview}
                          </span>
                        ) : (
                          <span
                            mix={[table.cellMeta, capabilityLineStyle, descriptionLineStyle]}
                            aria-hidden="true"
                          />
                        )}
                      </span>
                    </td>
                    <td
                      mix={table.td}
                      data-label="Erstellt"
                      title={formatTimestamp(row.created_at as number)}
                    >
                      {formatTimestamp(row.created_at as number)}
                    </td>
                    <td
                      mix={table.td}
                      data-label="Aktualisiert"
                      data-floating-trailing
                      title={formatTimestamp(row.updated_at as number)}
                    >
                      {formatTimestamp(row.updated_at as number)}
                    </td>
                    <td
                      mix={[table.actionCell, table.floatingActionCell, table.mobileActionsCell]}
                      data-label="Aktionen"
                    >
                      <button
                        type="button"
                        data-row-actions-trigger
                        aria-expanded="false"
                        aria-controls={`resource-row-actions-${row.id}`}
                        aria-label={`Weitere Aktionen für ${row.name ?? 'diese Ressource'}`}
                        title="Weitere Aktionen"
                        mix={table.floatingActionsTrigger}
                      >
                        <span aria-hidden="true">⋮</span>
                      </button>
                      <div
                        id={`resource-row-actions-${row.id}`}
                        mix={[table.actionGroup, table.floatingActions]}
                        role="group"
                        aria-label={`Aktionen für ${row.name ?? 'diese Ressource'}`}
                        data-row-actions
                      >
                        <a
                          href={editHref}
                          data-rmx-target={getSelfFrameTarget()}
                          mix={[table.actionSeg, table.actionSegLabeled]}
                          aria-label={`${row.name ?? 'Ressource'} bearbeiten`}
                          title="Bearbeiten"
                        >
                          <Glyph name="edit" width={14} height={14} mix={table.actionGlyph} />
                          <span data-action-label mix={table.actionLabel}>
                            Bearbeiten
                          </span>
                        </a>

                        <RestfulForm
                          method="DELETE"
                          action={routes.verwaltung.resources.destroy.href({ id: row.id })}
                          data-delete-form={row.id}
                          data-confirm={`Ressource "${row.name ?? ''}" wirklich löschen?`}
                          data-rmx-target={getSelfFrameTarget()}
                          mix={css({ margin: 0, padding: 0, display: 'inline-flex' })}
                        >
                          <GridStateHiddenInputs
                            state={{
                              offset: String(offset),
                              sort: sortColumn,
                              order: sortDirection,
                              filter: filter ?? '',
                            }}
                          />
                          <button
                            type="submit"
                            mix={[table.actionSeg, table.actionSegDanger, table.actionSegLabeled]}
                            aria-label={`${row.name ?? 'Ressource'} löschen`}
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
                )
              })}
            </GridTable>
          )}
          {/* Hidden DELETE forms for context menu */}
          {rows.length > 0 ? (
            <div mix={table.displayNone} aria-hidden="true">
              {rows.map((row) => (
                <RestfulForm
                  key={row.id}
                  method="DELETE"
                  action={routes.verwaltung.resources.destroy.href({ id: row.id })}
                  data-delete-form={row.id}
                  data-rmx-target={getSelfFrameTarget()}
                >
                  <GridStateHiddenInputs
                    state={{
                      offset: String(offset),
                      sort: sortColumn,
                      order: sortDirection,
                      filter: filter ?? '',
                    }}
                  />
                </RestfulForm>
              ))}
            </div>
          ) : null}

          {/* Context menu data and clientEntry */}
          <GridStateScript
            id="resources-grid-state"
            baseHref={routes.verwaltung.resources.index.href()}
            offset={offset}
            sort={sortColumn}
            order={sortDirection}
            filter={filter}
          />
          <AdminResourcesContextMenu />
          <AdminRowActionsOverlay />
        </div>

        {/* Pagination */}
        {(rows.length > 0 || offset > 0) && (
          <GridPagination
            info={
              rows.length > 0 ? (
                <>
                  Zeige {pageStart}–{pageEnd} von {total}
                </>
              ) : undefined
            }
            announce
            badge={`Seite ${currentPage}`}
            badgeAriaLabel={`Seite ${currentPage}`}
            prev={{
              href:
                offset > 0
                  ? buildPaginationUrl(ADMIN_BASE, prevOffset, sortColumn, sortDirection, filter)
                  : undefined,
              ariaLabel: 'Vorherige Seite',
              frameTarget: getSelfFrameTarget(),
              prefetch: 'viewport',
            }}
            next={{
              href: hasMore
                ? buildPaginationUrl(ADMIN_BASE, nextOffset, sortColumn, sortDirection, filter)
                : undefined,
              ariaLabel: 'Nächste Seite',
              frameTarget: getSelfFrameTarget(),
              prefetch: 'viewport',
            }}
            pageSizeControl={{
              action: routes.verwaltung.pageSize.href(),
              pageKey,
              pageSize,
              pageSizeOverride,
              controlId: 'resources-page-size',
            }}
          />
        )}
      </div>
    )

    // Two-column layout when editing or creating
    if (editRow || creating) {
      return (
        <PageSection title="Ressourcen" description="Ressourcen anlegen und verwalten.">
          <div mix={table.pageWide}>
            <div mix={table.twoColumn}>
              {gridSection}
              <div mix={table.stickyPanel}>
                {editRow ? (
                  <AdminResourcesEditPanel
                    row={editRow}
                    offset={String(offset)}
                    sort={sortColumn}
                    order={sortDirection}
                    filter={filter}
                    formValues={formValues}
                    fieldErrors={fieldErrors}
                  />
                ) : (
                  <AdminResourcesCreatePanel
                    offset={String(offset)}
                    sort={sortColumn}
                    order={sortDirection}
                    filter={filter}
                    formValues={formValues}
                    fieldErrors={fieldErrors}
                  />
                )}
              </div>
            </div>
          </div>
        </PageSection>
      )
    }

    return (
      <PageSection title="Ressourcen" titleHidden compact>
        <div mix={[table.page, verwaltungGridFill]}>{gridSection}</div>
      </PageSection>
    )
  }
}

// ── Inline Edit Panel ──

interface EditPanelProps {
  row: Resource
  offset?: string | undefined
  sort?: string | undefined
  order?: string | undefined
  filter?: string | undefined
  formValues?: Record<string, string> | undefined
  fieldErrors?: Record<string, string> | undefined
}

function AdminResourcesEditPanel(handle: Handle<EditPanelProps>) {
  return () => {
    let {
      row,
      offset = '',
      sort = '',
      order = '',
      filter = '',
      formValues,
      fieldErrors,
    } = handle.props
    return (
      <AdminFormPanel
        method="PUT"
        action={routes.verwaltung.resources.update.href({ id: row.id })}
        frameTarget={getSelfFrameTarget()}
        novalidate
        state={{ offset, sort, order, filter }}
        title="Ressource bearbeiten"
        headerId={<span mix={panelIdStyle}>#{row.id}</span>}
      >
        <div mix={table.panelBody}>
          <ResourceFields
            idPrefix="ar"
            mode="edit"
            values={{
              name: formValues?.name ?? row.name ?? '',
              description: formValues?.description ?? row.description ?? '',
              capabilities: formValues?.capabilities ?? row.capabilities ?? '',
            }}
            fieldErrors={fieldErrors}
          />

          <div mix={table.actions}>
            <PendingSubmitButton>Speichern</PendingSubmitButton>
            <a
              href={buildCancelUrl(
                routes.verwaltung.resources.index.href(),
                offset,
                sort,
                order,
                filter,
              )}
              mix={[
                table.spacer,
                table.linkPlain,
                buttonLink({ tone: 'secondary' }),
                css({ width: '100%' }),
              ]}
            >
              Abbrechen
            </a>
          </div>
        </div>
      </AdminFormPanel>
    )
  }
}

// ── Inline Create Panel ──

interface CreatePanelProps {
  offset?: string | undefined
  sort?: string | undefined
  order?: string | undefined
  filter?: string | undefined
  formValues?: Record<string, string> | undefined
  fieldErrors?: Record<string, string> | undefined
}

function AdminResourcesCreatePanel(handle: Handle<CreatePanelProps>) {
  return () => {
    let { offset = '', sort = '', order = '', filter = '', formValues, fieldErrors } = handle.props
    return (
      <AdminFormPanel
        method="POST"
        action={routes.verwaltung.resources.create.href()}
        frameTarget={getSelfFrameTarget()}
        agentForm
        novalidate
        state={{ offset, sort, order, filter }}
        title="Neue Ressource"
      >
        <div mix={table.panelBody}>
          <ResourceFields
            idPrefix="ar-c"
            mode="create"
            values={{
              name: formValues?.name ?? '',
              description: formValues?.description ?? '',
              capabilities: formValues?.capabilities ?? '',
            }}
            fieldErrors={fieldErrors}
          />

          <div mix={table.actions}>
            <PendingSubmitButton>Anlegen</PendingSubmitButton>
            <a
              href={buildCancelUrl(
                routes.verwaltung.resources.index.href(),
                offset,
                sort,
                order,
                filter,
              )}
              mix={[
                table.spacer,
                table.linkPlain,
                buttonLink({ tone: 'secondary' }),
                css({ width: '100%' }),
              ]}
            >
              Abbrechen
            </a>
          </div>
        </div>
      </AdminFormPanel>
    )
  }
}

// ── Shared panel fields ──

interface ResourceFieldValues {
  name: string
  description: string
  capabilities: string
}

interface ResourceFieldsProps {
  /** Prefixes every field/error/hint id (`ar` for edit, `ar-c` for create). */
  idPrefix: string
  /** `edit` renders server-owned `value`s; `create` seeds `defaultValue`s. */
  mode: 'edit' | 'create'
  values: ResourceFieldValues
  fieldErrors: Record<string, string> | undefined
}

/**
 * The three resource fields, shared by the edit and create panels. Keeping one
 * component means the labels, minimums, hints and aria wiring cannot drift
 * between "neu" and "bearbeiten" — the server validates both with the same
 * schema (`name` ≥ 4, `description` ≥ 8, `capabilities` ≤ 10 000).
 */
function ResourceFields(handle: Handle<ResourceFieldsProps>) {
  return () => {
    let { idPrefix, mode, values, fieldErrors } = handle.props
    let nameError = fieldErrors?.name
    let descError = fieldErrors?.description
    let capsError = fieldErrors?.capabilities
    let valueProps = (value: string) => (mode === 'edit' ? { value } : { defaultValue: value })
    let describedBy = (...ids: (string | undefined)[]) => ids.filter(Boolean).join(' ') || undefined

    return (
      <>
        <div mix={table.fieldGroup}>
          <label mix={table.label} htmlFor={`${idPrefix}-name`}>
            Name
          </label>
          <input
            id={`${idPrefix}-name`}
            name="name"
            type="text"
            required
            minLength={4}
            data-editor-autofocus-field
            aria-invalid={nameError ? 'true' : undefined}
            aria-describedby={describedBy(
              `${idPrefix}-name-hint`,
              nameError ? `${idPrefix}-name-error` : undefined,
            )}
            {...valueProps(values.name)}
            mix={[input.base, input.focus, ...(nameError ? [input.error] : [])]}
          />
          <div id={`${idPrefix}-name-hint`} mix={fieldHintStyle}>
            Mindestens 4 Zeichen.
          </div>
          {nameError ? (
            <div id={`${idPrefix}-name-error`} role="alert" mix={fieldErrorStyle}>
              {nameError}
            </div>
          ) : null}
        </div>

        <div mix={table.fieldGroup}>
          <label mix={table.label} htmlFor={`${idPrefix}-desc`}>
            Beschreibung
          </label>
          <input
            id={`${idPrefix}-desc`}
            name="description"
            type="text"
            required
            minLength={8}
            aria-invalid={descError ? 'true' : undefined}
            aria-describedby={describedBy(
              `${idPrefix}-desc-hint`,
              descError ? `${idPrefix}-desc-error` : undefined,
            )}
            {...valueProps(values.description)}
            mix={[input.base, input.focus, ...(descError ? [input.error] : [])]}
          />
          <div id={`${idPrefix}-desc-hint`} mix={fieldHintStyle}>
            Mindestens 8 Zeichen.
          </div>
          {descError ? (
            <div id={`${idPrefix}-desc-error`} role="alert" mix={fieldErrorStyle}>
              {descError}
            </div>
          ) : null}
        </div>

        <div mix={table.fieldGroup}>
          <label mix={table.label} htmlFor={`${idPrefix}-caps`}>
            Ausstattung &amp; Fähigkeiten
          </label>
          <textarea
            id={`${idPrefix}-caps`}
            name="capabilities"
            rows={4}
            maxLength={10000}
            aria-invalid={capsError ? 'true' : undefined}
            aria-describedby={describedBy(
              `${idPrefix}-caps-hint`,
              capsError ? `${idPrefix}-caps-error` : undefined,
            )}
            {...valueProps(values.capabilities)}
            mix={[
              input.base,
              input.focus,
              css({ resize: 'vertical', minHeight: '80px' }),
              ...(capsError ? [input.error] : []),
            ]}
          />
          <div id={`${idPrefix}-caps-hint`} mix={fieldHintStyle}>
            Optional. Eine Angabe pro Zeile – erscheint als Vorschau in der Übersicht.
          </div>
          {capsError ? (
            <div id={`${idPrefix}-caps-error`} role="alert" mix={fieldErrorStyle}>
              {capsError}
            </div>
          ) : null}
        </div>
      </>
    )
  }
}
