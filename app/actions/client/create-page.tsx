import type { Handle } from 'remix/component'
import { routes } from '../../routes.ts'
import { formatIsoDateUtc } from '../../utils/date-utils.ts'
import { gridStateToParams } from '../../utils/grid-state.ts'
import { getSelfFrameTarget } from '../../utils/frame-target.ts'
import { tryGetCsrfToken } from '../../ui/csrf-token-input.tsx'
import { ClientCreateForm } from './public/client-create-form.tsx'
import { adaptFormSubmission } from './form.ts'

interface ClientCreatePageProps {
  offset?: string
  sort?: string
  order?: string
  filter?: string
  status?: string
  formValues?: Record<string, string> | undefined
  fieldErrors?: Record<string, string> | undefined
  /** Exact form action; service-backed routes include their page state in the URL. */
  actionHref?: string | undefined
  /** Exact cancel URL; defaults to the direct-database client grid. */
  cancelHref?: string | undefined
}

function ClientCreatePage(handle: Handle<ClientCreatePageProps>) {
  return () => {
    let {
      offset = '',
      sort = '',
      order = '',
      filter = '',
      status = '',
      formValues,
      fieldErrors,
      actionHref,
      cancelHref,
    } = handle.props

    let cancelQuery = gridStateToParams({ offset, sort, order, filter, status }).toString()
    let fallbackCancelHref =
      routes.admin.clients.index.href() + (cancelQuery ? '?' + cancelQuery : '')
    let submission = adaptFormSubmission(formValues, fieldErrors)

    return (
      <ClientCreateForm
        offset={offset}
        sort={sort}
        order={order}
        filter={filter}
        status={status}
        action={actionHref ?? routes.admin.clients.index.href()}
        cancelHref={cancelHref ?? fallbackCancelHref}
        defaultRegistered={formatIsoDateUtc()}
        csrfToken={tryGetCsrfToken()}
        frameTarget={getSelfFrameTarget()}
        {...(submission !== undefined ? { submission } : {})}
      />
    )
  }
}

export { ClientCreatePage }
