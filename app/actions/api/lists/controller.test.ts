import { describe, it, before, after } from 'remix/test'
import * as assert from 'remix/assert'

import { router } from '../../../test-router.ts'
import { initializeAppDatabase } from '../../../db.ts'
import { pool } from '../../../../test/pool.ts'
import { hashToken } from '../../../utils/api-token.ts'

const BASE = 'https://remix.run'
const API_URL = `${BASE}/api/lists`

describe('API Lists controller', () => {
  let authToken: string

  before(async () => {
    await initializeAppDatabase()

    let loginResponse = await router.fetch(`${BASE}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@newapp.com',
        password: process.env.SEED_ADMIN_PASSWORD!,
      }),
    })
    assert.equal(loginResponse.status, 200, 'login must succeed for per-user token tests')
    let body = await loginResponse.json()
    authToken = body.token
  })

  after(async () => {
    await pool.query(`DELETE FROM api_tokens WHERE token_hash = $1`, [hashToken(authToken)])
  })

  it('returns 401 when Authorization header is missing', async () => {
    let response = await router.fetch(API_URL)
    assert.equal(response.status, 401)
  })

  it('returns 401 for invalid token', async () => {
    let response = await router.fetch(API_URL, {
      headers: { Authorization: 'Bearer wrong-token' },
    })
    assert.equal(response.status, 401)
  })

  it('returns 401 for non-Bearer scheme', async () => {
    let response = await router.fetch(API_URL, {
      headers: { Authorization: 'Basic dXNlcjpwYXNz' },
    })
    assert.equal(response.status, 401)
  })

  // -----------------------------------------------------------------------
  // GET /api/lists — list all (using per-user token)
  // -----------------------------------------------------------------------

  it('GET /api/lists returns paginated list', async () => {
    let response = await router.fetch(API_URL, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
    assert.equal(response.status, 200)
    let body = await response.json()
    assert.ok(Array.isArray(body.data), 'should have data array')
    assert.equal(typeof body.hasMore, 'boolean', 'should have hasMore')
    assert.equal(typeof body.offset, 'number', 'should have offset')
  })

  it('GET /api/lists respects offset and limit', async () => {
    let response = await router.fetch(`${API_URL}?offset=0&limit=2`, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
    assert.equal(response.status, 200)
    let body = await response.json()
    assert.ok(body.data.length <= 2, 'should respect limit')
  })

  it('GET /api/lists ignores fractional or unsafe limits instead of 500ing', async () => {
    for (let limit of ['1.5', '1e30', '-1']) {
      let response = await router.fetch(`${API_URL}?limit=${limit}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      })
      assert.equal(response.status, 200, `limit=${limit} must parse instead of 500ing`)
    }
  })

  // -----------------------------------------------------------------------
  // POST /api/lists — create
  // -----------------------------------------------------------------------

  let createdId: number | null = null

  it('POST /api/lists creates a list', async () => {
    let response = await router.fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        description: 'API test list',
        items: [{ id: '1', label: 'Item A' }],
      }),
    })
    assert.equal(response.status, 201)
    let body = await response.json()
    assert.ok(typeof body.id === 'number', 'should return numeric id')
    assert.equal(body.description, 'API test list')
    assert.equal(response.headers.get('Location'), `/api/lists/${body.id}`)
    assert.match(response.headers.get('ETag') ?? '', /^\d+$/)
    createdId = body.id
  })

  it('POST /api/lists without description returns 400', async () => {
    let response = await router.fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ items: [{ id: '1', label: 'Item' }] }),
    })
    assert.equal(response.status, 400)
    let body = await response.json()
    assert.ok(body.error)
  })

  it('POST /api/lists with empty items returns 400', async () => {
    let response = await router.fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ description: 'Test', items: [] }),
    })
    assert.equal(response.status, 400)
    let body = await response.json()
    assert.ok(body.error)
  })

  // -----------------------------------------------------------------------
  // GET /api/lists/:id — show
  // -----------------------------------------------------------------------

  it('GET /api/lists/:id returns a single list', async () => {
    assert.ok(createdId !== null, 'a list must have been created')
    let response = await router.fetch(`${API_URL}/${createdId}`, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
    assert.equal(response.status, 200)
    let body = await response.json()
    assert.equal(body.id, createdId)
    assert.equal(body.description, 'API test list')
    assert.ok(Array.isArray(body.items))
    assert.equal(response.headers.get('ETag'), String(body.updated_at))
  })

  it('GET /api/lists/9999999 returns 404', async () => {
    let response = await router.fetch(`${API_URL}/9999999`, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
    assert.equal(response.status, 404)
  })

  // -----------------------------------------------------------------------
  // PUT /api/lists/:id — update
  // -----------------------------------------------------------------------

  it('PUT /api/lists/:id updates a list', async () => {
    assert.ok(createdId !== null, 'a list must have been created')
    let response = await router.fetch(`${API_URL}/${createdId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        description: 'Updated API list',
        items: [
          { id: '1', label: 'Updated Item A' },
          { id: '2', label: 'Item B' },
        ],
      }),
    })
    assert.equal(response.status, 200)
    let body = await response.json()
    assert.equal(body.id, createdId)
    assert.equal(body.description, 'Updated API list')
    assert.match(response.headers.get('ETag') ?? '', /^\d+$/)
  })

  it('PUT /api/lists/:id honors If-Match and rejects a stale precondition with 409', async () => {
    assert.ok(createdId !== null, 'a list must have been created')
    let current = await router.fetch(`${API_URL}/${createdId}`, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
    assert.equal(current.status, 200)
    let currentBody = await current.json()
    let currentUpdatedAt = Number(currentBody.updated_at)
    assert.ok(Number.isSafeInteger(currentUpdatedAt), 'show must expose the version timestamp')

    let write = (ifMatch: string) =>
      router.fetch(`${API_URL}/${createdId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
          'If-Match': ifMatch,
        },
        body: JSON.stringify({
          description: 'If-Match update',
          items: [{ id: '1', label: 'If-Match item' }],
        }),
      })

    let stale = await write(String(currentUpdatedAt - 1))
    assert.equal(stale.status, 409)
    assert.equal(stale.headers.get('ETag'), String(currentUpdatedAt))
    assert.ok((await stale.json()).error)

    let fresh = await write(String(currentUpdatedAt))
    assert.equal(fresh.status, 200)
    assert.equal((await fresh.json()).description, 'If-Match update')
  })

  it('PUT /api/lists/:id rejects a malformed If-Match precondition with 400', async () => {
    assert.ok(createdId !== null, 'a list must have been created')
    let response = await router.fetch(`${API_URL}/${createdId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
        'If-Match': 'not-a-version',
      },
      body: JSON.stringify({
        description: 'Invalid precondition',
        items: [{ id: '1', label: 'Item' }],
      }),
    })
    assert.equal(response.status, 400)
    assert.match((await response.json()).error, /If-Match/)
  })

  it('PUT /api/lists/:id preserves item metadata when a client round-trips GET', async () => {
    let createResponse = await router.fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        description: 'Metadata round-trip',
        items: [
          {
            id: 'm1',
            label: 'Keep metadata',
            done: true,
            priority: 'high',
            due: '2026-12-01',
            tags: ['round-trip'],
            updatedAt: 123,
          },
        ],
      }),
    })
    assert.equal(createResponse.status, 201)
    let created = await createResponse.json()

    let getBefore = await router.fetch(`${API_URL}/${created.id}`, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
    assert.equal(getBefore.status, 200)
    let beforeBody = await getBefore.json()
    assert.deepEqual(beforeBody.items[0], {
      id: 'm1',
      label: 'Keep metadata',
      done: true,
      priority: 'high',
      due: '2026-12-01',
      tags: ['round-trip'],
      updatedAt: 123,
    })

    // PUT replaces the item array. A client that reads the list and writes it
    // back unchanged must not lose the per-item metadata the schema does not
    // expose.
    let putResponse = await router.fetch(`${API_URL}/${created.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        description: 'Metadata round-trip updated',
        items: beforeBody.items,
      }),
    })
    assert.equal(putResponse.status, 200)

    let getAfter = await router.fetch(`${API_URL}/${created.id}`, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
    assert.equal(getAfter.status, 200)
    let afterBody = await getAfter.json()
    assert.equal(afterBody.description, 'Metadata round-trip updated')
    assert.deepEqual(afterBody.items[0], beforeBody.items[0])

    await router.fetch(`${API_URL}/${created.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    })
  })

  it('PUT /api/lists/:id preserves nested list snapshots when a client round-trips GET', async () => {
    let createResponse = await router.fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        title: 'Nested API list',
        description: 'Nested snapshot round-trip',
        items: [
          {
            id: 'nested',
            label: 'Nested',
            kind: 'list',
            items: [
              {
                id: 'child',
                label: 'Child',
                done: true,
                priority: 'medium',
                tags: ['round-trip'],
              },
            ],
          },
        ],
      }),
    })
    assert.equal(createResponse.status, 201)
    let created = await createResponse.json()

    let getBefore = await router.fetch(`${API_URL}/${created.id}`, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
    assert.equal(getBefore.status, 200)
    let beforeBody = await getBefore.json()
    assert.equal(beforeBody.items.length, 1)
    assert.equal(beforeBody.items[0].kind, 'list')
    assert.equal(beforeBody.items[0].label, 'Nested')
    assert.equal(beforeBody.items[0].items[0].label, 'Child')
    assert.equal(beforeBody.items[0].items[0].done, true)
    assert.equal(beforeBody.items[0].items[0].priority, 'medium')
    assert.deepEqual(beforeBody.items[0].items[0].tags, ['round-trip'])

    let putResponse = await router.fetch(`${API_URL}/${created.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        description: 'Nested snapshot round-trip updated',
        items: beforeBody.items,
      }),
    })
    assert.equal(putResponse.status, 200)

    let getAfter = await router.fetch(`${API_URL}/${created.id}`, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
    assert.equal(getAfter.status, 200)
    let afterBody = await getAfter.json()
    assert.equal(afterBody.description, 'Nested snapshot round-trip updated')
    assert.deepEqual(afterBody.items, beforeBody.items)

    await router.fetch(`${API_URL}/${created.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    })
  })

  it('PUT /api/lists/9999999 returns 404', async () => {
    let response = await router.fetch(`${API_URL}/9999999`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        description: 'Test',
        items: [{ id: '1', label: 'Item' }],
      }),
    })
    assert.equal(response.status, 404)
  })

  // -----------------------------------------------------------------------
  // DELETE /api/lists/:id — destroy
  // -----------------------------------------------------------------------

  it('DELETE /api/lists/:id deletes a list', async () => {
    assert.ok(createdId !== null, 'a list must have been created')
    let response = await router.fetch(`${API_URL}/${createdId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    })
    assert.equal(response.status, 200)
    let body = await response.json()
    assert.equal(body.deleted, true)
  })

  it('DELETE /api/lists/9999999 returns 404', async () => {
    let response = await router.fetch(`${API_URL}/9999999`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    })
    assert.equal(response.status, 404)
  })
})
