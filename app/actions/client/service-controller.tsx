import { createController } from 'remix/router'
import { redirect } from 'remix/response/redirect'

import {
  ClientsServiceError,
  createClient,
  deleteClient,
  getClient,
  listClients,
  updateClient,
  type ServiceClient,
  type ServiceClientInput,
} from '../../data/clients-service.ts'
import { requireAdmin } from '../../middleware/admin.ts'
import { requireAuth } from '../../middleware/auth.ts'
import { frames, routes } from '../../routes.ts'
import type { AppContext } from '../../types/context.ts'
import { renderAdminPage } from '../../ui/admin-layout.tsx'
import { flashError, flashSuccess } from '../../utils/flash.ts'
import { isFrameTargeted } from '../../utils/frame-target.ts'
import { parseId } from '../../utils/ids.ts'
import { issuesToFieldErrors } from '../../utils/schema-utils.ts'
import {
  parseClientForm,
  parseDate,
  parseDesiredClientStatus,
  readClientFormValues,
} from './form.ts'
import { clientStatusIsActive } from './client-status.ts'
import {
  parseServiceClientListState,
  serviceClientsHref,
  type ServiceClientListState,
} from './service-grid-state.ts'
import { ServiceClientPage } from './service-page.tsx'

const PAGE_SIZE = 15
const ADMIN_FRAME_TARGETS = [frames.adminContent, frames.listsContent]

type ClientsServiceRenderContext = Pick<AppContext, 'render' | 'session' | 'url' | 'request'>

/** Forward the frame/document request abort signal to every upstream service call. */
function serviceCallOptions(context: Pick<AppContext, 'request'>) {
  return { signal: context.request.signal }
}

/** A caller disconnect is cancellation, not a service failure to report. */
function rethrowIfRequestAborted(context: Pick<AppContext, 'request'>, error: unknown): void {
  if (context.request.signal.aborted) throw error
}

interface RenderOverrides {
  state: ServiceClientListState
  editingId?: number | null
  /** Preloaded edit row (reused on validation errors instead of re-querying). */
  editRow?: ServiceClient | null | undefined
  creating?: boolean
  formValues?: Record<string, string> | undefined
  fieldErrors?: Record<string, string> | undefined
  formError?: string | undefined
  status?: number | undefined
}

/**
 * A frame response must stay below 500 so the client runtime renders the
 * page's inline error state instead of replacing the slot with the generic
 * reload card. Full-document responses keep their real error status.
 */
function renderedServiceStatus(context: Pick<AppContext, 'request'>, status: number): number {
  return status >= 500 && isFrameTargeted(context.request, ...ADMIN_FRAME_TARGETS) ? 200 : status
}

function serviceFailureMessage(error: unknown): string {
  if (error instanceof ClientsServiceError) {
    if (error.status === 404) return 'Kunde nicht gefunden.'
    if (error.status >= 400 && error.status < 500) {
      return 'Der Client-Service hat die Anfrage abgelehnt.'
    }
  }
  return 'Der Client-Service ist derzeit nicht erreichbar.'
}

function renderServiceUnavailable(
  context: ClientsServiceRenderContext,
  state: ServiceClientListState,
  error: unknown,
): Response {
  return renderAdminPage(
    context.render,
    'clientsService',
    <ServiceClientPage
      rows={[]}
      page={state.page}
      pageSize={PAGE_SIZE}
      total={0}
      totalPages={0}
      sort={state.sort}
      order={state.order}
      filter={state.filter}
      status={state.status}
      loadError={serviceFailureMessage(error)}
    />,
    { status: renderedServiceStatus(context, 502) },
  )
}

async function renderClientsServicePage(
  context: ClientsServiceRenderContext,
  overrides: RenderOverrides,
): Promise<Response> {
  let state = overrides.state
  let editingId =
    overrides.editingId !== undefined
      ? overrides.editingId
      : parseId(context.url.searchParams.get('editing'))
  let creating =
    overrides.creating !== undefined
      ? overrides.creating
      : context.url.searchParams.get('creating') === 'true'

  try {
    let data = await listClients(
      {
        page: state.page,
        pageSize: PAGE_SIZE,
        sort: state.sort,
        order: state.order,
        filter: state.filter,
        status: state.status,
      },
      serviceCallOptions(context),
    )
    let editRow: ServiceClient | null
    if (overrides.editRow !== undefined) {
      editRow = overrides.editRow
    } else {
      editRow = null
      if (editingId !== null && editingId !== undefined) {
        try {
          editRow = await getClient(editingId, serviceCallOptions(context))
        } catch (error) {
          if (!(error instanceof ClientsServiceError) || error.status !== 404) throw error
        }
      }
    }

    // The service clamps/normalizes page state. Render the state it actually
    // served so pagination links and frame action URLs stay in sync.
    let renderedState: ServiceClientListState = {
      ...state,
      page: data.pagination.page,
    }

    return renderAdminPage(
      context.render,
      'clientsService',
      <ServiceClientPage
        rows={data.clients}
        page={data.pagination.page}
        pageSize={data.pagination.page_size}
        total={data.pagination.total}
        totalPages={data.pagination.total_pages}
        sort={renderedState.sort}
        order={renderedState.order}
        filter={renderedState.filter}
        status={renderedState.status}
        editRow={editRow}
        creating={editRow ? false : creating}
        formValues={overrides.formValues}
        fieldErrors={overrides.fieldErrors}
        formError={overrides.formError}
      />,
      {
        fullHeight: !(editRow || creating),
        ...(overrides.status !== undefined
          ? { status: renderedServiceStatus(context, overrides.status) }
          : {}),
      },
    )
  } catch (error) {
    rethrowIfRequestAborted(context, error)
    return renderServiceUnavailable(context, state, error)
  }
}

function currentListState(context: ClientsServiceRenderContext): ServiceClientListState {
  return parseServiceClientListState(context.url)
}

export default createController(routes.admin.clientsService, {
  middleware: [requireAuth(), requireAdmin()],

  actions: {
    // -- GET /admin/clients-service -- List one page from the Go service --
    async index(context) {
      return renderClientsServicePage(context, { state: currentListState(context) })
    },

    // -- GET /admin/clients-service/:id -- Resolve a PUT/DELETE action path --
    async show(context) {
      return renderClientsServicePage(context, {
        state: currentListState(context),
        editingId: parseId(context.params.id) ?? null,
        creating: false,
      })
    },

    // -- GET /admin/clients-service/edit/:rowId -- Redirect to the inline panel --
    async edit(context) {
      let rowId = parseId(context.params.rowId)
      if (rowId === undefined || rowId < 1) {
        return new Response('Invalid row ID', { status: 400 })
      }
      return redirect(serviceClientsHref(currentListState(context), { editing: rowId }), 302)
    },

    // -- PUT /admin/clients-service/:id -- Update through the Go service --
    async update(context) {
      let state = currentListState(context)
      let id = parseId(context.params.id)
      if (id === undefined || id < 1) {
        flashError(context.session, 'Ungültige Kunden-ID.')
        return redirect(serviceClientsHref(state), 303)
      }

      // Existence comes before parsing (guide 11 §"Parse and save the submitted
      // form"): a missing row is a not-found PRG even when the body is also
      // invalid, and the validation re-render reuses the loaded row instead of
      // querying the service a second time.
      let current: ServiceClient
      try {
        current = await getClient(id, serviceCallOptions(context))
      } catch (error) {
        rethrowIfRequestAborted(context, error)
        flashError(context.session, serviceFailureMessage(error))
        return redirect(serviceClientsHref(state), 303)
      }

      let formData = context.formData
      let formValues = readClientFormValues(formData)
      let parsed = parseClientForm(formData)

      if (!parsed.success) {
        return renderClientsServicePage(context, {
          state,
          editingId: id,
          editRow: current,
          formValues,
          fieldErrors: issuesToFieldErrors(parsed.issues),
          status: 400,
        })
      }

      let fields = parsed.value
      let input: ServiceClientInput = {
        name: fields.name,
        email: fields.email,
        role: fields.role ?? current.role,
        status: fields.status ?? current.status,
        registered: parseDate(fields.registered) ?? current.registered,
      }

      try {
        await updateClient(id, input, serviceCallOptions(context))
      } catch (error) {
        rethrowIfRequestAborted(context, error)
        if (error instanceof ClientsServiceError && error.status === 404) {
          flashError(context.session, 'Kunde nicht gefunden.')
          return redirect(serviceClientsHref(state), 303)
        }
        return renderClientsServicePage(context, {
          state,
          editingId: id,
          formValues,
          formError: 'Der Client-Service konnte den Kunden nicht speichern.',
          status: 502,
        })
      }

      flashSuccess(context.session, 'Kunde gespeichert.')
      return redirect(serviceClientsHref(state, { editing: id }), 303)
    },

    // -- DELETE /admin/clients-service/:id -- Delete through the Go service --
    async destroy(context) {
      let state = currentListState(context)
      let id = parseId(context.params.id)
      if (id === undefined || id < 1) {
        flashError(context.session, 'Ungültige Kunden-ID.')
        return redirect(serviceClientsHref(state), 303)
      }

      try {
        await deleteClient(id, serviceCallOptions(context))
      } catch (error) {
        rethrowIfRequestAborted(context, error)
        flashError(context.session, serviceFailureMessage(error))
        return redirect(serviceClientsHref(state), 303)
      }

      flashSuccess(context.session, 'Kunde gelöscht.')
      return redirect(serviceClientsHref(state), 303)
    },

    // -- POST /admin/clients-service/:id/toggle-status -- Read + update via service --
    async toggleStatus(context) {
      let state = currentListState(context)
      let id = parseId(context.params.id)
      let hasDesiredStatus = context.formData.has('desired_status')
      let desiredStatus = parseDesiredClientStatus(context.formData.get('desired_status'))

      if (hasDesiredStatus && desiredStatus === undefined) {
        flashError(context.session, 'Ungültiger Status.')
        return redirect(serviceClientsHref(state), 303)
      }
      if (id === undefined || id < 1) {
        flashError(context.session, 'Ungültige Kunden-ID.')
        return redirect(serviceClientsHref(state), 303)
      }

      let current: ServiceClient
      try {
        current = await getClient(id, serviceCallOptions(context))
      } catch (error) {
        rethrowIfRequestAborted(context, error)
        flashError(context.session, serviceFailureMessage(error))
        return redirect(serviceClientsHref(state), 303)
      }

      let newStatus =
        desiredStatus ?? (clientStatusIsActive(current.status) ? 'Inactive' : 'Active')
      if (current.status !== newStatus) {
        try {
          await updateClient(
            id,
            {
              name: current.name,
              email: current.email,
              role: current.role,
              status: newStatus,
              registered: current.registered,
            },
            serviceCallOptions(context),
          )
        } catch (error) {
          rethrowIfRequestAborted(context, error)
          flashError(context.session, serviceFailureMessage(error))
          return redirect(serviceClientsHref(state), 303)
        }
      }

      flashSuccess(
        context.session,
        newStatus === 'Active' ? 'Kunde aktiviert.' : 'Kunde deaktiviert.',
      )
      return redirect(serviceClientsHref(state), 303)
    },

    // -- GET /admin/clients-service/:id/toggle-status -- Frame action-path resolver --
    async toggleStatusResolve(context) {
      return renderClientsServicePage(context, { state: currentListState(context) })
    },

    // -- POST /admin/clients-service -- Create through the Go service --
    async create(context) {
      let state = currentListState(context)
      let formData = context.formData
      let formValues = readClientFormValues(formData)
      let parsed = parseClientForm(formData)

      if (!parsed.success) {
        return renderClientsServicePage(context, {
          state,
          creating: true,
          formValues,
          fieldErrors: issuesToFieldErrors(parsed.issues),
          status: 400,
        })
      }

      let fields = parsed.value
      let input: ServiceClientInput = {
        name: fields.name,
        email: fields.email,
        role: fields.role ?? 'Viewer',
        status: fields.status ?? 'Active',
        registered: parseDate(fields.registered) ?? Date.now(),
      }

      let created: ServiceClient
      try {
        created = await createClient(input, serviceCallOptions(context))
      } catch (error) {
        rethrowIfRequestAborted(context, error)
        return renderClientsServicePage(context, {
          state,
          creating: true,
          formValues,
          formError: serviceFailureMessage(error),
          status: 502,
        })
      }

      flashSuccess(context.session, 'Kunde angelegt.')
      return redirect(serviceClientsHref(state, { editing: created.id }), 303)
    },
  },
})
