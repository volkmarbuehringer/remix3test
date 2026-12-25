import { sql, type Database } from 'remix/data-table'
import { z } from 'zod/v4'

import { getTodayUtcMidnight } from '../utils/date-utils.ts'
import { queryRows, int8Aggregate } from './rows.ts'
import { countPastOfferings } from './offerings-queries.ts'

export interface DashboardStats {
  /** Appointments whose date is on/after today (pending / upcoming). */
  appointmentsPending: number
  /** Appointments whose date is before today (expired / past). */
  appointmentsExpired: number
  /** Number of configured offering slots (appointoffering rows). */
  offerings: number
  /** Number of resources. */
  resources: number
  /** Number of offering-config rulesets (one per resource). */
  offeringConfigs: number
  /** Offerings whose day is before today — the delete-past maintenance target. */
  offeringsPast: number
}

async function toCount(db: Database, query: string): Promise<number> {
  let rows = await queryRows(db, query, z.object({ count: int8Aggregate }))
  return rows[0]?.count ?? 0
}

/**
 * Aggregate the at-a-glance numbers shown on the `/verwaltung` dashboard. A
 * single query covers both appointment buckets so the count stays consistent;
 * the remaining tables are simple cardinality reads.
 */
export async function countDashboardStats(db: Database): Promise<DashboardStats> {
  let todayMidnight = getTodayUtcMidnight()

  let apptRows = await queryRows(
    db,
    sql`SELECT
       COUNT(*) FILTER (WHERE date >= ${todayMidnight}) AS pending,
       COUNT(*) FILTER (WHERE date < ${todayMidnight}) AS expired
     FROM appointments
     WHERE deleted_at IS NULL`,
    z.object({ pending: int8Aggregate, expired: int8Aggregate }),
  )
  let apptRow = apptRows[0]

  // The four cardinality reads are independent; run them together instead of
  // serially so the dashboard's TTFB is one query round-trip, not four.
  let [offerings, resources, offeringConfigs, offeringsPast] = await Promise.all([
    toCount(db, 'SELECT COUNT(*) AS count FROM appointoffering WHERE deleted_at IS NULL'),
    toCount(db, 'SELECT COUNT(*) AS count FROM resources'),
    toCount(db, 'SELECT COUNT(*) AS count FROM offering_configs WHERE deleted_at IS NULL'),
    countPastOfferings(db),
  ])

  return {
    appointmentsPending: apptRow?.pending ?? 0,
    appointmentsExpired: apptRow?.expired ?? 0,
    offerings,
    resources,
    offeringConfigs,
    offeringsPast,
  }
}
