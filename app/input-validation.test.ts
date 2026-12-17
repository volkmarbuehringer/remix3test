import { before, describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { initializeAppDatabase } from './db.ts'
import { router } from './test-router.ts'
import { routes } from './routes.ts'
import { createAuthCookieWithCsrfForUser } from '../test/utils.ts'

const BASE = 'https://remix.run'

/**
 * Guide ch. 10 §"Parse query strings and repeated fields": query and form
 * values are untrusted. A finite number is not a safe integer — `Number('1e30')`
 * and `Number('1.5')` both reach SQL as a bigint OFFSET / int4 id and turn the
 * page into a 500. These cases pin the shared parsers at the real router.
 */
describe('untrusted grid inputs', () => {
  let adminCookie = ''
  let csrfToken = ''

  before(async () => {
    await initializeAppDatabase()
    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    if (!auth?.cookie) throw new Error('Failed to create admin session')
    adminCookie = auth.cookie
    csrfToken = auth.csrfToken
  })

  function get(path: string): Promise<Response> {
    return router.fetch(BASE + path, { headers: { Cookie: adminCookie } })
  }

  function formPost(path: string, fields: Record<string, string>): Promise<Response> {
    return router.fetch(BASE + path, {
      method: 'POST',
      headers: {
        Cookie: adminCookie,
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: BASE,
      },
      body: new URLSearchParams({ _csrf: csrfToken, ...fields }),
    })
  }

  function jsonRequest(method: string, path: string, body: unknown): Promise<Response> {
    return router.fetch(BASE + path, {
      method,
      headers: {
        Cookie: adminCookie,
        'Content-Type': 'application/json',
        Origin: BASE,
        'X-Csrf-Token': csrfToken,
      },
      body: JSON.stringify(body),
    })
  }

  it('renders every grid with an out-of-range offset instead of 500ing', async () => {
    let paths = [
      routes.admin.clients.index.href(),
      routes.admin.messages.index.href(),
      routes.admin.lists.index.href(),
      routes.admin.webhookRequests.index.href(),
      routes.lists.index.href(),
      routes.notifications.index.href(),
      routes.appointmentsNew.index.href(),
      routes.verwaltung.appointments.index.href(),
      routes.verwaltung.offerings.index.href(),
      routes.verwaltung.resources.index.href(),
      routes.verwaltung.offeringConfigs.index.href(),
      routes.verwaltung.report1.index.href(),
    ]

    for (let path of paths) {
      let response = await get(`${path}${path.includes('?') ? '&' : '?'}offset=1e30`)
      assert.equal(response.status, 200, `${path} must render, not 500`)
    }
  })

  it('ignores fractional editing/deleting ids instead of 500ing', async () => {
    let paths = [
      routes.admin.users.index.href(),
      routes.verwaltung.appointments.index.href(),
      routes.verwaltung.offerings.index.href(),
      routes.verwaltung.resources.index.href(),
      routes.verwaltung.offeringConfigs.index.href(),
    ]

    for (let path of paths) {
      let response = await get(`${path}?editing=1.5`)
      assert.equal(response.status, 200, `${path} must render, not 500`)
    }

    let deleting = await get(`${routes.appointmentsNew.index.href()}?deleting=1.5`)
    assert.equal(deleting.status, 200, 'appointments/new must ignore a fractional deleting id')

    let report = await get(`${routes.verwaltung.report1.index.href()}?user_id=1.5`)
    assert.equal(report.status, 200, 'report1 must ignore a fractional user_id')
  })

  it('rejects whitespace-only required text before the table hook rejects the write', async () => {
    let users = await formPost(routes.admin.users.index.href(), {
      name: '   ',
      email: `whitespace-${Date.now()}@example.com`,
      role: 'customer',
      password: 'Str0ng!Passw0rd',
      _offset: '1e30',
    })
    assert.equal(users.status, 400, 'admin user create must re-render, not 500')

    let lists = await formPost(routes.admin.lists.index.href(), {
      title: '   ',
      description: 'A valid description',
      _offset: '1e30',
    })
    assert.equal(lists.status, 400, 'admin list create must reject a whitespace title')

    let resources = await formPost(routes.verwaltung.resources.index.href(), {
      name: '    ',
      description: 'A valid description',
      capabilities: '',
      _offset: '1e30',
    })
    assert.equal(resources.status, 400, 'resource create must reject a whitespace name')
  })

  it('rejects a whitespace-only appointment title', async () => {
    let response = await router.fetch(BASE + routes.appointment.index.href(), {
      method: 'POST',
      headers: {
        Cookie: adminCookie,
        'Content-Type': 'application/json',
        Origin: BASE,
        'X-Csrf-Token': csrfToken,
      },
      body: JSON.stringify({
        title: '   ',
        date: Date.now() + 86_400_000,
        start_min: 600,
        end_min: 660,
        resource_id: 1,
      }),
    })
    assert.equal(response.status, 400, 'appointment create must reject a whitespace title')
  })

  it('rejects a whitespace-only registration name', async () => {
    let response = await formPost(routes.auth.register.index.href(), {
      name: '        ',
      email: `register-${Date.now()}@example.com`,
      password: 'Str0ng!Passw0rd',
      confirmPassword: 'Str0ng!Passw0rd',
    })
    assert.equal(response.status, 400, 'register must reject a whitespace name')
  })

  it('rejects an exponential list id on the JSON API instead of 500ing', async () => {
    let response = await router.fetch(BASE + '/lists/1e30', {
      method: 'PATCH',
      headers: {
        Cookie: adminCookie,
        'Content-Type': 'application/json',
        Origin: BASE,
        'X-Csrf-Token': csrfToken,
      },
      body: JSON.stringify({ title: 'x' }),
    })
    assert.equal(response.status, 400, 'an exponential list id is a client error')
  })

  it('rejects an exponential list id or target id on copy-items', async () => {
    let invalidSource = await router.fetch(BASE + '/lists/1e30/copy-items', {
      method: 'POST',
      headers: {
        Cookie: adminCookie,
        'Content-Type': 'application/json',
        Origin: BASE,
        'X-Csrf-Token': csrfToken,
      },
      body: JSON.stringify({ targetId: 1, itemIds: ['x'], _if_match: 1 }),
    })
    assert.equal(invalidSource.status, 400, 'an exponential route id is a client error')

    let invalidTarget = await router.fetch(BASE + '/lists/1/copy-items', {
      method: 'POST',
      headers: {
        Cookie: adminCookie,
        'Content-Type': 'application/json',
        Origin: BASE,
        'X-Csrf-Token': csrfToken,
      },
      body: JSON.stringify({ targetId: 1e30, itemIds: ['x'], _if_match: 1 }),
    })
    assert.equal(invalidTarget.status, 400, 'an unsafe integer target id is a client error')
  })

  it('drops fractional bulk upload ids instead of sending them to int4 SQL', async () => {
    let download = await formPost(routes.admin.uploads.downloadMany.href(), { ids: '1.5' })
    assert.equal(download.status, 400, 'no valid ids means no download')

    let destroy = await formPost(routes.admin.uploads.destroyMany.href(), { ids: '1.5' })
    assert.equal(destroy.status, 303, 'a no-op bulk delete still redirects')
  })

  it('ignores fractional or unsafe list query values instead of 500ing', async () => {
    for (let path of [
      '/lists?ids=1.5,1e30',
      '/lists?load=1.5',
      '/lists?load=1e30',
      '/lists/targets?limit=1.5',
    ]) {
      let response = await get(path)
      assert.equal(response.status, 200, `${path} must render, not 500`)
    }
  })

  it('ignores invalid wizard and appointment resource query values', async () => {
    for (let path of [
      '/appointments/new?creating=true&step=2&resource_id=999999999999999999999&week_start=abc',
      '/appointments/new?creating=true&step=2&resource_id=1&week_start=999999999999999999999',
      '/appointment?resource_id=999999999999999999999',
    ]) {
      let response = await get(path)
      assert.equal(response.status, 200, `${path} must render, not 500`)
    }
  })

  it('rejects fractional or missing ids on form mutations instead of 500ing', async () => {
    let dayMs = Date.UTC(2099, 0, 1)
    let date = new Date(dayMs).toISOString().slice(0, 10)
    let offeringFields = { day: date, start_min: '480', end_min: '540' }

    let fractionalOffering = await formPost(routes.verwaltung.offerings.index.href(), {
      ...offeringFields,
      resource_id: '1.5',
    })
    assert.equal(fractionalOffering.status, 400, 'a fractional resource id is a 400')

    let missingOffering = await formPost(routes.verwaltung.offerings.index.href(), {
      ...offeringFields,
      resource_id: '999999',
    })
    assert.equal(missingOffering.status, 400, 'a missing resource is a 400, not a FK 500')

    let missingUser = await formPost(routes.verwaltung.appointments.index.href(), {
      resource_id: '1',
      user_id: '999999',
      title: 'Probe',
      date,
      start_min: '480',
      end_min: '540',
    })
    assert.equal(missingUser.status, 400, 'a missing user is a 400, not a FK 500')

    let fractionalAppointment = await formPost(routes.verwaltung.appointments.index.href(), {
      resource_id: '1.5',
      user_id: '1',
      title: 'Probe',
      date,
      start_min: '480',
      end_min: '540',
    })
    assert.equal(fractionalAppointment.status, 400, 'a fractional id is a 400')

    let fractionalConfig = await formPost(routes.verwaltung.offeringConfigs.index.href(), {
      resource_id: '1.5',
      monday_enabled: '1',
      monday_start: '480',
      monday_end: '600',
    })
    assert.equal(fractionalConfig.status, 400, 'a fractional config resource id is a 400')

    let hugeConfig = await formPost('/verwaltung/offerings/config', {
      resource_id: '999999999999999999999',
      monday_enabled: '1',
      monday_start: '480',
      monday_end: '600',
    })
    assert.equal(hugeConfig.status, 400, 'an unsafe config resource id is a 400')

    let fractionalWizard = await formPost(routes.appointmentsNew.index.href(), {
      step: '2',
      resource_id: '1.5',
      title: 'Probe',
      day_start: `${dayMs}:480`,
    })
    assert.equal(fractionalWizard.status, 400, 'a fractional wizard resource id is a 400')

    let hugeDay = await formPost(routes.appointmentsNew.index.href(), {
      step: '2',
      resource_id: '1',
      title: 'Probe',
      day_start: '999999999999999999999:480',
    })
    assert.equal(hugeDay.status, 400, 'an out-of-range wizard day is a 400, not a RangeError')

    let missingWizardResource = await formPost(routes.appointmentsNew.index.href(), {
      step: '2',
      resource_id: '999999',
      title: 'Probe',
      day_start: `${dayMs}:480`,
    })
    assert.equal(
      missingWizardResource.status,
      400,
      'a missing wizard resource is a 400, not a FK 500',
    )
  })

  it('rejects fractional or missing ids in JSON appointment mutations', async () => {
    let dayMs = Date.UTC(2099, 0, 1)
    let fractionResource = await jsonRequest('POST', '/appointment', {
      title: 'Probe',
      date: dayMs,
      start_min: 480,
      end_min: 540,
      resource_id: 1.5,
    })
    assert.equal(fractionResource.status, 400, 'a fractional JSON resource id is a 400')

    let fractionalDate = await jsonRequest('POST', '/appointment', {
      title: 'Probe',
      date: dayMs + 0.5,
      start_min: 480,
      end_min: 540,
      resource_id: 1,
    })
    assert.equal(fractionalDate.status, 400, 'a fractional JSON date is a 400')

    let fractionalMinute = await jsonRequest('POST', '/appointment', {
      title: 'Probe',
      date: dayMs,
      start_min: 480.5,
      end_min: 540,
      resource_id: 1,
    })
    assert.equal(fractionalMinute.status, 400, 'a fractional JSON start_min is a 400')

    let fractionalTypeId = await jsonRequest('POST', '/appointment', {
      typeId: 1.5,
      date: dayMs,
      start_min: 480,
      resource_id: 1,
    })
    assert.equal(fractionalTypeId.status, 400, 'a fractional JSON typeId is a 400')
  })

  it('rejects a whitespace-only resource description before trimming', async () => {
    let response = await formPost(routes.verwaltung.resources.index.href(), {
      name: 'Valid Resource',
      description: '        ',
      capabilities: '',
    })
    assert.equal(response.status, 400, 'a whitespace description must not be saved as empty')
  })
})
