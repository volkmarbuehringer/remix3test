import { envString } from '../config.ts'

/**
 * HTTP adapter for the Go clients service used by `/admin/clients-service`.
 *
 * This module is intentionally separate from the direct-database client
 * controller: the alternative route must prove that pagination, reads and
 * writes can all be delegated to the service without touching `app/data/schema`.
 */

const DEFAULT_BASE_URL = 'http://localhost:8080'
const REQUEST_TIMEOUT_MS = 5_000

export interface ServiceClient {
  id: number
  name: string
  email: string
  role: string
  status: string
  registered: number
}

export const SERVICE_CLIENT_SORT_FIELDS = [
  'id',
  'name',
  'email',
  'role',
  'status',
  'registered',
] as const

export type ServiceClientSortField = (typeof SERVICE_CLIENT_SORT_FIELDS)[number]
export type ServiceClientSortOrder = 'asc' | 'desc'
export type ServiceClientStatusFilter = 'active' | 'inactive'

export interface ServiceClientsPage {
  clients: ServiceClient[]
  pagination: {
    page: number
    page_size: number
    total: number
    total_pages: number
  }
  sort?: { field: string; order: string } | undefined
  filters?: { filter?: string | undefined; status?: string | undefined } | undefined
}

export interface ServiceClientInput {
  name: string
  email: string
  role: string
  status: string
  registered: number
}

export class ClientsServiceError extends Error {
  readonly status: number
  readonly details?: unknown

  constructor(message: string, status: number, details?: unknown) {
    super(message)
    this.name = 'ClientsServiceError'
    this.status = status
    this.details = details
  }
}

/** Per-call cancellation hook; combines with the service's own timeout. */
export interface ClientsServiceRequestOptions {
  signal?: AbortSignal | undefined
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return
  throw signal.reason ?? new DOMException('The operation was aborted', 'AbortError')
}

function serviceBaseUrl(): string {
  return (envString('CLIENT_SERVICE_URL') ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseFiniteNumber(value: unknown, field: string): number {
  let number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof number !== 'number' || !Number.isFinite(number)) {
    throw new ClientsServiceError(`Client service returned an invalid ${field}.`, 502)
  }
  return number
}

function parseClient(value: unknown): ServiceClient {
  if (!isRecord(value)) {
    throw new ClientsServiceError('Client service returned an invalid client.', 502)
  }

  if (
    typeof value.name !== 'string' ||
    typeof value.email !== 'string' ||
    typeof value.role !== 'string' ||
    typeof value.status !== 'string'
  ) {
    throw new ClientsServiceError('Client service returned an invalid client.', 502)
  }

  return {
    id: parseFiniteNumber(value.id, 'client id'),
    name: value.name,
    email: value.email,
    role: value.role,
    status: value.status,
    registered: parseFiniteNumber(value.registered, 'registered timestamp'),
  }
}

function parseClientsPage(value: unknown): ServiceClientsPage {
  if (!isRecord(value) || !Array.isArray(value.clients) || !isRecord(value.pagination)) {
    throw new ClientsServiceError('Client service returned an invalid clients response.', 502)
  }

  let pagination = value.pagination
  return {
    clients: value.clients.map(parseClient),
    pagination: {
      page: parseFiniteNumber(pagination.page, 'pagination page'),
      page_size: parseFiniteNumber(pagination.page_size, 'pagination page_size'),
      total: parseFiniteNumber(pagination.total, 'pagination total'),
      total_pages: parseFiniteNumber(pagination.total_pages, 'pagination total_pages'),
    },
  }
}

async function request(
  path: string,
  init: RequestInit = {},
  options?: ClientsServiceRequestOptions,
): Promise<Response> {
  let url = serviceBaseUrl() + path
  let callerSignal = options?.signal
  let timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  let signal = callerSignal ? AbortSignal.any([timeout, callerSignal]) : timeout
  let response: Response

  try {
    response = await fetch(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init.headers ?? {}),
      },
      signal,
    })
  } catch (error) {
    throwIfAborted(callerSignal)
    throw new ClientsServiceError('Client service is unavailable.', 502, error)
  }

  if (!response.ok) {
    let detail = await response.text().catch(() => '')
    throwIfAborted(callerSignal)
    throw new ClientsServiceError(
      detail.trim() || `Client service responded with ${response.status}.`,
      response.status,
    )
  }

  throwIfAborted(callerSignal)
  return response
}

async function readJson(response: Response, signal: AbortSignal | undefined): Promise<unknown> {
  try {
    return await response.json()
  } catch (error) {
    throwIfAborted(signal)
    throw new ClientsServiceError('Client service returned invalid JSON.', 502, error)
  }
}

export async function listClients(
  options: {
    page: number
    pageSize: number
    sort: ServiceClientSortField
    order: ServiceClientSortOrder
    filter?: string | undefined
    status?: ServiceClientStatusFilter | undefined
  },
  requestOptions?: ClientsServiceRequestOptions,
): Promise<ServiceClientsPage> {
  let params = new URLSearchParams({
    page: String(options.page),
    page_size: String(options.pageSize),
    sort: options.sort,
    order: options.order,
  })
  if (options.filter) params.set('filter', options.filter)
  if (options.status) params.set('status', options.status)

  let response = await request('/clients?' + params.toString(), {}, requestOptions)
  let body = await readJson(response, requestOptions?.signal)
  return parseClientsPage(body)
}

export async function getClient(
  id: number,
  requestOptions?: ClientsServiceRequestOptions,
): Promise<ServiceClient> {
  let response = await request(`/clients/${encodeURIComponent(String(id))}`, {}, requestOptions)
  let body = await readJson(response, requestOptions?.signal)
  return parseClient(body)
}

export async function createClient(
  input: ServiceClientInput,
  requestOptions?: ClientsServiceRequestOptions,
): Promise<ServiceClient> {
  let response = await request(
    '/clients',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    requestOptions,
  )
  let body = await readJson(response, requestOptions?.signal)
  return parseClient(body)
}

export async function updateClient(
  id: number,
  input: ServiceClientInput,
  requestOptions?: ClientsServiceRequestOptions,
): Promise<void> {
  await request(
    `/clients/${encodeURIComponent(String(id))}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    requestOptions,
  )
}

export async function deleteClient(
  id: number,
  requestOptions?: ClientsServiceRequestOptions,
): Promise<void> {
  await request(`/clients/${encodeURIComponent(String(id))}`, { method: 'DELETE' }, requestOptions)
}
