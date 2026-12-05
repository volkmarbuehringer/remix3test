import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'

import { router } from '../../test-router.ts'
import { createAuthCookieWithCsrfForUser, createTestUser } from '../../../test/utils.ts'
import { routes } from '../../routes.ts'
import { initializeAppDatabase } from '../../db.ts'
import { readSessionId, sessionStorage } from '../../middleware/session.ts'
import { pool } from '../../../test/pool.ts'

const BASE = 'https://remix.run'

interface FreshUser {
  id: number
  email: string
}

async function createFreshUser(): Promise<FreshUser> {
  let email = `notif-ctrl-${Date.now()}-${Math.random()}@example.com`
  let id = await createTestUser(email)
  if (id == null) throw new Error('Could not create test user')
  return { id, email }
}

async function getSessionFor(email: string) {
  let session = await createAuthCookieWithCsrfForUser(email)
  if (!session) throw new Error('Could not create auth session')
  return session
}

async function createNotificationFor(userId: number, type: string): Promise<number> {
  let r = await pool.query(
    `INSERT INTO notifications (user_id, type, title, body, appointment_id, read_at, created_at)
     VALUES ($1, $2, $3, $4, NULL, NULL, $5) RETURNING id`,
    [userId, type, 'Titel', 'Inhalt', Date.now()],
  )
  return r.rows[0].id as number
}

describe('Notifications controller', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('GET /notifications returns the inbox for an authenticated user', async () => {
    let { id, email } = await createFreshUser()
    await createNotificationFor(id, 'confirmation')
    let session = await getSessionFor(email)

    let response = await router.fetch(`${BASE}${routes.notifications.index.href()}`, {
      headers: { Cookie: session.cookie },
    })

    assert.equal(response.status, 200)
    let html = await response.text()
    assert.ok(html.includes('Benachrichtigungen'), 'page should contain the inbox heading')
    assert.ok(
      html.includes('<title>Benachrichtigungen</title>'),
      'the frame shell should keep the page title',
    )
    assert.ok(html.includes('data-notifications-list'), 'page should render the list container')
    assert.ok(html.includes('Bestätigung'), 'page should render the notification type badge')
    assert.ok(
      html.includes('data-current-page-size="15"'),
      'the global default page size should be rendered',
    )
    assert.ok(
      html.includes('data-notifications-live'),
      'the live refresh entry should be server-rendered',
    )
  })

  it('GET /notifications renders the live entry for an empty inbox', async () => {
    let { email } = await createFreshUser()
    let session = await getSessionFor(email)

    let response = await router.fetch(`${BASE}${routes.notifications.index.href()}`, {
      headers: { Cookie: session.cookie },
    })

    assert.equal(response.status, 200)
    let html = await response.text()
    assert.ok(html.includes('Keine Benachrichtigungen.'), 'the empty state should render')
    assert.ok(
      html.includes('data-notifications-live'),
      'the live entry must stay mounted so the first notification is observed',
    )
  })

  it('GET /notifications redirects unauthenticated users to login', async () => {
    let response = await router.fetch(`${BASE}${routes.notifications.index.href()}`, {
      redirect: 'manual',
    })

    assert.equal(response.status, 302)
    let location = response.headers.get('Location') ?? ''
    assert.ok(location.startsWith(routes.auth.login.index.href()), 'should redirect to login')
  })

  it('GET /notifications/events streams SSE for an authenticated user', async () => {
    let { email } = await createFreshUser()
    let session = await getSessionFor(email)

    let response = await router.fetch(`${BASE}${routes.notifications.events.href()}`, {
      headers: { Cookie: session.cookie },
    })

    assert.equal(response.status, 200)
    assert.ok(
      (response.headers.get('Content-Type') ?? '').includes('text/event-stream'),
      'should return an SSE stream',
    )
    await response.body?.cancel()
  })

  it('GET /notifications/unread-count returns the current unread count', async () => {
    let { id, email } = await createFreshUser()
    let notifId = await createNotificationFor(id, 'confirmation')
    let session = await getSessionFor(email)

    let response = await router.fetch(`${BASE}${routes.notifications.unreadCount.href()}`, {
      headers: { Cookie: session.cookie },
    })
    assert.equal(response.status, 200)
    let body = (await response.json()) as { count: number }
    assert.ok(body.count >= 1, 'should report at least the unread notification')

    await pool.query('DELETE FROM notifications WHERE id = $1', [notifId])
  })

  it('POST /notifications/:id/read marks an owned notification read', async () => {
    let { id, email } = await createFreshUser()
    let notifId = await createNotificationFor(id, 'reminder')
    let session = await getSessionFor(email)

    let response = await router.fetch(
      `${BASE}${routes.notifications.markRead.href({ id: notifId })}`,
      {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: new URLSearchParams({ _csrf: session.csrfToken, _action: 'mark-read' }),
        redirect: 'manual',
      },
    )

    assert.equal(response.status, 303)
    let rows = await pool.query('SELECT read_at FROM notifications WHERE id = $1', [notifId])
    assert.notEqual(rows.rows[0].read_at, null, 'owned notification should be marked read')

    await pool.query('DELETE FROM notifications WHERE id = $1', [notifId])
  })

  it('POST /notifications/:id/read cannot mark another user’s notification read (cross-user)', async () => {
    let owner = await createFreshUser()
    let attacker = await createFreshUser()
    let notifId = await createNotificationFor(owner.id, 'confirmation')
    let session = await getSessionFor(attacker.email)

    let response = await router.fetch(
      `${BASE}${routes.notifications.markRead.href({ id: notifId })}`,
      {
        method: 'POST',
        headers: { Cookie: session.cookie },
        body: new URLSearchParams({ _csrf: session.csrfToken, _action: 'mark-read' }),
        redirect: 'manual',
      },
    )

    assert.equal(response.status, 303)
    let rows = await pool.query('SELECT read_at FROM notifications WHERE id = $1', [notifId])
    assert.equal(rows.rows[0].read_at, null, 'another user must not be able to mark it read')

    await pool.query('DELETE FROM notifications WHERE id = $1', [notifId])
  })

  it('POST /notifications/mark-all-read marks all unread notifications read', async () => {
    let { id, email } = await createFreshUser()
    let id1 = await createNotificationFor(id, 'reminder')
    let id2 = await createNotificationFor(id, 'cancellation')
    let session = await getSessionFor(email)

    let response = await router.fetch(`${BASE}${routes.notifications.markAllRead.href()}`, {
      method: 'POST',
      headers: { Cookie: session.cookie },
      body: new URLSearchParams({ _csrf: session.csrfToken, _action: 'mark-all-read' }),
      redirect: 'manual',
    })

    assert.equal(response.status, 303)
    let rows = await pool.query(
      'SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL',
      [id],
    )
    assert.equal(rows.rows[0].n, 0, 'all unread notifications should be cleared')

    await pool.query('DELETE FROM notifications WHERE id = ANY($1)', [[id1, id2]])
  })

  it('POST /notifications/page-size saves a per-page override read back on the next GET', async () => {
    let { id, email } = await createFreshUser()
    await createNotificationFor(id, 'confirmation')
    let session = await getSessionFor(email)

    let response = await router.fetch(`${BASE}${routes.notifications.pageSize.href()}`, {
      method: 'POST',
      headers: { Cookie: session.cookie },
      body: new URLSearchParams({ _csrf: session.csrfToken, _action: 'page-size', pageSize: '25' }),
      redirect: 'manual',
    })

    assert.equal(response.status, 303)
    assert.equal(response.headers.get('Location'), routes.notifications.index.href())

    let page = await router.fetch(`${BASE}${routes.notifications.index.href()}`, {
      headers: { Cookie: session.cookie },
    })
    let html = await page.text()
    assert.ok(html.includes('data-current-page-size="25"'), 'the saved size should be effective')
    assert.ok(
      html.includes('<option value="25" selected>'),
      'the select should show the saved size',
    )
    assert.ok(
      html.includes('value="reset-page-size"'),
      'a reset-to-default control should be offered once overridden',
    )
  })

  it('POST /notifications/page-size saves a custom size from the free-form input', async () => {
    let { id, email } = await createFreshUser()
    await createNotificationFor(id, 'confirmation')
    let session = await getSessionFor(email)

    let response = await router.fetch(`${BASE}${routes.notifications.pageSize.href()}`, {
      method: 'POST',
      headers: { Cookie: session.cookie },
      body: new URLSearchParams({
        _csrf: session.csrfToken,
        _action: 'page-size',
        pageSize: '25',
        pageSizeCustom: '37',
      }),
      redirect: 'manual',
    })

    assert.equal(response.status, 303)

    let page = await router.fetch(`${BASE}${routes.notifications.index.href()}`, {
      headers: { Cookie: session.cookie },
    })
    let html = await page.text()
    assert.ok(
      html.includes('data-current-page-size="37"'),
      'the custom size must win over the preset select',
    )
    assert.ok(html.includes('<option value="37" selected>'), 'the select must show the custom size')
  })

  it('POST /notifications/page-size with the reset action clears the override', async () => {
    let { id, email } = await createFreshUser()
    await createNotificationFor(id, 'confirmation')
    let session = await getSessionFor(email)

    await router.fetch(`${BASE}${routes.notifications.pageSize.href()}`, {
      method: 'POST',
      headers: { Cookie: session.cookie },
      body: new URLSearchParams({ _csrf: session.csrfToken, _action: 'page-size', pageSize: '50' }),
      redirect: 'manual',
    })
    await router.fetch(`${BASE}${routes.notifications.pageSize.href()}`, {
      method: 'POST',
      headers: { Cookie: session.cookie },
      body: new URLSearchParams({ _csrf: session.csrfToken, _action: 'reset-page-size' }),
      redirect: 'manual',
    })

    let page = await router.fetch(`${BASE}${routes.notifications.index.href()}`, {
      headers: { Cookie: session.cookie },
    })
    let html = await page.text()
    assert.ok(html.includes('data-current-page-size="15"'), 'falls back to the global default')
    assert.ok(html.includes('<option value="15" selected>'), 'the select should show the default')
    assert.ok(
      !html.includes('value="reset-page-size"'),
      'the reset control should hide once there is no override',
    )
  })

  it('POST /notifications/page-size reports an invalid size', async () => {
    let { id, email } = await createFreshUser()
    await createNotificationFor(id, 'confirmation')
    let session = await getSessionFor(email)

    let response = await router.fetch(`${BASE}${routes.notifications.pageSize.href()}`, {
      method: 'POST',
      headers: { Cookie: session.cookie },
      body: new URLSearchParams({
        _csrf: session.csrfToken,
        _action: 'page-size',
        pageSize: '999',
      }),
      redirect: 'manual',
    })
    assert.equal(response.status, 303)

    let rawSid = await readSessionId(session.cookie)
    let stored = await sessionStorage.read(rawSid)
    let err = stored?.get('error') as string | undefined
    assert.ok(
      err?.includes('Ganze Zahl zwischen'),
      'an invalid size must surface the schema error instead of being ignored',
    )

    let page = await router.fetch(`${BASE}${routes.notifications.index.href()}`, {
      headers: { Cookie: session.cookie },
    })
    let html = await page.text()
    assert.ok(
      html.includes('data-current-page-size="15"'),
      'an invalid size must leave the default in place',
    )
  })
})
