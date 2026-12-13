import {
  SERVICE_CLIENT_SORT_FIELDS,
  type ServiceClientSortField,
  type ServiceClientSortOrder,
  type ServiceClientStatusFilter,
} from '../../data/clients-service.ts'
import { routes } from '../../routes.ts'
import { parsePageParam } from '../../utils/query-params.ts'
import { parseSort } from '../../utils/sort-params.ts'

export interface ServiceClientListState {
  page: number
  sort: ServiceClientSortField
  order: ServiceClientSortOrder
  filter?: string | undefined
  status?: ServiceClientStatusFilter | undefined
}

export interface ServiceClientHrefOverrides {
  page?: number | undefined
  sort?: ServiceClientSortField | undefined
  order?: ServiceClientSortOrder | undefined
  /** `null` clears the filter; omitting it preserves the current value. */
  filter?: string | null | undefined
  /** `null` clears the status tab; omitting it preserves the current value. */
  status?: ServiceClientStatusFilter | null | undefined
  editing?: number | null | undefined
  creating?: boolean | undefined
}

/** Parse the service grid's page, sort, filter and status from the request URL. */
export function parseServiceClientListState(url: URL): ServiceClientListState {
  let { column, direction } = parseSort(url, {
    allowedColumns: SERVICE_CLIENT_SORT_FIELDS,
    defaultColumn: 'registered',
    defaultDirection: 'desc',
  })
  let rawStatus = url.searchParams.get('status')

  return {
    page: parsePageParam(url.searchParams.get('page')),
    sort: column as ServiceClientSortField,
    order: direction as ServiceClientSortOrder,
    filter: url.searchParams.get('filter') || undefined,
    status: rawStatus === 'active' || rawStatus === 'inactive' ? rawStatus : undefined,
  }
}

/** Build the query string for the service page and its frame action paths. */
export function serviceClientListQuery(
  state: ServiceClientListState,
  overrides: ServiceClientHrefOverrides = {},
): string {
  let page = overrides.page ?? state.page
  let sort = overrides.sort ?? state.sort
  let order = overrides.order ?? state.order
  let filter = overrides.filter === undefined ? state.filter : (overrides.filter ?? undefined)
  let status = overrides.status === undefined ? state.status : (overrides.status ?? undefined)

  let params = new URLSearchParams()
  if (page > 1) params.set('page', String(page))
  params.set('sort', sort)
  params.set('order', order)
  if (filter) params.set('filter', filter)
  if (status) params.set('status', status)
  if (overrides.creating) params.set('creating', 'true')
  if (overrides.editing !== undefined && overrides.editing !== null && overrides.editing > 0) {
    params.set('editing', String(overrides.editing))
  }
  return params.toString()
}

export function serviceClientsHref(
  state: ServiceClientListState,
  overrides: ServiceClientHrefOverrides = {},
): string {
  let query = serviceClientListQuery(state, overrides)
  return routes.admin.clientsService.index.href() + (query ? '?' + query : '')
}

/** Append the current grid state to a service mutation route. */
export function serviceClientActionHref(
  path: string,
  state: ServiceClientListState,
  overrides: ServiceClientHrefOverrides = {},
): string {
  let query = serviceClientListQuery(state, overrides)
  return path + (query ? '?' + query : '')
}
