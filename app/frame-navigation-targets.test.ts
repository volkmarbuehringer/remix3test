import { describe, it, before, after } from 'remix/test'
import * as assert from 'remix/assert'

import { router } from './test-router.ts'
import { frames, routes } from './routes.ts'
import { createAuthCookieWithCsrfForUser } from '../test/utils.ts'
import { initializeAppDatabase } from './db.ts'
import { pool } from '../test/pool.ts'

// ---------------------------------------------------------------------------
// Frame navigation targets (guide 07 §"Target a frame from a link").
//
// A fragment response can only stay inside its frame when every same-section
// link/form names the mounted frame. Without `data-rmx-target` the runtime
// falls back to the top frame and replaces the whole document. These guards
// cover the dashboard cards, report1's sort/clear/row/pagination controls, and
// the inline editor cancel links that are rendered inside frames.
// ---------------------------------------------------------------------------

function openTags(html: string, tag: string): string[] {
  return [...html.matchAll(new RegExp(`<${tag}\\b[^>]*>`, 'gi'))].map((match) => match[0])
}

function hasAttr(tag: string, name: string, value: string): boolean {
  let match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)
  return match?.[1] === value
}

function anchorForText(html: string, text: string): string | undefined {
  for (let match of html.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/gi)) {
    if (match[0].includes(text)) return openTags(match[0], 'a')[0]
  }
  return undefined
}

function formForAction(html: string, action: string): string | undefined {
  return openTags(html, 'form').find((tag) => hasAttr(tag, 'action', action))
}

describe('frame navigation targets', () => {
  let reportAppointmentId: number | undefined
  let notificationId: number | undefined
  let reportYear: number
  let reportMonth: number

  before(async () => {
    await initializeAppDatabase()
    let now = new Date()
    reportYear = now.getUTCFullYear()
    reportMonth = now.getUTCMonth() + 1
    let admin = await pool.query("SELECT id FROM users WHERE email = 'admin@newapp.com'")
    let resource = await pool.query('SELECT id FROM resources ORDER BY id LIMIT 1')
    assert.ok(admin.rows[0] && resource.rows[0], 'seeded user and resource must exist')
    let inserted = await pool.query(
      `INSERT INTO appointments (user_id, resource_id, title, date, during, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id`,
      [
        admin.rows[0].id,
        resource.rows[0].id,
        'frame-nav-target-test',
        Date.UTC(reportYear, reportMonth - 1, 2),
        '[0,60)',
        Date.now(),
      ],
    )
    reportAppointmentId = Number(inserted.rows[0]!.id)
    let notification = await pool.query(
      `INSERT INTO notifications (user_id, type, title, body, appointment_id, read_at, created_at)
       VALUES ($1, 'confirmation', 'Frame navigation test', 'body', NULL, NULL, $2) RETURNING id`,
      [admin.rows[0].id, Date.now()],
    )
    notificationId = Number(notification.rows[0]!.id)
  })

  after(async () => {
    if (reportAppointmentId !== undefined) {
      await pool.query('DELETE FROM appointments WHERE id = $1', [reportAppointmentId])
    }
    if (notificationId !== undefined) {
      await pool.query('DELETE FROM notifications WHERE id = $1', [notificationId])
    }
  })

  async function fragment(path: string, target: string): Promise<string> {
    let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    assert.ok(auth?.cookie, 'admin session must be created')
    let response = await router.fetch(new URL(path, 'http://localhost'), {
      headers: {
        'X-Remix-Frame': 'true',
        'X-Remix-Target': target,
        Cookie: auth.cookie,
      },
    })
    assert.equal(response.status, 200, `${path} should render a fragment`)
    return await response.text()
  }

  it('targets the admin frame from every dashboard card', async () => {
    let html = await fragment(routes.admin.index.href(), frames.adminContent)
    for (let href of [
      routes.admin.chatlog.index.href(),
      routes.admin.lists.index.href(),
      routes.admin.supportAgent.index.href(),
      routes.admin.clients.index.href(),
    ]) {
      let anchor = openTags(html, 'a').find((tag) => hasAttr(tag, 'href', href))
      assert.ok(anchor, `dashboard card link ${href} should render`)
      assert.ok(
        hasAttr(anchor!, 'data-rmx-target', frames.adminContent),
        `dashboard card ${href} should target the admin-content frame`,
      )
    }
  })

  it('targets the panel frame from the Verwaltung dashboard links and search form', async () => {
    let html = await fragment(routes.verwaltung.index.href(), frames.supportAgentPanel)
    let search = formForAction(html, routes.verwaltung.appointments.index.href())
    assert.ok(search, 'dashboard search form should render')
    assert.ok(
      hasAttr(search!, 'data-rmx-target', frames.supportAgentPanel),
      'dashboard search form should target the panel frame',
    )
    for (let href of [
      routes.verwaltung.appointments.index.href(),
      routes.verwaltung.offerings.index.href(),
      routes.verwaltung.resources.index.href(),
      routes.verwaltung.offeringConfigs.index.href(),
      routes.verwaltung.report1.index.href(),
      routes.verwaltung.usersExport.index.href(),
    ]) {
      let anchors = openTags(html, 'a').filter((tag) => hasAttr(tag, 'href', href))
      assert.ok(anchors.length > 0, `dashboard link ${href} should render`)
      for (let anchor of anchors) {
        assert.ok(
          hasAttr(anchor, 'data-rmx-target', frames.supportAgentPanel),
          `dashboard link ${href} should target the panel frame`,
        )
      }
    }
    let pdf = openTags(html, 'a').find((tag) =>
      hasAttr(tag, 'href', routes.verwaltung.pdf.index.href()),
    )
    assert.ok(pdf && /\sdata-rmx-document\b/.test(pdf), 'PDF export stays a document navigation')
  })

  it('targets report1 sort, clear, and row controls from inside a fragment', async () => {
    let html = await fragment(
      routes.verwaltung.report1.index.href() +
        `?filter=Admin&year=${reportYear}&month=${reportMonth}`,
      frames.supportAgentPanel,
    )
    let form = formForAction(html, routes.verwaltung.report1.index.href())
    assert.ok(form, 'report1 filter form should render')
    assert.ok(
      hasAttr(form!, 'data-rmx-target', frames.supportAgentPanel),
      'filter form should target the panel frame',
    )
    assert.ok(/\sdata-report1-state="/.test(form!), 'filter form carries its server state')

    let clear = anchorForText(html, 'Zurücksetzen')
    assert.ok(clear, 'clear link should render for an active filter')
    assert.ok(
      hasAttr(clear!, 'data-rmx-target', frames.supportAgentPanel),
      'clear link should target the panel frame',
    )

    let sortAnchors = openTags(html, 'a').filter((tag) => {
      let href = tag.match(/\shref="([^"]*)"/)?.[1] ?? ''
      return href.startsWith(routes.verwaltung.report1.index.href() + '?') && href.includes('sort=')
    })
    assert.ok(sortAnchors.length >= 6, 'sortable report headers should render')
    for (let anchor of sortAnchors) {
      assert.ok(
        hasAttr(anchor, 'data-rmx-target', frames.supportAgentPanel),
        'sort header should target the panel frame',
      )
    }

    let drill = openTags(html, 'a').find((tag) =>
      (tag.match(/\shref="([^"]*)"/)?.[1] ?? '').startsWith(
        routes.verwaltung.appointments.index.href() + '?filter=',
      ),
    )
    assert.ok(drill, 'row drill-down link should render')
    assert.ok(
      hasAttr(drill!, 'data-rmx-target', frames.supportAgentPanel),
      'row drill-down should target the panel frame',
    )
  })

  it('targets the panel frame from clear links on Verwaltung grids', async () => {
    for (let [path, href] of [
      [
        routes.verwaltung.appointments.index.href() + '?filter=probe',
        routes.verwaltung.appointments.index.href(),
      ],
      [
        routes.verwaltung.offerings.index.href() + '?filter=probe',
        routes.verwaltung.offerings.index.href(),
      ],
    ] as const) {
      let html = await fragment(path, frames.supportAgentPanel)
      let clear = anchorForText(html, 'Zurücksetzen')
      assert.ok(clear, `clear link should render for ${path}`)
      assert.ok(hasAttr(clear!, 'href', href), 'clear link should return to the grid')
      assert.ok(
        hasAttr(clear!, 'data-rmx-target', frames.supportAgentPanel),
        'clear link should target the panel frame',
      )
    }
  })

  it('targets the panel frame from inline editor cancel links', async () => {
    for (let [path, target] of [
      [routes.verwaltung.appointments.index.href() + '?creating=true', frames.supportAgentPanel],
      [routes.verwaltung.resources.index.href() + '?creating=true', frames.supportAgentPanel],
    ] as const) {
      let html = await fragment(path, target)
      let cancel = anchorForText(html, 'Abbrechen')
      assert.ok(cancel, `cancel link should render for ${path}`)
      assert.ok(
        hasAttr(cancel!, 'data-rmx-target', target),
        `cancel link should target the frame for ${path}`,
      )
    }

    let configRow = await pool.query('SELECT id FROM offering_configs ORDER BY id LIMIT 1')
    let configId = configRow.rows[0]?.id
    if (configId !== undefined) {
      let html = await fragment(
        routes.verwaltung.offeringConfigs.index.href() + `?editing=${configId}`,
        frames.supportAgentPanel,
      )
      let cancel = anchorForText(html, 'Abbrechen')
      assert.ok(cancel, 'offering-config edit cancel link should render')
      assert.ok(
        hasAttr(cancel!, 'data-rmx-target', frames.supportAgentPanel),
        'offering-config edit cancel link should target the panel frame',
      )
    }
  })

  it('targets the frame from the webhook composer form and cancel link', async () => {
    let html = await fragment(routes.admin.webhookRequests.create.index.href(), frames.adminContent)
    let form = formForAction(html, routes.admin.webhookRequests.create.action.href())
    assert.ok(form, 'webhook composer form should render')
    assert.ok(
      hasAttr(form!, 'data-rmx-target', frames.adminContent),
      'composer form should target the admin-content frame',
    )
    let cancel = anchorForText(html, 'Abbrechen')
    assert.ok(cancel, 'composer cancel link should render')
    assert.ok(
      hasAttr(cancel!, 'data-rmx-target', frames.adminContent),
      'composer cancel should target the admin-content frame',
    )
  })

  it('targets page-size preference forms in every framed grid', async () => {
    for (let [path, action, target] of [
      [routes.admin.users.index.href(), routes.admin.pageSize.href(), frames.adminContent],
      [routes.admin.clients.index.href(), routes.admin.pageSize.href(), frames.adminContent],
      [
        routes.verwaltung.resources.index.href(),
        routes.verwaltung.pageSize.href(),
        frames.supportAgentPanel,
      ],
      [
        routes.notifications.index.href(),
        routes.notifications.pageSize.href(),
        frames.notificationsContent,
      ],
    ] as const) {
      let html = await fragment(path, target)
      let form = formForAction(html, action)
      assert.ok(form, `page-size form ${action} should render for ${path}`)
      assert.ok(
        hasAttr(form!, 'data-rmx-target', target),
        `page-size form should target the frame for ${path}`,
      )
    }
  })
})
