import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'

import { router } from '../../test-router.ts'
import { routes } from '../../routes.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'
import { initializeAppDatabase } from '../../db.ts'

// ---------------------------------------------------------------------------
// Client Lab grid + service filter autocomplete.
//
// These forms have no live-search debounce: selecting an option is the only
// thing that submits. The resulting GET must stay inside the admin-content
// frame, carry the input's own value as `filter`, and preserve the hidden
// sort/order/status state.
// ---------------------------------------------------------------------------

interface StubClient {
  id: number
  name: string
  email: string
  role: string
  status: string
  registered: number
}

const SERVICE_ROWS: StubClient[] = [
  {
    id: 901,
    name: 'Service Suggestion Alpha',
    email: 'service-alpha@example.com',
    role: 'Admin',
    status: 'Active',
    registered: Date.UTC(2026, 4, 1),
  },
  {
    id: 902,
    name: 'Service Suggestion Beta',
    email: 'service-beta@example.com',
    role: 'Viewer',
    status: 'Inactive',
    registered: Date.UTC(2026, 4, 2),
  },
]

async function startStubClientService(): Promise<{ url: string; close: () => Promise<void> }> {
  let server = createServer((request, response) => {
    let url = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (request.method !== 'GET' || url.pathname !== '/clients') {
      response.writeHead(404, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ error: 'not found' }))
      return
    }

    let filter = (url.searchParams.get('filter') ?? '').trim().toLowerCase()
    let status = url.searchParams.get('status') ?? ''
    let clients = SERVICE_ROWS.filter((client) => {
      if (status === 'active' && client.status !== 'Active') return false
      if (status === 'inactive' && client.status !== 'Inactive') return false
      if (!filter) return true
      return (
        client.name.toLowerCase().includes(filter) ||
        client.email.toLowerCase().includes(filter) ||
        String(client.id) === filter
      )
    })

    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(
      JSON.stringify({
        clients,
        pagination: {
          page: 1,
          page_size: 15,
          total: clients.length,
          total_pages: clients.length > 0 ? 1 : 0,
        },
      }),
    )
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  let address = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      }),
  }
}

describe('client grid: filter autocomplete', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('selects a grid suggestion with one frame GET and preserves status and sort', async (t) => {
    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')

    let server = await createTestServer((request) => router.fetch(request))
    let page = await t.serve(server)
    await page
      .context()
      .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

    let loads = 0
    page.on('load', () => {
      loads++
    })

    let filteredFrameRequests: string[] = []
    page.on('request', (request) => {
      if (request.headers()['x-remix-frame'] !== 'true') return
      let url = new URL(request.url())
      if (url.pathname !== routes.admin.clients.index.href()) return
      let filter = url.searchParams.get('filter')
      if (filter !== null) filteredFrameRequests.push(filter)
    })

    let hydrated = page.waitForResponse(
      (response) => response.url().includes('/notifications/unread-count'),
      { timeout: 15_000 },
    )
    await page.goto(routes.admin.clients.index.href() + '?status=active&sort=name&order=asc')
    await hydrated
    await page.locator('[data-clients-table]').waitFor({ timeout: 15_000 })

    let input = page.locator('form input[name="filter"][role="combobox"]')
    await input.waitFor({ timeout: 15_000 })
    await input.click()
    await input.fill('002')

    let chosen = 'User 002'
    let option = page.getByRole('option', { name: chosen, exact: true })
    await option.waitFor({ timeout: 15_000 })

    let frameGet = page.waitForResponse(
      (response) => {
        if (response.request().headers()['x-remix-frame'] !== 'true') return false
        let url = new URL(response.url())
        return (
          url.pathname === routes.admin.clients.index.href() &&
          url.searchParams.get('filter') === chosen
        )
      },
      { timeout: 15_000 },
    )
    await option.click()
    let response = await frameGet
    assert.equal(response.status(), 200, 'the filtered grid must answer with frame HTML')

    await page.waitForURL((url) => url.searchParams.get('filter') === chosen, {
      timeout: 15_000,
    })
    await page.waitForTimeout(300)

    assert.deepEqual(
      filteredFrameRequests,
      [chosen],
      'selecting a suggestion must trigger exactly one frame GET for the chosen filter',
    )
    assert.equal(loads, 1, 'filtering must not perform a document navigation')

    let state = await page.evaluate(() => {
      let form = [...document.querySelectorAll('form')].find(
        (candidate) => candidate.querySelector('input[name="filter"]') !== null,
      )
      let url = new URL(location.href)
      return {
        filter: url.searchParams.get('filter'),
        sort: url.searchParams.get('sort'),
        order: url.searchParams.get('order'),
        status: url.searchParams.get('status'),
        hiddenSort: form?.querySelector<HTMLInputElement>('input[name="sort"]')?.value ?? null,
        hiddenOrder: form?.querySelector<HTMLInputElement>('input[name="order"]')?.value ?? null,
        hiddenStatus: form?.querySelector<HTMLInputElement>('input[name="status"]')?.value ?? null,
      }
    })
    assert.deepEqual(state, {
      filter: chosen,
      sort: 'name',
      order: 'asc',
      status: 'active',
      hiddenSort: 'name',
      hiddenOrder: 'asc',
      hiddenStatus: 'active',
    })
  })

  it('selects a service-page suggestion with one frame GET and preserves status and sort', async (t) => {
    let stub = await startStubClientService()
    let previousUrl = process.env.CLIENT_SERVICE_URL
    process.env.CLIENT_SERVICE_URL = stub.url

    try {
      let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
      assert.ok(auth?.cookie, 'admin session must be created')

      let server = await createTestServer((request) => router.fetch(request))
      let page = await t.serve(server)
      await page
        .context()
        .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])

      let loads = 0
      page.on('load', () => {
        loads++
      })

      let filteredFrameRequests: string[] = []
      page.on('request', (request) => {
        if (request.headers()['x-remix-frame'] !== 'true') return
        let url = new URL(request.url())
        if (url.pathname !== routes.admin.clientsService.index.href()) return
        let filter = url.searchParams.get('filter')
        if (filter !== null) filteredFrameRequests.push(filter)
      })

      let hydrated = page.waitForResponse(
        (response) => response.url().includes('/notifications/unread-count'),
        { timeout: 15_000 },
      )
      await page.goto(
        routes.admin.clientsService.index.href() + '?status=active&sort=name&order=asc',
      )
      await hydrated
      await page.locator('[data-clients-table]').waitFor({ timeout: 15_000 })

      let input = page.locator('form input[name="filter"][role="combobox"]')
      await input.waitFor({ timeout: 15_000 })
      await input.click()
      await input.fill('Alpha')

      let chosen = 'Service Suggestion Alpha'
      let option = page.getByRole('option', { name: chosen, exact: true })
      await option.waitFor({ timeout: 15_000 })

      let frameGet = page.waitForResponse(
        (response) => {
          if (response.request().headers()['x-remix-frame'] !== 'true') return false
          let url = new URL(response.url())
          return (
            url.pathname === routes.admin.clientsService.index.href() &&
            url.searchParams.get('filter') === chosen
          )
        },
        { timeout: 15_000 },
      )
      await option.click()
      let response = await frameGet
      assert.equal(response.status(), 200, 'the filtered service page must answer with frame HTML')

      await page.waitForURL((url) => url.searchParams.get('filter') === chosen, {
        timeout: 15_000,
      })
      await page.waitForTimeout(300)

      assert.deepEqual(
        filteredFrameRequests,
        [chosen],
        'selecting a suggestion must trigger exactly one frame GET for the chosen filter',
      )
      assert.equal(loads, 1, 'filtering must not perform a document navigation')

      let state = await page.evaluate(() => {
        let form = [...document.querySelectorAll('form')].find(
          (candidate) => candidate.querySelector('input[name="filter"]') !== null,
        )
        let url = new URL(location.href)
        return {
          filter: url.searchParams.get('filter'),
          sort: url.searchParams.get('sort'),
          order: url.searchParams.get('order'),
          status: url.searchParams.get('status'),
          hiddenSort: form?.querySelector<HTMLInputElement>('input[name="sort"]')?.value ?? null,
          hiddenOrder: form?.querySelector<HTMLInputElement>('input[name="order"]')?.value ?? null,
          hiddenStatus:
            form?.querySelector<HTMLInputElement>('input[name="status"]')?.value ?? null,
        }
      })
      assert.deepEqual(state, {
        filter: chosen,
        sort: 'name',
        order: 'asc',
        status: 'active',
        hiddenSort: 'name',
        hiddenOrder: 'asc',
        hiddenStatus: 'active',
      })
    } finally {
      if (previousUrl === undefined) delete process.env.CLIENT_SERVICE_URL
      else process.env.CLIENT_SERVICE_URL = previousUrl
      await stub.close()
    }
  })
})
