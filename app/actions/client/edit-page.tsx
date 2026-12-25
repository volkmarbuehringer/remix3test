import type { Handle } from 'remix/component'
import type { FormSubmission } from 'remix/data-schema/experimental/form'

import { routes } from '../../routes.ts'
import type { Client } from '../../data/schema.ts'
import { formatIsoDateUtc } from '../../utils/date-utils.ts'
import { getSelfFrameTarget } from '../../utils/frame-target.ts'
import { buildCancelUrl } from '../../ui/mixins/admin-urls.ts'
import { tryGetCsrfToken } from '../../ui/csrf-token-input.tsx'
import { ClientEditForm, type ClientEditFormRow } from './public/client-edit-form.tsx'

interface ClientEditPageProps {
  row: Pick<Client, 'id' | 'name' | 'email' | 'role' | 'status' | 'registered'>
  offset: string
  sort: string
  order: string
  filter?: string
  status?: string
  /** Failed server submission consumed by form.Context (restores values + errors). */
  submission?: FormSubmission | undefined
  /**
   * Legacy restoration props still passed by the service-backed client lab.
   * The direct lab passes `submission` instead.
   */
  formValues?: Record<string, string> | undefined
  fieldErrors?: Record<string, string> | undefined
  /** Exact form action; service-backed routes include their page state in the URL. */
  actionHref?: string | undefined
  /** Exact cancel URL; defaults to the direct-database client grid. */
  cancelHref?: string | undefined
}

function normalizeRole(value: string): ClientEditFormRow['role'] {
  return value === 'Admin' || value === 'Editor' || value === 'Viewer' ? value : 'Viewer'
}

function normalizeStatus(value: string): ClientEditFormRow['status'] {
  return value === 'Active' || value === 'Inactive' ? value : 'Active'
}

/** Adapts the legacy formValues/fieldErrors props to the shared FormSubmission shape. */
function legacySubmission(
  formValues: Record<string, string> | undefined,
  fieldErrors: Record<string, string> | undefined,
): FormSubmission | undefined {
  if (!formValues && !fieldErrors) return undefined
  let fields: Record<string, string[]> = {}
  for (let [field, message] of Object.entries(fieldErrors ?? {})) {
    if (message) fields[field] = [message]
  }
  return { values: formValues ?? {}, errors: { fields } }
}

function ClientEditPage(handle: Handle<ClientEditPageProps>) {
  return () => {
    let {
      row,
      offset,
      sort,
      order,
      filter = '',
      status = '',
      submission,
      formValues,
      fieldErrors,
      actionHref,
      cancelHref,
    } = handle.props

    // Keep the action URL (the frame's committed src) in sync with the grid so
    // a reload of the resolver renders the same page, sort, and filter.
    let actionParams = new URLSearchParams()
    if (offset && offset !== '0') actionParams.set('offset', offset)
    if (sort) actionParams.set('sort', sort)
    if (order) actionParams.set('order', order)
    if (filter) actionParams.set('filter', filter)
    if (status) actionParams.set('status', status)
    let actionQuery = actionParams.toString()
    let actionSuffix = actionQuery ? '?' + actionQuery : ''

    let formRow: ClientEditFormRow = {
      id: row.id,
      name: row.name,
      email: row.email,
      role: normalizeRole(row.role),
      status: normalizeStatus(row.status),
      registered: formatIsoDateUtc(row.registered as number),
    }

    return (
      <ClientEditForm
        row={formRow}
        offset={offset}
        sort={sort}
        order={order}
        filter={filter}
        status={status}
        action={actionHref ?? routes.admin.clients.update.href({ id: row.id }) + actionSuffix}
        cancelHref={
          cancelHref ??
          buildCancelUrl(
            routes.admin.clients.index.href(),
            offset,
            sort,
            order,
            filter,
            undefined,
            status,
          )
        }
        csrfToken={tryGetCsrfToken()}
        frameTarget={getSelfFrameTarget()}
        submission={submission ?? legacySubmission(formValues, fieldErrors)}
      />
    )
  }
}

export { ClientEditPage }
