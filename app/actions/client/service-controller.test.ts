import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

import * as assert from 'remix/assert'
import { after, before, describe, it } from 'remix/test'

import { initializeAppDatabase } from '../../db.ts'
import { router } from '../../test-router.ts'
import { createAuthCookieWithCsrf } from '../../../test/utils.ts'
import { readSessionId, sessionStorage } from '../../middleware/session.ts'

const BASE = 'https://remix.run'
const CLIENTS_SERVICE_PATH = '/admin/clients-service'

interface StubClient {
  id: number
  name: string
  email: string
  role: string
  status: string
  registered: number
}

interface CapturedRequest {
  method: string
  pathname: string
  search: URLSearchParams
  body?: unknown
}

let serviceServer: ReturnType<typeof createServer>
let previousServiceUrl: string | undefined
let authCookie: string | null
let csrfToken: string | null
let clients: StubClient[] = []
let nextId = 5000
let requests: CapturedRequest[] = []
let holdNextListRequest = false
let failNextCreate = false
let onListRequestStarted: (() => void) | undefined
let onListRequestAborted: (() => void) | undefined

function resetClients() {
  clients = Array.from({ length: 42 }, (_, index) => {
    let id = index + 1
    return {
      id,
      name: `Service User ${String(id).padStart(3, '0')}`,
      email: `service-user-${id}@example.com`,
      role: id % 3 === 0 ? 'Admin' : 'Viewer',
      status: id % 4 === 0 ? 'Inactive' : 'Active',
      registered: Date.UTC(2026, 0, 1) + index * 86_400_000,
    }
  })
  nextId = 5000
  requests = []
  holdNextListRequest = false
  failNextCreate = false
  onListRequestStarted = undefined
  onListRequestAborted = undefined
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  let chunks: Buffer[] = []
  for await (let chunk of request) chunks.push(Buffer.from(chunk))
  let raw = Buffer.concat(chunks).toString('utf8')
  return raw ? JSON.parse(raw) : undefined
}

function sendJson(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json' })
  response.end(status === 204 ? undefined : JSON.stringify(body))
}

function clientSortValue(client: StubClient, field: string): string | number {
  switch (field) {
    case 'name':
      return client.name
    case 'email':
      return client.email
    case 'role':
      return client.role
    case 'status':
      return client.status
    case 'registered':
      return client.registered
    case 'id':
    default:
      return client.id
  }
}

function routeServiceRequest(request: IncomingMessage, response: ServerResponse) {
  void (async () => {
    let url = new URL(request.url ?? '/', 'http://127.0.0.1')
    let captured: CapturedRequest = {
      method: request.method ?? 'GET',
      pathname: url.pathname,
      search: url.searchParams,
    }
    requests.push(captured)

    if (request.method === 'GET' && url.pathname === '/clients') {
      if (holdNextListRequest) {
        holdNextListRequest = false
        onListRequestStarted?.()
        let notifyAborted = () => {
          if (response.writableEnded) return
          onListRequestAborted?.()
        }
        request.once('aborted', notifyAborted)
        response.once('close', notifyAborted)
        return
      }
      let page = Math.max(1, Number(url.searchParams.get('page') ?? '1'))
      let pageSize = Math.max(1, Number(url.searchParams.get('page_size') ?? '20'))
      let sort = url.searchParams.get('sort') ?? 'id'
      let order = url.searchParams.get('order') === 'desc' ? 'desc' : 'asc'
      let filter = (url.searchParams.get('filter') ?? '').trim().toLowerCase()
      let status = url.searchParams.get('status') ?? ''

      let filtered = clients.filter((client) => {
        if (status === 'active' && client.status !== 'Active') return false
        if (status === 'inactive' && client.status !== 'Inactive') return false
        if (!filter) return true
        return (
          client.name.toLowerCase().includes(filter) ||
          client.email.toLowerCase().includes(filter) ||
          String(client.id) === filter
        )
      })

      filtered.sort((left, right) => {
        let leftValue = clientSortValue(left, sort)
        let rightValue = clientSortValue(right, sort)
        let compared = leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0
        if (compared === 0) compared = left.id - right.id
        return order === 'desc' ? -compared : compared
      })

      let total = filtered.length
      let totalPages = total === 0 ? 0 : Math.ceil(total / pageSize)
      let start = (page - 1) * pageSize
      sendJson(response, 200, {
        clients: filtered.slice(start, start + pageSize),
        pagination: { page, page_size: pageSize, total, total_pages: totalPages },
        sort: { field: sort, order },
        filters: {
          ...(filter ? { filter } : {}),
          ...(status ? { status } : {}),
        },
      })
      return
    }

    if (request.method === 'POST' && url.pathname === '/clients') {
      captured.body = await readJsonBody(request)
      if (failNextCreate) {
        failNextCreate = false
        sendJson(response, 502, { error: 'creation failed' })
        return
      }
      let input = captured.body as Omit<StubClient, 'id'>
      let created = { id: nextId++, ...input }
      clients.push(created)
      sendJson(response, 201, created)
      return
    }

    let match = /^\/clients\/(\d+)$/.exec(url.pathname)
    if (match) {
      let id = Number(match[1])
      let index = clients.findIndex((client) => client.id === id)
      if (index === -1) {
        sendJson(response, 404, { error: 'client not found' })
        return
      }

      if (request.method === 'GET') {
        sendJson(response, 200, clients[index])
        return
      }

      if (request.method === 'PUT') {
        captured.body = await readJsonBody(request)
        clients[index] = { id, ...(captured.body as Omit<StubClient, 'id'>) }
        sendJson(response, 200, clients[index])
        return
      }

      if (request.method === 'DELETE') {
        clients.splice(index, 1)
        sendJson(response, 204, undefined)
        return
      }
    }

    sendJson(response, 404, { error: 'not found' })
  })().catch((error) => {
    sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) })
  })
}

describe('Service-backed client lab controller', () => {
  before(async () => {
    await initializeAppDatabase()
    let result = await createAuthCookieWithCsrf()
    authCookie = result?.cookie ?? null
    csrfToken = result?.csrfToken ?? null
    assert.ok(authCookie, 'login should set a session cookie for tests')

    previousServiceUrl = process.env.CLIENT_SERVICE_URL
    await new Promise<void>((resolve) => {
      serviceServer = createServer(routeServiceRequest)
      serviceServer.listen(0, '127.0.0.1', () => {
        let address = serviceServer.address() as AddressInfo
        process.env.CLIENT_SERVICE_URL = `http://127.0.0.1:${address.port}`
        resolve()
      })
    })
  })

  after(async () => {
    if (previousServiceUrl === undefined) delete process.env.CLIENT_SERVICE_URL
    else process.env.CLIENT_SERVICE_URL = previousServiceUrl
    await new Promise<void>((resolve, reject) => {
      serviceServer.close((error) => (error ? reject(error) : resolve()))
    })
  })

  function authHeaders(): Record<string, string> {
    return authCookie ? { Cookie: authCookie } : {}
  }

  it('renders a page returned by the Go service and delegates pagination to it', async () => {
    resetClients()

    let response = await router.fetch(`${BASE}${CLIENTS_SERVICE_PATH}?page=2&sort=id&order=asc`, {
      headers: authHeaders(),
    })

    assert.equal(response.status, 200)
    let html = await response.text()
    assert.ok(html.includes('Client-Test (Service)'), 'renders the service-backed client page')
    assert.ok(html.includes('Service User 016'), 'renders the second service page')
    assert.ok(!html.includes('Service User 001'), 'does not render page-one rows')
    assert.ok(html.includes('Zeige 16–30 von 42'), 'ranges come from the service page data')
    assert.ok(html.includes('Seite 2 von 3'), 'page count comes from service pagination')

    let listRequest = requests.find(
      (request) => request.method === 'GET' && request.pathname === '/clients',
    )
    assert.ok(listRequest, 'the page should fetch /clients from the Go service')
    assert.equal(listRequest.search.get('page'), '2')
    assert.equal(listRequest.search.get('page_size'), '15')
    assert.equal(listRequest.search.get('sort'), 'id')
    assert.equal(listRequest.search.get('order'), 'asc')
  })

  it('wires the filter field to visible service name, email and id suggestions', async () => {
    resetClients()

    let response = await router.fetch(`${BASE}${CLIENTS_SERVICE_PATH}`, {
      headers: authHeaders(),
    })
    assert.equal(response.status, 200)
    let html = await response.text()
    let filterInput = html.match(/<input[^>]*name="filter"[^>]*>/)?.[0] ?? ''

    assert.ok(
      filterInput.includes('role="combobox"'),
      'the service filter must be the autocomplete combobox',
    )
    assert.ok(
      filterInput.includes('aria-autocomplete="list"'),
      'the service filter must announce list-style autocomplete',
    )
    assert.ok(
      html.includes('filter-autocomplete.browser'),
      'the page must hydrate the shared filter autocomplete entry',
    )
    assert.ok(
      /"suggestions":\[[^\]]*"Service User 042"/.test(html),
      'a visible service name must reach the serialized suggestions',
    )
    assert.ok(
      /"suggestions":\[[^\]]*"service-user-42@example\.com"/.test(html),
      'a visible service email must reach the serialized suggestions',
    )
    assert.ok(
      /"suggestions":\[[^\]]*"42"/.test(html),
      'a visible service id must reach the serialized suggestions as a string',
    )
  })

  it('defaults to newest registrations and forwards the default sort to the service', async () => {
    resetClients()

    let response = await router.fetch(`${BASE}${CLIENTS_SERVICE_PATH}`, {
      headers: authHeaders(),
    })

    assert.equal(response.status, 200)
    let html = await response.text()
    assert.ok(html.includes('aria-sort="descending"'), 'registered desc is the default sort')
    assert.ok(html.includes('Service User 042'), 'the newest service row renders first')

    let listRequest = requests.find(
      (request) => request.method === 'GET' && request.pathname === '/clients',
    )
    assert.ok(listRequest, 'the page should fetch /clients from the Go service')
    assert.equal(listRequest.search.get('sort'), 'registered')
    assert.equal(listRequest.search.get('order'), 'desc')
  })

  it('focuses the grid and localizes status options while the create panel is open', async () => {
    resetClients()

    let listResponse = await router.fetch(`${BASE}${CLIENTS_SERVICE_PATH}`, {
      headers: authHeaders(),
    })
    let listHtml = await listResponse.text()
    assert.equal(listResponse.status, 200)
    assert.ok(listHtml.includes('data-label="ID"'), 'list mode keeps the ID column')
    assert.ok(
      listHtml.includes('data-label="Registriert"'),
      'list mode keeps the registration column',
    )

    let createResponse = await router.fetch(`${BASE}${CLIENTS_SERVICE_PATH}?creating=true`, {
      headers: authHeaders(),
    })
    let createHtml = await createResponse.text()
    assert.equal(createResponse.status, 200)
    assert.ok(createHtml.includes('Neuer Kunde'), 'the create panel renders')
    assert.ok(!createHtml.includes('data-label="ID"'), 'focused mode drops the ID column')
    assert.ok(
      !createHtml.includes('data-label="Registriert"'),
      'focused mode drops the registration column',
    )
    assert.ok(createHtml.includes('data-label="Name"'), 'focused mode keeps the name column')
    assert.ok(
      /<option value="Active"[^>]*>Aktiv<\/option>/.test(createHtml),
      'status options use the German active label',
    )
    assert.ok(
      /<option value="Inactive"[^>]*>Inaktiv<\/option>/.test(createHtml),
      'status options use the German inactive label',
    )
  })

  it('passes filter, status and sort to the service and renders only its result', async () => {
    resetClients()

    let response = await router.fetch(
      `${BASE}${CLIENTS_SERVICE_PATH}?page=1&sort=name&order=desc&filter=004&status=inactive`,
      { headers: authHeaders() },
    )

    assert.equal(response.status, 200)
    let html = await response.text()
    assert.ok(html.includes('Service User 004'), 'renders the matching inactive client')
    assert.ok(!html.includes('Service User 005'), 'excludes rows rejected by the service filter')
    assert.ok(html.includes('Zeige 1–1 von 1'), 'uses the filtered service pagination total')
    assert.ok(html.includes('aria-sort="descending"'), 'marks the active descending sort')
    assert.ok(html.includes('value="004"'), 'keeps the filter in the search input')

    let listRequest = requests.find(
      (request) => request.method === 'GET' && request.pathname === '/clients',
    )
    assert.ok(listRequest, 'the page should fetch /clients from the Go service')
    assert.equal(listRequest.search.get('sort'), 'name')
    assert.equal(listRequest.search.get('order'), 'desc')
    assert.equal(listRequest.search.get('filter'), '004')
    assert.equal(listRequest.search.get('status'), 'inactive')
  })

  it('preserves sort, filter and status in sort and pagination links', async () => {
    resetClients()

    let response = await router.fetch(
      `${BASE}${CLIENTS_SERVICE_PATH}?page=2&sort=name&order=asc&filter=Service&status=active`,
      { headers: authHeaders() },
    )

    assert.equal(response.status, 200)
    let html = await response.text()
    assert.ok(
      html.includes(
        'href="/admin/clients-service?sort=name&amp;order=desc&amp;filter=Service&amp;status=active"',
      ),
      'sorting by name toggles order, preserves filters, and resets the page',
    )
    assert.ok(
      html.includes(
        'href="/admin/clients-service?sort=name&amp;order=asc&amp;filter=Service&amp;status=inactive"',
      ),
      'the status tab preserves sort/filter and resets the page',
    )
    assert.ok(
      html.includes(
        'href="/admin/clients-service?page=3&amp;sort=name&amp;order=asc&amp;filter=Service&amp;status=active"',
      ),
      'pagination preserves the active sort and filters',
    )
  })

  it('creates a client through the service and redirects to its edit panel', async () => {
    resetClients()
    let body = new URLSearchParams({
      name: 'Service Created',
      email: 'service-created@example.com',
      role: 'Editor',
      status: 'Active',
      registered: '2026-05-01',
      _csrf: csrfToken!,
    })

    let response = await router.fetch(`${BASE}${CLIENTS_SERVICE_PATH}`, {
      method: 'POST',
      body,
      redirect: 'manual',
      headers: authHeaders(),
    })

    assert.equal(response.status, 303)
    let location = response.headers.get('Location') ?? ''
    assert.equal(location, '/admin/clients-service?sort=registered&order=desc&editing=5000')
    assert.equal(requests.filter((request) => request.method === 'POST').length, 1)
    let created = clients.find((client) => client.id === 5000)
    assert.ok(created, 'the service should receive the new client')
    assert.equal(created.name, 'Service Created')
    assert.equal(created.role, 'Editor')

    let follow = await router.fetch(`${BASE}${location}`, { headers: authHeaders() })
    assert.equal(follow.status, 200)
    let html = await follow.text()
    assert.ok(html.includes('Kunde angelegt.'), 'shows the create success flash')
    assert.ok(html.includes('Kunde bearbeiten'), 'opens the service-backed edit panel')
  })

  it('updates a client through the service with a page-preserving action URL', async () => {
    resetClients()
    let body = new URLSearchParams({
      _method: 'PUT',
      name: 'Service Updated',
      email: 'service-updated@example.com',
      role: 'Admin',
      status: 'Inactive',
      registered: '2026-06-01',
      _csrf: csrfToken!,
    })

    let response = await router.fetch(
      `${BASE}${CLIENTS_SERVICE_PATH}/16?page=2&sort=name&order=asc&filter=Service&status=active`,
      {
        method: 'POST',
        body,
        redirect: 'manual',
        headers: authHeaders(),
      },
    )

    assert.equal(response.status, 303)
    assert.equal(
      response.headers.get('Location'),
      '/admin/clients-service?page=2&sort=name&order=asc&filter=Service&status=active&editing=16',
    )

    let updateRequest = requests.find(
      (request) => request.method === 'PUT' && request.pathname === '/clients/16',
    )
    assert.ok(updateRequest, 'the update should be sent to the service')
    assert.deepEqual(updateRequest.body, {
      name: 'Service Updated',
      email: 'service-updated@example.com',
      role: 'Admin',
      status: 'Inactive',
      registered: Date.parse('2026-06-01'),
    })
    assert.equal(clients.find((client) => client.id === 16)?.name, 'Service Updated')
  })

  it('re-renders an invalid update at 400 with preserved values and reuses the loaded row', async () => {
    resetClients()
    let body = new URLSearchParams({
      _method: 'PUT',
      name: 'short',
      email: 'not-an-email',
      role: 'Admin',
      status: 'Inactive',
      registered: '2026-06-01',
      _csrf: csrfToken!,
    })

    let response = await router.fetch(`${BASE}${CLIENTS_SERVICE_PATH}/16`, {
      method: 'POST',
      body,
      redirect: 'manual',
      headers: authHeaders(),
    })

    assert.equal(response.status, 400, 'validation failure must re-render at 400')
    let html = await response.text()
    assert.ok(html.includes('Kunde bearbeiten'), 'the edit panel stays open')
    assert.ok(html.includes('value="short"'), 'submitted name is preserved')
    assert.ok(html.includes('value="not-an-email"'), 'submitted email is preserved')
    assert.ok(html.includes('aria-invalid="true"'), 'the rejected controls are marked')
    assert.ok(
      html.includes('Der Name muss mindestens 8 Zeichen enthalten.'),
      'localized name error is shown',
    )
    assert.ok(
      html.includes('Bitte eine gültige E-Mail-Adresse eingeben.'),
      'localized email error is shown',
    )
    assert.equal(
      requests.filter((request) => request.method === 'PUT').length,
      0,
      'an invalid update must not reach the service',
    )
    assert.equal(
      requests.filter((request) => request.method === 'GET' && request.pathname === '/clients/16')
        .length,
      1,
      'the validation re-render reuses the row loaded before parsing',
    )
  })

  it('PRGs a missing row before parsing even when the update body is invalid', async () => {
    resetClients()
    let body = new URLSearchParams({
      _method: 'PUT',
      name: 'short',
      email: 'not-an-email',
      _csrf: csrfToken!,
    })

    let response = await router.fetch(`${BASE}${CLIENTS_SERVICE_PATH}/99999`, {
      method: 'POST',
      body,
      redirect: 'manual',
      headers: authHeaders(),
    })

    assert.equal(response.status, 303, 'a missing row must not look like a validation error')
    assert.equal(
      response.headers.get('Location'),
      '/admin/clients-service?sort=registered&order=desc',
    )
    assert.equal(requests.filter((request) => request.method === 'PUT').length, 0)
    let rawSid = await readSessionId(authCookie!)
    let session = await sessionStorage.read(rawSid)
    assert.equal(session.get('error'), 'Kunde nicht gefunden.')
  })

  it('deletes a client through the service', async () => {
    resetClients()

    let response = await router.fetch(`${BASE}${CLIENTS_SERVICE_PATH}/17?page=2`, {
      method: 'POST',
      body: new URLSearchParams({ _method: 'DELETE', _csrf: csrfToken! }),
      redirect: 'manual',
      headers: authHeaders(),
    })

    assert.equal(response.status, 303)
    assert.ok(
      requests.some((request) => request.method === 'DELETE' && request.pathname === '/clients/17'),
      'the delete should be sent to the service',
    )
    assert.equal(
      clients.some((client) => client.id === 17),
      false,
    )
  })

  it('renders a content-only admin fragment for frame requests', async () => {
    resetClients()
    let headers = {
      ...authHeaders(),
      'X-Remix-Frame': 'true',
      'X-Remix-Target': 'admin-content',
    }

    let index = await router.fetch(`${BASE}${CLIENTS_SERVICE_PATH}`, { headers })
    assert.equal(index.status, 200)
    let html = await index.text()
    assert.doesNotMatch(html, /<html[\s>]/i, 'the list frame must not include a document shell')
    assert.ok(html.includes('Client-Test (Service)'))
    assert.ok(html.includes('data-rmx-target="admin-content"'))

    let show = await router.fetch(`${BASE}${CLIENTS_SERVICE_PATH}/16?sort=id&order=asc`, {
      headers,
    })
    assert.equal(show.status, 200)
    let showHtml = await show.text()
    assert.doesNotMatch(showHtml, /<html[\s>]/i, 'the action-path resolver must stay a fragment')
    assert.ok(showHtml.includes('Kunde bearbeiten'), 'PUT/DELETE action-path GET opens the panel')
  })

  it('forwards a request abort to the upstream service call', async () => {
    resetClients()
    let started = Promise.withResolvers<void>()
    let aborted = Promise.withResolvers<void>()
    holdNextListRequest = true
    onListRequestStarted = () => started.resolve()
    onListRequestAborted = () => aborted.resolve()

    let controller = new AbortController()
    let reason = new Error('client disconnected')
    let pending = router.fetch(`${BASE}${CLIENTS_SERVICE_PATH}`, {
      headers: authHeaders(),
      signal: controller.signal,
    })
    await started.promise
    controller.abort(reason)

    let outcome = await Promise.race([
      pending.then(
        () => ({ status: 'resolved' as const, error: undefined }),
        (error: unknown) => ({ status: 'rejected' as const, error }),
      ),
      new Promise<{ status: 'timeout'; error: undefined }>((resolve) => {
        setTimeout(() => resolve({ status: 'timeout', error: undefined }), 2_000)
      }),
    ])
    if (outcome.status === 'timeout') {
      serviceServer.closeAllConnections()
      assert.fail('the aborted request should settle without waiting for the service timeout')
    }
    assert.equal(outcome.status, 'rejected')
    assert.match(String(outcome.error), /client disconnected/)

    let upstreamAborted = await Promise.race([
      aborted.promise.then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1_000)),
    ])
    assert.equal(upstreamAborted, true, 'the upstream HTTP request must be aborted')
  })

  it('renders a frame service failure at 200 so the inline error renders instead of the reload card', async () => {
    resetClients()
    delete process.env.CLIENT_SERVICE_URL
    process.env.CLIENT_SERVICE_URL = 'http://127.0.0.1:1'

    try {
      let response = await router.fetch(`${BASE}${CLIENTS_SERVICE_PATH}`, {
        headers: {
          ...authHeaders(),
          'X-Remix-Frame': 'true',
          'X-Remix-Target': 'admin-content',
        },
      })
      assert.equal(
        response.status,
        200,
        '5xx frame responses are replaced by the generic reload card in the browser',
      )
      let html = await response.text()
      assert.doesNotMatch(html, /<html[\s>]/i, 'the frame failure stays a content fragment')
      assert.ok(html.includes('Client-Test (Service)'), 'keeps the service-backed page')
      assert.ok(html.includes('Der Client-Service ist derzeit nicht erreichbar.'))
      assert.ok(!html.includes('Reload required'), 'must not render the generic frame crash card')
    } finally {
      let address = serviceServer.address() as AddressInfo
      process.env.CLIENT_SERVICE_URL = `http://127.0.0.1:${address.port}`
    }
  })

  it('keeps a service write failure inline in a frame create form', async () => {
    resetClients()
    failNextCreate = true

    let body = new URLSearchParams({
      name: 'Service Created',
      email: 'service-created@example.com',
      role: 'Editor',
      status: 'Active',
      registered: '2026-05-01',
      _csrf: csrfToken!,
    })
    let response = await router.fetch(`${BASE}${CLIENTS_SERVICE_PATH}`, {
      method: 'POST',
      body,
      headers: {
        ...authHeaders(),
        'X-Remix-Frame': 'true',
        'X-Remix-Target': 'admin-content',
      },
    })

    assert.equal(
      response.status,
      200,
      'a rendered form error inside a frame must not be classified as a 5xx crash',
    )
    let html = await response.text()
    assert.doesNotMatch(html, /<html[\s>]/i)
    assert.ok(html.includes('Neuer Kunde'), 'keeps the create panel')
    assert.ok(html.includes('Der Client-Service ist derzeit nicht erreichbar.'))
  })

  it('renders a service failure without falling back to the database', async () => {
    resetClients()
    delete process.env.CLIENT_SERVICE_URL
    process.env.CLIENT_SERVICE_URL = 'http://127.0.0.1:1'

    try {
      let response = await router.fetch(`${BASE}${CLIENTS_SERVICE_PATH}`, {
        headers: authHeaders(),
      })
      assert.equal(response.status, 502)
      let html = await response.text()
      assert.ok(html.includes('Der Client-Service ist derzeit nicht erreichbar.'))
      assert.ok(html.includes('Client-Test (Service)'), 'keeps the admin page shell')
    } finally {
      let address = serviceServer.address() as AddressInfo
      process.env.CLIENT_SERVICE_URL = `http://127.0.0.1:${address.port}`
    }
  })
})
