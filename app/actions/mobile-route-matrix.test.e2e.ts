import { after, before, describe, it, type TestContext } from 'remix/test'
import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'
import type { Page } from 'playwright'

import { router } from '../test-router.ts'
import { routes } from '../routes.ts'
import { initializeAppDatabase } from '../db.ts'
import { pool } from '../../test/pool.ts'
import { createAuthCookieWithCsrfForUser } from '../../test/utils.ts'
import { assertMobileCards, assertMobilePage } from '../../test/responsive.ts'
import { __setTestChatlogFixtures } from './admin/chatlog/controller.tsx'

// ---------------------------------------------------------------------------
// Cross-route mobile layout smoke matrix.
//
// These pages are the ones most likely to regress on a phone: full-width
// dashboards, bounded admin/Verwaltung grids, chat panes, the appointment
// calendar, and the public marketing/legal pages. Each case loads the real
// server-rendered route at 390×844 and checks the shared invariants in
// test/responsive.ts. Page-specific interaction coverage stays in the feature
// e2e files; this matrix catches page-level overflow and clipping that isolated
// component tests cannot see.
//
// Every grid also asserts the stacked-card contract here. Before this matrix
// covered them, only clients and users had a shared `assertMobileCards` guard;
// a `SortHeader`/`GridTable` refactor could have silently broken the other
// grids' card layouts. The fixture rows below make the two-row card assertions
// meaningful on pages whose tables start empty.
// ---------------------------------------------------------------------------

interface MobilePageCase {
  name: string
  path: string
  ready: string
  noHorizontalScroll?: string[]
  /** Table element that must switch to the shared stacked-card layout. */
  table?: string
}

const CASES: MobilePageCase[] = [
  { name: 'home', path: routes.home.href(), ready: 'main' },
  {
    name: 'notifications',
    path: routes.notifications.index.href(),
    ready: 'main',
  },
  { name: 'lists', path: routes.lists.index.href(), ready: '#lists-title' },
  { name: 'chat', path: routes.chat.index.href(), ready: '#chat-messages' },
  {
    name: 'appointment calendar',
    path: routes.appointment.index.href(),
    ready: '[data-appointment-grid]',
  },
  {
    name: 'appointments-new',
    path: routes.appointmentsNew.index.href(),
    ready: '[data-appointments-table]',
    noHorizontalScroll: ['[data-appointments-table]'],
    table: '[data-appointments-table]',
  },
  { name: 'admin dashboard', path: routes.admin.index.href(), ready: 'main' },
  {
    name: 'admin chatlog',
    path: routes.admin.chatlog.index.href(),
    ready: '[data-chatlog-table]',
    noHorizontalScroll: ['[data-chatlog-table]'],
    table: '[data-chatlog-table]',
  },
  {
    name: 'admin messages',
    path: routes.admin.messages.index.href(),
    ready: '[data-messages-table]',
    noHorizontalScroll: ['[data-messages-table]'],
    table: '[data-messages-table]',
  },
  {
    name: 'admin lists',
    path: routes.admin.lists.index.href(),
    ready: '[data-lists-table]',
    noHorizontalScroll: ['[data-lists-table]'],
    table: '[data-lists-table]',
  },
  {
    name: 'admin uploads',
    path: routes.admin.uploads.index.href(),
    ready: '[data-kind-tabs]',
    noHorizontalScroll: ['[data-grid-scroll]'],
  },
  {
    name: 'admin uploadnew',
    path: routes.admin.uploadnew.index.href(),
    ready: '#uploadnew-file',
  },
  {
    name: 'admin webhook requests',
    path: routes.admin.webhookRequests.index.href(),
    ready: '[data-grid-scroll]',
    noHorizontalScroll: ['[data-grid-scroll]'],
    table: '[data-webhook-requests-table]',
  },
  {
    name: 'admin agent events',
    path: routes.admin.agentEvents.index.href(),
    ready: '#agent-events-frame-container',
  },
  {
    name: 'admin support agent',
    path: routes.admin.supportAgent.index.href(),
    ready: '#chat-messages',
  },
  { name: 'verwaltung dashboard', path: routes.verwaltung.index.href(), ready: 'main' },
  {
    name: 'verwaltung offerings',
    path: routes.verwaltung.offerings.index.href(),
    ready: '[data-offerings-table]',
    noHorizontalScroll: ['[data-grid-scroll]'],
    table: '[data-offerings-table]',
  },
  {
    name: 'verwaltung appointments',
    path: routes.verwaltung.appointments.index.href(),
    ready: '[data-appointments-table]',
    noHorizontalScroll: ['[data-grid-scroll]'],
    table: '[data-appointments-table]',
  },
  {
    name: 'verwaltung resources',
    path: routes.verwaltung.resources.index.href(),
    ready: '[data-resources-table]',
    noHorizontalScroll: ['[data-grid-scroll]'],
    table: '[data-resources-table]',
  },
  {
    name: 'verwaltung offering configs',
    path: routes.verwaltung.offeringConfigs.index.href(),
    ready: '[data-offering-configs-table]',
    noHorizontalScroll: ['[data-grid-scroll]'],
    table: '[data-offering-configs-table]',
  },
  {
    name: 'verwaltung report1',
    path: routes.verwaltung.report1.index.href(),
    ready: '[data-report1-filters]',
  },
  {
    name: 'verwaltung users export',
    path: routes.verwaltung.usersExport.index.href(),
    ready: 'main',
  },
  { name: 'impressum', path: '/impressum', ready: 'main' },
  { name: 'datenschutz', path: '/datenschutz', ready: 'main' },
]

/**
 * Per-run token keeps fixture rows isolated from a parallel project (Chromium
 * and Firefox run this file against the same database) and lets cleanup delete
 * only this run's rows.
 */
const TOKEN = `[MOBILE-MATRIX ${Date.now()}-${Math.random().toString(36).slice(2, 8)}]`
let offeringFixtureDays: number[] = []

async function openAdminPage(t: TestContext): Promise<Page> {
  let auth = await createAuthCookieWithCsrfForUser('admin@newapp.com')
  assert.ok(auth?.cookie, 'admin session must be created')

  let server = await createTestServer((request) => router.fetch(request))
  let page = await t.serve(server)
  await page
    .context()
    .addCookies([{ name: 'session', value: auth!.cookie.slice(8), url: server.baseUrl }])
  return page
}

async function seedGridFixtures(): Promise<void> {
  let admin = await pool.query<{ id: number }>(
    "SELECT id FROM users WHERE email = 'admin@newapp.com'",
  )
  let adminId = admin.rows[0]?.id
  assert.ok(adminId, 'seeded admin user must exist')

  let resource = await pool.query<{ id: number }>('SELECT id FROM resources ORDER BY id LIMIT 1')
  let resourceId = resource.rows[0]?.id
  assert.ok(resourceId, 'seeded resource must exist')

  let now = Date.now()
  let tomorrow = new Date()
  tomorrow.setUTCHours(0, 0, 0, 0)
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
  let day = tomorrow.getTime()

  // The demo offering seed covers Mon-Fri of the current week, so from Friday
  // onward the default "pending" offerings grid can hold fewer than two rows.
  // Add two isolated far-future offerings so the card-background assertion is
  // date-independent, and keep their days for exact cleanup.
  let offeringDayBase = day + (400 + Math.floor(Math.random() * 1000)) * 86_400_000
  offeringFixtureDays = [offeringDayBase, offeringDayBase + 86_400_000]
  await pool.query(
    `INSERT INTO appointoffering (day, resource_id, during, created_at, updated_at)
     VALUES
       ($1, $3, int4range(480, 1080, '[)'), $4, $4),
       ($2, $3, int4range(480, 1080, '[)'), $4, $4)`,
    [offeringFixtureDays[0], offeringFixtureDays[1], resourceId, now],
  )

  // Two future appointments: /appointments/new filters by owner and pending
  // date, while /verwaltung/appointments lists every row. Non-overlapping
  // ranges keep the no_overlapping_seats exclusion constraint satisfied.
  await pool.query(
    `INSERT INTO appointments (user_id, resource_id, title, date, during, created_at, updated_at)
     VALUES
       ($1, $2, $3, $4, int4range(600, 660, '[)'), $5, $5),
       ($1, $2, $6, $4, int4range(660, 720, '[)'), $5, $5)`,
    [adminId, resourceId, `${TOKEN} A`, day, now, `${TOKEN} B`],
  )

  // Two owned lists so the two-column admin lists editor renders cards.
  await pool.query(
    `INSERT INTO lists (list, title, description, user_id, created_at, updated_at)
     VALUES
       ($1::jsonb, $2, $3, $4, $5, $5),
       ($1::jsonb, $6, $7, $4, $5, $5)`,
    [
      JSON.stringify([{ id: 'matrix-a', label: 'Widget' }]),
      `${TOKEN} Liste A`,
      'Mobile matrix fixture A',
      adminId,
      now,
      `${TOKEN} Liste B`,
      'Mobile matrix fixture B',
    ],
  )

  // Two webhook rows so the payload grid has cards to assert.
  await pool.query(
    `INSERT INTO webhook_requests (payload, headers, source_ip, created_at)
     VALUES
       ($1::jsonb, '{}'::jsonb, $3, $4),
       ($2::jsonb, '{}'::jsonb, $3, $4)`,
    [
      JSON.stringify({ event: 'mobile-matrix-a' }),
      JSON.stringify({ event: 'mobile-matrix-b' }),
      TOKEN,
      now,
    ],
  )

  // Chatlog reads Mastra memory; the controller exposes a test-only fixture
  // seam, which works because the Playwright server runs in this process.
  __setTestChatlogFixtures({
    threads: [
      {
        id: 'mobile-matrix-a',
        resourceId: String(adminId),
        createdAt: now - 1_000,
        updatedAt: now,
      },
      {
        id: 'mobile-matrix-b',
        resourceId: 'legacy-matrix',
        createdAt: now - 2_000,
        updatedAt: now - 1_000,
      },
    ],
    previews: new Map([
      [
        'mobile-matrix-a',
        {
          preview: 'Mobile matrix thread A',
          previewFull: 'Mobile matrix thread A',
          messageCount: 2,
        },
      ],
      [
        'mobile-matrix-b',
        {
          preview: 'Mobile matrix thread B',
          previewFull: 'Mobile matrix thread B',
          messageCount: 1,
        },
      ],
    ]),
  })
}

async function cleanGridFixtures(): Promise<void> {
  __setTestChatlogFixtures(undefined)
  await pool.query('DELETE FROM appointoffering WHERE day = ANY($1::bigint[])', [
    offeringFixtureDays,
  ])
  await pool.query('DELETE FROM appointments WHERE title LIKE $1', [`${TOKEN}%`])
  await pool.query('DELETE FROM lists WHERE title LIKE $1', [`${TOKEN}%`])
  await pool.query('DELETE FROM webhook_requests WHERE source_ip = $1', [TOKEN])
}

describe('mobile route matrix', () => {
  before(async () => {
    await initializeAppDatabase()
    await seedGridFixtures()
  })

  after(async () => {
    await cleanGridFixtures()
  })

  for (let pageCase of CASES) {
    it(`${pageCase.name} fits a 390px viewport`, async (t) => {
      let page = await openAdminPage(t)
      await assertMobilePage(page, pageCase)
      if (pageCase.table) {
        await assertMobileCards(page, pageCase.table)
      }
    })
  }
})
