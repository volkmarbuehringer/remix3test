import type { Handle } from 'remix/component'
import { css } from 'remix/component'
import { theme } from '../ui/theme/theme.ts'
import { routes } from '../routes.ts'
import { getSelfFrameTarget, inPlaceFrameFormAttrs } from '../utils/frame-target.ts'
import type { WebhookRequestRow } from '../data/webhook-requests.ts'
import { table } from './mixins/admin-table.ts'
import { Glyph } from './theme/glyph/glyph.tsx'
import { buttonLink } from './theme/button.ts'
import { buildEditUrl } from './mixins/admin-urls.ts'
import { RestfulForm } from './restful-form.tsx'
import { ConnectionIndicator } from '../ui/connection-indicator.browser.tsx'
import { WebhookComposer } from '../actions/admin/webhook-requests/public/webhook-composer.tsx'
import { GridPagination } from './grid-pagination.tsx'
import { GridEmptyState } from './grid/grid-empty-state.tsx'
import { GridFilterBar } from './grid/grid-filter-bar.tsx'
import { GridTable } from './grid/grid-table.tsx'
import { SortHeader } from './grid/sort-header.tsx'
import { tryGetCsrfToken } from './csrf-token-input.tsx'
import { AdminRowActionsOverlay } from './admin-row-actions-overlay.browser.tsx'
import { dataGridFill, dataGridWrap } from './mixins/data-grid.ts'
import type { PageSizeKey } from '../utils/get-page-size.ts'

const BASE = routes.admin.webhookRequests.index.href()

interface AdminWebhookRequestsPageProps {
  rows: WebhookRequestRow[]
  offset: number
  hasMore: boolean
  prevOffset: number
  nextOffset: number
  sortColumn: string
  sortDirection: 'asc' | 'desc'
  filter: string | undefined
  pageSize: number
  pageKey: PageSizeKey
  pageSizeOverride: number | null
  editRow?: WebhookRequestRow | null
  viewRow?: WebhookRequestRow | null
  editingOffset?: string
  editingSort?: string
  editingOrder?: string
  editingFilter?: string
  formError?: string | undefined
  editingPayload?: string | undefined
}

function buildUrl(overrides: Record<string, string | undefined>): string {
  let params = new URLSearchParams()
  if (overrides.offset && overrides.offset !== '0') params.set('offset', overrides.offset)
  params.set('sort', overrides.sort ?? 'created_at')
  params.set('order', overrides.order ?? 'desc')
  if (overrides.filter) params.set('filter', overrides.filter)
  if (overrides.viewing) params.set('viewing', overrides.viewing)
  let qs = params.toString()
  return BASE + (qs ? '?' + qs : '')
}

function resendUrl(
  id: string,
  offset: number,
  sort: string,
  order: string,
  filter: string,
): string {
  let params = new URLSearchParams()
  params.set('offset', String(offset))
  params.set('sort', sort)
  params.set('order', order)
  if (filter) params.set('filter', filter)
  return BASE + '/' + id + '/resend?' + params.toString()
}

function fmtDate(ts: number | string): string {
  return new Date(Number(ts)).toLocaleString('de-DE')
}

function relTime(ts: number | string): string {
  let diffSec = Math.round((Date.now() - Number(ts)) / 1000)
  let rtf = new Intl.RelativeTimeFormat('de-DE', { numeric: 'auto' })
  if (Math.abs(diffSec) < 60) return rtf.format(-diffSec, 'second')
  let diffMin = Math.round(diffSec / 60)
  if (Math.abs(diffMin) < 60) return rtf.format(-diffMin, 'minute')
  let diffHr = Math.round(diffMin / 60)
  if (Math.abs(diffHr) < 24) return rtf.format(-diffHr, 'hour')
  let diffDay = Math.round(diffHr / 24)
  if (Math.abs(diffDay) < 30) return rtf.format(-diffDay, 'day')
  return fmtDate(ts)
}

function is2xx(s: string): boolean {
  let n = Number(s)
  return !Number.isNaN(n) && n >= 200 && n < 300
}

function statusBadgeMix(status: string | null) {
  if (!status) return statusBadgeNeutral
  if (status === 'aborted') return statusBadgeWarning
  if (status === 'error') return statusBadgeError
  return is2xx(status) ? statusBadgeOk : statusBadgeError
}

function truncatePayload(payload: Record<string, unknown>): string {
  let text = JSON.stringify(payload)
  if (text.length > 100) return text.slice(0, 100) + '...'
  return text
}

function pretty(value: unknown): string {
  if (typeof value === 'string') return value
  return JSON.stringify(value, null, 2)
}

export function AdminWebhookRequestsPage(handle: Handle<AdminWebhookRequestsPageProps>) {
  return () => {
    let p = handle.props
    let csrfToken = tryGetCsrfToken() ?? ''
    let frameTarget = getSelfFrameTarget()
    let curSort = p.sortColumn
    let curOrder = p.sortDirection
    let curOffset = p.offset
    let curFilter = p.filter ?? ''
    let editRow = p.editRow
    let viewRow = p.viewRow ?? null
    let hasSidebar = !!editRow || !!viewRow

    let gridReturnUrl = buildUrl({
      offset: String(curOffset),
      sort: curSort,
      order: curOrder,
      filter: curFilter || undefined,
    })

    let headerContent = (
      <div mix={headerActions}>
        <a
          href={routes.admin.webhookRequests.create.index.href()}
          data-rmx-target={frameTarget}
          mix={composeBtn}
        >
          Erstellen
        </a>
        <ConnectionIndicator
          url={routes.admin.webhookRequests.events.index.href()}
          skipReloadParams={['editing', 'viewing']}
        />
      </div>
    )

    let gridSection = (
      <div mix={hasSidebar ? table.minWidth0 : dataGridFill}>
        <AdminRowActionsOverlay />
        <GridFilterBar
          action={BASE}
          ariaLabel="Webhook-Requests durchsuchen"
          frameTarget={frameTarget}
          hidden={{ sort: curSort, order: curOrder, offset: '0' }}
          filterValue={curFilter}
          filterPlaceholder="Filter (Payload)"
          filterAriaLabel="Nach Payload filtern"
          resetHref={
            curFilter
              ? buildUrl({ offset: '0', sort: curSort, order: curOrder, filter: undefined })
              : undefined
          }
        />

        <div
          mix={[table.wrap, table.mobileCards, dataGridWrap]}
          data-grid-scroll="true"
          data-webhook-requests-table="true"
        >
          {p.rows.length === 0 ? (
            <GridEmptyState
              message={
                curFilter ? `Keine Treffer für „${curFilter}“.` : 'Noch keine Webhook-Requests.'
              }
            >
              {curFilter ? (
                <a
                  href={buildUrl({
                    offset: '0',
                    sort: curSort,
                    order: curOrder,
                    filter: undefined,
                  })}
                  data-rmx-target={frameTarget}
                  mix={[table.linkPlain, buttonLink({ tone: 'secondary' })]}
                >
                  Filter zurücksetzen
                </a>
              ) : (
                <a
                  href={routes.admin.webhookRequests.create.index.href()}
                  data-rmx-target={frameTarget}
                  mix={[table.linkPlain, buttonLink({ tone: 'secondary' })]}
                >
                  Ersten Request erstellen
                </a>
              )}
            </GridEmptyState>
          ) : (
            <GridTable
              caption="Webhook-Requests"
              columns={[
                {},
                { mix: css({ width: '130px' }) },
                { mix: css({ width: '70px' }) },
                { mix: css({ width: '145px' }) },
                { mix: css({ width: '100px' }) },
                {},
                { mix: [css({ width: '150px' }), table.floatingActionsCol] },
              ]}
              head={
                <>
                  <SortHeader
                    field="created_at"
                    label="Zeit"
                    href={buildUrl({
                      sort: 'created_at',
                      order:
                        curSort === 'created_at' ? (curOrder === 'asc' ? 'desc' : 'asc') : 'desc',
                      offset: '0',
                      filter: curFilter || undefined,
                    })}
                    activeField={curSort}
                    direction={curOrder}
                    frameTarget={frameTarget}
                  />
                  <SortHeader
                    field="source_ip"
                    label="Quelle"
                    href={buildUrl({
                      sort: 'source_ip',
                      order:
                        curSort === 'source_ip' ? (curOrder === 'asc' ? 'desc' : 'asc') : 'desc',
                      offset: '0',
                      filter: curFilter || undefined,
                    })}
                    activeField={curSort}
                    direction={curOrder}
                    frameTarget={frameTarget}
                  />
                  <SortHeader
                    field="hermes_status"
                    label="Status"
                    href={buildUrl({
                      sort: 'hermes_status',
                      order:
                        curSort === 'hermes_status'
                          ? curOrder === 'asc'
                            ? 'desc'
                            : 'asc'
                          : 'desc',
                      offset: '0',
                      filter: curFilter || undefined,
                    })}
                    activeField={curSort}
                    direction={curOrder}
                    frameTarget={frameTarget}
                  />
                  <SortHeader
                    field="callback_received_at"
                    label="Callback empfangen"
                    href={buildUrl({
                      sort: 'callback_received_at',
                      order:
                        curSort === 'callback_received_at'
                          ? curOrder === 'asc'
                            ? 'desc'
                            : 'asc'
                          : 'desc',
                      offset: '0',
                      filter: curFilter || undefined,
                    })}
                    activeField={curSort}
                    direction={curOrder}
                    frameTarget={frameTarget}
                  />
                  <th scope="col" mix={table.th}>
                    Callback
                  </th>
                  <th scope="col" mix={table.th}>
                    Payload
                  </th>
                  <th
                    scope="col"
                    aria-label="Aktionen"
                    mix={[table.th, table.floatingActionsHeader]}
                  >
                    <span mix={table.floatingActionsHeaderText}>Aktion</span>
                  </th>
                </>
              }
            >
              {p.rows.map((row) => (
                <tr
                  key={row.id}
                  data-row-id={row.id}
                  data-webhook-request-row={row.id}
                  mix={[
                    table.row,
                    table.floatingRowReveal,
                    table.floatingTrailingFade,
                    editRow?.id === row.id || viewRow?.id === row.id ? table.editingRow : undefined,
                  ]}
                >
                  <td mix={table.td} data-label="Zeit" title={fmtDate(row.created_at)}>
                    {relTime(row.created_at)}
                  </td>
                  <td mix={table.td} data-label="Quelle">
                    {row.source_ip}
                  </td>
                  <td mix={table.td} data-label="Status">
                    {row.hermes_status ? (
                      <span mix={statusBadgeMix(row.hermes_status)}>{row.hermes_status}</span>
                    ) : (
                      <span mix={mutedDash}>—</span>
                    )}
                  </td>
                  <td
                    mix={table.td}
                    data-label="Callback empfangen"
                    title={row.callback_received_at ? fmtDate(row.callback_received_at) : undefined}
                  >
                    {row.callback_received_at ? (
                      relTime(row.callback_received_at)
                    ) : (
                      <span mix={mutedDash}>—</span>
                    )}
                  </td>
                  <td
                    mix={table.td}
                    data-label="Callback"
                    title={JSON.stringify(row.callback_response)}
                  >
                    {row.callback_response ? (
                      <code mix={codeStyle}>{JSON.stringify(row.callback_response)}</code>
                    ) : (
                      <span mix={mutedDash}>—</span>
                    )}
                  </td>
                  <td mix={table.td} data-label="Payload" data-floating-trailing>
                    <a
                      href={buildUrl({
                        offset: String(curOffset),
                        sort: curSort,
                        order: curOrder,
                        filter: curFilter || undefined,
                        viewing: row.id,
                      })}
                      data-rmx-target={frameTarget}
                      mix={payloadLink}
                      title="Details anzeigen"
                    >
                      <code mix={codeStyle}>{truncatePayload(row.payload)}</code>
                    </a>
                  </td>
                  <td mix={[table.actionCell, table.floatingActionCell]} data-label="Aktion">
                    <button
                      type="button"
                      data-row-actions-trigger
                      aria-expanded="false"
                      aria-controls={`row-actions-${row.id}`}
                      aria-label={`Weitere Aktionen für Webhook-Request ${row.id}`}
                      title="Weitere Aktionen"
                      mix={table.floatingActionsTrigger}
                    >
                      <span aria-hidden="true">⋮</span>
                    </button>
                    <div
                      id={`row-actions-${row.id}`}
                      mix={[table.actionGroup, table.floatingActions]}
                      role="group"
                      aria-label="Zeilenaktionen"
                      data-row-actions
                    >
                      <a
                        href={buildEditUrl(BASE, row.id, curOffset, curSort, curOrder, curFilter)}
                        data-rmx-target={frameTarget}
                        aria-label={`Webhook-Request ${row.id} bearbeiten`}
                        title="Bearbeiten"
                        mix={[table.actionSeg, table.actionSegLabeled]}
                      >
                        <Glyph name="edit" width={13} height={13} mix={table.actionGlyph} />
                        <span mix={table.actionLabel}>Bearbeiten</span>
                      </a>
                      <RestfulForm
                        method="POST"
                        action={resendUrl(row.id, curOffset, curSort, curOrder, curFilter)}
                        data-confirm="Resend wirklich ausführen?"
                        data-rmx-target={frameTarget}
                        {...inPlaceFrameFormAttrs}
                        mix={css({ margin: 0, padding: 0, display: 'inline-flex' })}
                      >
                        <button
                          type="submit"
                          aria-label="Webhook-Request erneut senden"
                          title="Resenden"
                          mix={[table.actionSeg, table.actionSegDanger, table.actionSegLabeled]}
                        >
                          <Glyph name="send" width={13} height={13} mix={table.actionGlyph} />
                          <span mix={table.actionLabel}>Resenden</span>
                        </button>
                      </RestfulForm>
                    </div>
                  </td>
                </tr>
              ))}
            </GridTable>
          )}
        </div>

        {p.rows.length > 0 && (
          <GridPagination
            info={
              <>
                Zeile {curOffset + 1}–{curOffset + p.rows.length}
              </>
            }
            prev={{
              href:
                curOffset > 0
                  ? buildUrl({
                      offset: String(p.prevOffset),
                      sort: curSort,
                      order: curOrder,
                      filter: curFilter || undefined,
                    })
                  : undefined,
              frameTarget,
              prefetch: 'viewport',
            }}
            next={{
              href: p.hasMore
                ? buildUrl({
                    offset: String(p.nextOffset),
                    sort: curSort,
                    order: curOrder,
                    filter: curFilter || undefined,
                  })
                : undefined,
              frameTarget,
              prefetch: 'viewport',
            }}
            pageSizeControl={{
              action: routes.admin.pageSize.href(),
              frameTarget: frameTarget,
              pageKey: p.pageKey,
              pageSize: p.pageSize,
              pageSizeOverride: p.pageSizeOverride,
              controlId: 'webhook-requests-page-size',
            }}
          />
        )}
      </div>
    )

    let editPanel = editRow ? (
      <div mix={table.stickyPanel} data-rmx-key={`webhook-edit-${editRow.id}`}>
        <WebhookComposer
          csrfToken={csrfToken}
          frameTarget={frameTarget}
          initialPayload={p.editingPayload ?? JSON.stringify(editRow.payload)}
          editId={editRow.id}
          _offset={p.editingOffset ?? String(curOffset)}
          _sort={p.editingSort ?? curSort}
          _order={p.editingOrder ?? curOrder}
          _filter={p.editingFilter ?? curFilter}
        />
      </div>
    ) : null

    let viewPanel =
      !editRow && viewRow ? (
        <div mix={table.stickyPanel} data-rmx-key={`webhook-view-${viewRow.id}`}>
          <div mix={table.panel}>
            <div mix={table.panelHeader}>
              <span mix={table.panelTitle}>Request-Details</span>
              <div mix={table.spacer} />
              <a href={gridReturnUrl} data-rmx-target={frameTarget} mix={panelClose}>
                Schließen
              </a>
            </div>
            <div mix={table.panelBody}>
              <dl mix={metaGrid}>
                <div>
                  <dt mix={metaLabel}>Zeit</dt>
                  <dd mix={metaValue}>{fmtDate(viewRow.created_at)}</dd>
                </div>
                <div>
                  <dt mix={metaLabel}>Quelle</dt>
                  <dd mix={metaValue}>{viewRow.source_ip}</dd>
                </div>
                <div>
                  <dt mix={metaLabel}>Hermes-Status</dt>
                  <dd mix={metaValue}>
                    {viewRow.hermes_status ? (
                      <span mix={statusBadgeMix(viewRow.hermes_status)}>
                        {viewRow.hermes_status}
                      </span>
                    ) : (
                      <span mix={mutedDash}>—</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt mix={metaLabel}>Callback empfangen</dt>
                  <dd mix={metaValue}>
                    {viewRow.callback_received_at ? fmtDate(viewRow.callback_received_at) : '—'}
                  </dd>
                </div>
              </dl>

              <section mix={detailSection}>
                <h2 mix={detailTitle}>Payload</h2>
                <pre mix={preJson}>{JSON.stringify(viewRow.payload, null, 2)}</pre>
              </section>

              <section mix={detailSection}>
                <h2 mix={detailTitle}>Headers</h2>
                <pre mix={preJson}>{JSON.stringify(viewRow.headers, null, 2)}</pre>
              </section>

              <section mix={detailSection}>
                <h2 mix={detailTitle}>Callback-Antwort</h2>
                {viewRow.callback_response != null ? (
                  <pre mix={preJson}>{pretty(viewRow.callback_response)}</pre>
                ) : (
                  <p mix={mutedDash}>—</p>
                )}
              </section>
            </div>
          </div>
        </div>
      ) : null

    return (
      <>
        <div mix={pageHeaderStyle}>
          <h1 mix={table.title}>Webhooks</h1>
          <p mix={pageDescriptionStyle}>
            Eingehende Webhook-Requests prüfen, bearbeiten und an Hermes senden.
          </p>
        </div>
        {headerContent}
        {p.formError ? (
          <p role="alert" mix={table.errorBanner}>
            {p.formError}
          </p>
        ) : null}
        <div mix={hasSidebar ? table.twoColumn : undefined}>
          {gridSection}
          {editPanel ?? viewPanel}
        </div>
      </>
    )
  }
}

const pageHeaderStyle = css({
  marginBottom: theme.space.md,
})

const pageDescriptionStyle = css({
  margin: `${theme.space.xs} 0 0`,
  fontSize: theme.fontSize.sm,
  lineHeight: theme.lineHeight.relaxed,
  color: theme.colors.text.secondary,
})

const headerActions = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.sm,
  marginBottom: theme.space.sm,
})

const composeBtn = css({
  padding: `${theme.space.sm} ${theme.space.md}`,
  backgroundColor: theme.colors.action.primary.background,
  color: theme.colors.action.primary.foreground,
  borderRadius: theme.radius.md,
  fontSize: theme.fontSize.sm,
  fontWeight: theme.fontWeight.semibold,
  textDecoration: 'none',
  '&:hover': {
    backgroundColor: theme.colors.action.primary.backgroundHover,
  },
})

const statusBadgeOk = css({
  fontSize: theme.fontSize.xs,
  padding: `2px 8px`,
  borderRadius: theme.radius.full,
  backgroundColor: theme.colors.success.background,
  color: theme.colors.success.foreground,
  fontWeight: theme.fontWeight.semibold,
})

const statusBadgeNeutral = css({
  fontSize: theme.fontSize.xs,
  padding: `2px 8px`,
  borderRadius: theme.radius.full,
  backgroundColor: theme.colors.action.secondary.background,
  color: theme.colors.action.secondary.foreground,
  fontWeight: theme.fontWeight.semibold,
})

const statusBadgeError = css({
  fontSize: theme.fontSize.xs,
  padding: `2px 8px`,
  borderRadius: theme.radius.full,
  backgroundColor: theme.colors.action.danger.background,
  color: theme.colors.action.danger.foreground,
  fontWeight: theme.fontWeight.semibold,
})

const statusBadgeWarning = css({
  fontSize: theme.fontSize.xs,
  padding: `2px 8px`,
  borderRadius: theme.radius.full,
  backgroundColor: theme.colors.warning.background,
  color: theme.colors.warning.foreground,
  fontWeight: theme.fontWeight.semibold,
})

const codeStyle = css({
  fontSize: theme.fontSize.xs,
  backgroundColor: theme.surface.lvl2,
  padding: '2px 6px',
  borderRadius: theme.radius.sm,
})

const mutedDash = css({
  color: theme.colors.text.muted,
})

const payloadLink = css({
  display: 'block',
  color: 'inherit',
  textDecoration: 'none',
  cursor: 'pointer',
  '&:hover': { opacity: 0.75 },
})

const panelClose = css({
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.secondary,
  textDecoration: 'none',
  '&:hover': { color: theme.colors.text.primary, textDecoration: 'underline' },
})

const metaGrid = css({
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: theme.space.sm,
  margin: `0 0 ${theme.space.md}`,
})

const metaLabel = css({
  fontSize: theme.fontSize.xxs,
  textTransform: 'uppercase',
  letterSpacing: theme.letterSpacing.meta,
  color: theme.colors.text.muted,
  fontWeight: theme.fontWeight.semibold,
  marginBottom: '2px',
})

const metaValue = css({
  margin: 0,
  fontSize: theme.fontSize.sm,
  color: theme.colors.text.primary,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
})

const detailSection = css({
  marginBottom: theme.space.md,
})

const detailTitle = css({
  margin: `0 0 ${theme.space.xs}`,
  fontSize: theme.fontSize.xs,
  textTransform: 'uppercase',
  letterSpacing: theme.letterSpacing.meta,
  color: theme.colors.text.muted,
  fontWeight: theme.fontWeight.semibold,
})

const preJson = css({
  margin: 0,
  padding: theme.space.sm,
  background: theme.surface.lvl0,
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.md,
  fontFamily: theme.fontFamily.mono,
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.primary,
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
  maxHeight: '320px',
  overflowY: 'auto',
})
