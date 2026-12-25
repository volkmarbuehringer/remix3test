import { isNull, sql } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { appointofferings, clients, messages, offeringConfigs, resources, users } from './schema.ts'
import { hashPassword } from '../utils/password-hash.ts'
import { requireEnv } from '../config.ts'

interface SeedOptions {
  /**
   * Seed the demo dataset (customer account, messages, clients, resources,
   * offerings). Defaults to {@link shouldSeedDemoData}.
   */
  demoData?: boolean
}

/**
 * Whether the demo dataset may be written.
 *
 * Development and test always seed the demo rows (the test suite and the local
 * login flow depend on them). Production only seeds them when
 * `SEED_DEMO_DATA` is explicitly enabled — a production first boot should
 * create the bootstrap admin, not 200 demo clients.
 */
export function shouldSeedDemoData(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  demoFlag: string | undefined = process.env.SEED_DEMO_DATA,
): boolean {
  if (nodeEnv !== 'production') return true
  let value = demoFlag?.trim().toLowerCase()
  return value === '1' || value === 'true' || value === 'yes' || value === 'on'
}

/**
 * Idempotent seed. Runs in one transaction under a Postgres advisory lock so
 * concurrent cold boots cannot both pass the emptiness checks and duplicate
 * rows: the lock serializes them, the second transaction then sees the first
 * one's committed data.
 */
export async function seed(database: Database, options: SeedOptions = {}): Promise<void> {
  let demoData = options.demoData ?? shouldSeedDemoData()
  await database.transaction(async (tx) => {
    await tx.exec(`SELECT pg_advisory_xact_lock(hashtext('newapp:seed'))`)
    await seedRows(tx, demoData)
  })
}

async function seedRows(db: Database, demoData: boolean): Promise<void> {
  let usersCount = Number(await db.count(users))
  if (usersCount === 0) {
    let adminPassword = requireEnv(
      'SEED_ADMIN_PASSWORD',
      'SEED_ADMIN_PASSWORD environment variable is required for seeding. ' +
        'Set it in .env to a strong password (min 12 chars).',
    )
    let userRows = [
      {
        email: 'admin@newapp.com',
        password_hash: await hashPassword(adminPassword),
        name: 'Admin User',
        role: 'admin',
        email_verified: 1,
        token_version: 1,
        created_at: new Date('2024-01-15').getTime(),
      },
    ]
    if (demoData) {
      let userPassword = requireEnv(
        'SEED_USER_PASSWORD',
        'SEED_USER_PASSWORD environment variable is required for demo seeding. ' +
          'Set it in .env to a strong password (min 12 chars).',
      )
      userRows.push({
        email: 'user@newapp.com',
        password_hash: await hashPassword(userPassword),
        name: 'John Doe',
        role: 'customer',
        email_verified: 1,
        token_version: 1,
        created_at: new Date('2024-03-01').getTime(),
      })
    }
    await db.createMany(users, userRows)
    console.log(demoData ? '✅ Seeded 2 default users' : '✅ Seeded bootstrap admin user')
  } else {
    console.log('ℹ️ Skipping seed, users already present')
  }

  if (!demoData) {
    console.log('ℹ️ Demo data seeding disabled (SEED_DEMO_DATA); bootstrap users only')
    return
  }

  let messagesCount = Number(await db.count(messages, { where: isNull('deleted_at') }))
  if (messagesCount === 0) {
    let adminUser = await db.findOne(users, { where: { email: 'admin@newapp.com' } })
    if (adminUser) {
      await db.createMany(messages, [
        {
          sender_id: adminUser.id,
          content: 'Welcome to the newapp message board!',
          created_at: new Date('2025-01-01').getTime(),
        },
        {
          sender_id: adminUser.id,
          content: 'This is a public message from the admin team.',
          created_at: new Date('2025-01-02').getTime(),
        },
        {
          sender_id: adminUser.id,
          content: 'Stay tuned for more updates!',
          created_at: new Date('2025-01-03').getTime(),
        },
      ])
      console.log('✅ Seeded 3 demo messages')
    }
  } else {
    console.log('ℹ️ Skipping messages seed, messages already present')
  }

  let clientsCount = Number(await db.count(clients, { where: isNull('deleted_at') }))
  if (clientsCount === 0) {
    // The controller only accepts 2026 registration dates. Spread the 200
    // rows from 1 Jan 2026 up to today (clamped to the 2026 calendar) so the
    // whole seed stays editable; the old 3-day step reached back into 2025.
    let yearStart = Date.UTC(2026, 0, 1)
    let yearEnd = Date.UTC(2026, 11, 31)
    let latest = Math.min(Math.max(Date.now(), yearStart), yearEnd)
    let span = latest - yearStart
    let clientRows = Array.from({ length: 200 }, (_, i) => {
      let role = (['Admin', 'Editor', 'Viewer'] as const)[i % 3]
      return {
        name: `User ${String(i + 1).padStart(3, '0')}`,
        email: `user${i + 1}@example.com`,
        ...(role !== undefined ? { role } : {}),
        status: i % 4 === 0 ? 'Inactive' : 'Active',
        registered: latest - Math.floor((i * span) / 199),
      }
    })
    await db.createMany(clients, clientRows)
    console.log('✅ Seeded 200 clients')
  } else {
    console.log('ℹ️ Skipping client seed, clients already present')
  }

  let resourcesCount = Number(await db.count(resources))
  if (resourcesCount === 0) {
    await db.createMany(resources, [
      {
        name: 'Raum 1',
        description: 'Hauptraum mit Beamer und Whiteboard',
        capabilities:
          'Großer Behandlungsraum im Erdgeschoss.\nGeeignet für: Einzeltherapie, Paarberatung, Gruppensitzungen bis 10 Personen.\nAusstattung: Beamer, Whiteboard, WLAN, flexible Bestuhlung.\nBarrierefrei zugänglich über Rampe.',
        created_at: Date.now(),
        updated_at: Date.now(),
      },
      {
        name: 'Raum 2',
        description: 'Nebenraum für Kleingruppen',
        capabilities:
          'Ruhiger Behandlungsraum im Obergeschoss.\nGeeignet für: Einzelgespräche, Kleingruppen bis 4 Personen, Meditationssitzungen.\nAusstattung: Bequeme Sitzmöbel, dimmbare Beleuchtung, Schalldämmung.\nNicht barrierefrei (kein Aufzug).',
        created_at: Date.now(),
        updated_at: Date.now(),
      },
    ])
    console.log('✅ Seeded 2 resources: Raum 1, Raum 2')
  } else {
    console.log('ℹ️ Skipping resource seed, resources already present')
  }

  let configsCount = Number(await db.count(offeringConfigs, { where: isNull('deleted_at') }))
  if (configsCount === 0) {
    let allResources = await db.query(resources).orderBy('id', 'asc').all()
    for (let res of allResources) {
      let rules: Record<string, [number, number]> =
        res.name === 'Raum 2'
          ? { tuesday: [540, 1020], thursday: [540, 1080] }
          : { monday: [540, 1020], wednesday: [540, 1200] }
      let now = Date.now()
      await db.exec(sql`
        INSERT INTO offering_configs (resource_id, rules, created_at, updated_at)
        VALUES (${res.id}, ${JSON.stringify(rules)}::jsonb, ${now}, ${now})
      `)
    }
    console.log(`✅ Seeded ${allResources.length} offering config(s)`)
  } else {
    console.log('ℹ️ Skipping offering config seed, configs already present')
  }

  let offeringsCount = Number(await db.count(appointofferings, { where: isNull('deleted_at') }))
  if (offeringsCount === 0) {
    let firstResource = (await db.query(resources).orderBy('id', 'asc').all())[0]
    if (firstResource) {
      let now = new Date()
      let dayOfWeek = now.getUTCDay() || 7
      let monday = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - dayOfWeek + 1),
      )
      let mondayMs = monday.getTime()

      for (let i = 0; i < 5; i++) {
        let dayMs = mondayMs + i * 86_400_000
        let timestamp = Date.now()
        await db.exec(sql`
          INSERT INTO appointoffering (day, resource_id, during, created_at, updated_at)
          VALUES (${dayMs}::bigint, ${firstResource.id}, int4range(480, 1080, '[)'), ${timestamp}, ${timestamp})
        `)
      }
      console.log('✅ Seeded 5 demo offerings (Mon–Fri 8:00–18:00)')
    }
  } else {
    console.log('ℹ️ Skipping offering seed, offerings already present')
  }
}
