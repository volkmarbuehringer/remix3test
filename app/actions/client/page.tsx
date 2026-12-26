import type { Handle } from 'remix/component'
import type { FormSubmission } from 'remix/data-schema/experimental/form'
import type { Client } from '../../data/schema.ts'
import { ClientGridPage } from './grid-page.tsx'
import { ClientEditPage } from './edit-page.tsx'
import { ClientCreatePage } from './create-page.tsx'
import { table } from '../../ui/mixins/admin-table.ts'
import { dataGridFill } from '../../ui/mixins/data-grid.ts'
import type { PageSizeKey } from '../../utils/get-page-size.ts'
import type { PendingClientUndo } from './undo-state.ts'

interface ClientPageProps {
  rows: Client[]
  offset: number
  hasMore: boolean
  total?: number | undefined
  sortColumn: string
  sortDirection: 'asc' | 'desc'
  filter?: string | undefined
  status?: string | undefined
  pageSize: number
  pageKey: PageSizeKey
  pageSizeOverride: number | null
  editRow?: Client | null
  creating?: boolean
  formValues?: Record<string, string> | undefined
  fieldErrors?: Record<string, string> | undefined
  formError?: string | undefined
  submission?: FormSubmission | undefined
  pendingUndo?: PendingClientUndo | undefined
}

function ClientPage(handle: Handle<ClientPageProps>) {
  return () => {
    let {
      rows,
      offset,
      hasMore,
      total,
      sortColumn,
      sortDirection,
      filter,
      status,
      pageSize,
      pageKey,
      pageSizeOverride,
      editRow,
      creating = false,
      formValues,
      fieldErrors,
      formError,
      submission,
      pendingUndo,
    } = handle.props
    let hasSidebar = editRow || creating

    let gridSection = (
      <div mix={[table.minWidth0, dataGridFill]} id="client-grid-section">
        <ClientGridPage
          rows={rows}
          offset={offset}
          hasPrev={offset > 0}
          hasNext={hasMore}
          total={total}
          sortField={sortColumn}
          sortOrder={sortDirection}
          filter={filter}
          status={status}
          pageSize={pageSize}
          pageKey={pageKey}
          pageSizeOverride={pageSizeOverride}
          editingId={editRow?.id ?? null}
          creating={creating}
          pendingUndo={pendingUndo}
        />
      </div>
    )

    if (hasSidebar) {
      return (
        <div mix={[table.page, dataGridFill]}>
          <h1 mix={table.title}>Client-Test</h1>
          {formError ? (
            <div role="alert" mix={table.errorBanner}>
              {formError}
            </div>
          ) : null}
          <div mix={table.twoColumn}>
            {gridSection}
            <div
              mix={table.stickyPanel}
              data-rmx-key={editRow ? `client-edit-${editRow.id}` : 'client-create'}
            >
              {editRow ? (
                <ClientEditPage
                  row={editRow}
                  offset={String(offset)}
                  sort={sortColumn}
                  order={sortDirection}
                  filter={filter ?? ''}
                  status={status ?? ''}
                  formValues={formValues}
                  fieldErrors={fieldErrors}
                  submission={submission}
                />
              ) : (
                <ClientCreatePage
                  offset={String(offset)}
                  sort={sortColumn}
                  order={sortDirection}
                  filter={filter ?? ''}
                  status={status ?? ''}
                  formValues={formValues}
                  fieldErrors={fieldErrors}
                />
              )}
            </div>
          </div>
        </div>
      )
    }

    return (
      <div mix={[table.page, dataGridFill]}>
        <h1 mix={table.title}>Client-Test</h1>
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

export { ClientPage }
