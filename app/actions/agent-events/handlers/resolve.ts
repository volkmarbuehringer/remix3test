import type { EventHandler, BaseEvent } from '../event-bus.ts'
import { db } from '../../../db.ts'
import { sql } from 'remix/data-table'
import { z } from 'zod/v4'
import { queryRow, queryRows } from '../../../data/rows.ts'
import { INTENTS } from '../intents.ts'
import { parseId } from '../../../utils/ids.ts'

function parseTargetId(query: string): number | undefined {
  let targetId = parseId(query)
  return targetId !== undefined && targetId > 0 ? targetId : undefined
}

type Aborted = { aborted: true }

async function resolveTargetUser(
  query: string,
  signal?: AbortSignal,
): Promise<{ targetUserId: number } | { error: string } | Aborted> {
  if (signal?.aborted) return { aborted: true }
  try {
    let targetId = parseTargetId(query)
    if (targetId !== undefined) {
      let result = await db.exec(sql`SELECT id FROM users WHERE id = ${targetId}`)
      if (signal?.aborted) return { aborted: true }
      if ((result.rows ?? [])[0]) return { targetUserId: targetId }
      return { error: `User with ID ${targetId} not found` }
    }
    let pattern = `%${query}%`
    let rows = await queryRows(
      db,
      sql`SELECT id, name, email FROM users WHERE name ILIKE ${pattern} OR email ILIKE ${pattern} ORDER BY name`,
      z.object({ id: z.number(), name: z.string(), email: z.string() }),
      { signal },
    )
    if (signal?.aborted) return { aborted: true }
    if (rows.length === 0) return { error: `No user found matching "${query}"` }
    let names = rows.map((r) => `${r.name} (${r.email})`).join(', ')
    if (rows.length > 1)
      return { error: `Multiple users match "${query}": ${names}. Please be more specific.` }
    return { targetUserId: rows[0]!.id }
  } catch (err) {
    if (signal?.aborted) return { aborted: true }
    console.error('[resolveTargetUser] database error:', err)
    return { error: 'An internal error occurred while looking up the user.' }
  }
}

async function resolveResource(
  query: string,
  signal?: AbortSignal,
): Promise<{ resourceId: number } | { error: string } | Aborted> {
  if (signal?.aborted) return { aborted: true }
  try {
    let targetId = parseTargetId(query)
    if (targetId !== undefined) {
      let result = await db.exec(sql`SELECT id FROM resources WHERE id = ${targetId}`)
      if (signal?.aborted) return { aborted: true }
      if ((result.rows ?? [])[0]) return { resourceId: targetId }
      return { error: `Resource with ID ${targetId} not found` }
    }
    let pattern = `%${query}%`
    let rows = await queryRows(
      db,
      sql`SELECT id, name FROM resources WHERE name ILIKE ${pattern} ORDER BY name`,
      z.object({ id: z.number(), name: z.string() }),
      { signal },
    )
    if (signal?.aborted) return { aborted: true }
    if (rows.length === 0) return { error: `No resource found matching "${query}"` }
    let names = rows.map((r) => r.name).join(', ')
    if (rows.length > 1)
      return { error: `Multiple resources match "${query}": ${names}. Please be more specific.` }
    return { resourceId: rows[0]!.id }
  } catch (err) {
    if (signal?.aborted) return { aborted: true }
    console.error('[resolveResource] database error:', err)
    return { error: 'An internal error occurred while looking up the resource.' }
  }
}

async function resolveUserEmail(userId: number, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) return ''
  try {
    let row = await queryRow(
      db,
      sql`SELECT email FROM users WHERE id = ${userId}`,
      z.object({ email: z.string() }),
      { signal },
    )
    return row?.email ?? ''
  } catch {
    return ''
  }
}

const ACTIONABLE_INTS: Set<string> = new Set([
  INTENTS.CANCEL_USER,
  INTENTS.LOCK_USER,
  INTENTS.UNLOCK_USER,
  INTENTS.LOOKUP_USER,
])

function resolveTargetByPattern(query: string): Record<string, unknown> {
  let targetId = parseTargetId(query)
  if (targetId !== undefined) {
    return { targetUserId: targetId, targetQuery: query }
  }
  if (query.includes('@')) {
    return { targetEmail: query, targetQuery: query }
  }
  return { targetName: query, targetQuery: query }
}

export const resolveHandler: EventHandler = {
  name: 'resolve',
  eventType: 'intent.classified',
  async handle(event, emit, signal) {
    if (signal?.aborted) return
    let e = event as BaseEvent & { type: 'intent.classified' }
    let targetQuery = String(e.params.targetQuery || '').trim()

    if (!targetQuery) {
      emit({
        type: 'entities.notfound',
        intent: e.intent,
        error: 'No target specified. Please provide a user name, email, or ID.',
      })
      return
    }

    if (e.intent === INTENTS.DELETE_APPOINTMENTS) {
      let resourceQuery = String(e.params.resourceQuery || '').trim()
      if (!resourceQuery) {
        emit({
          type: 'entities.notfound',
          intent: e.intent,
          error: 'Which resource? Please specify a resource name or ID.',
        })
        return
      }
      let userResolved = await resolveTargetUser(targetQuery, signal)
      if ('aborted' in userResolved || signal?.aborted) return
      if ('error' in userResolved) {
        emit({ type: 'entities.notfound', intent: e.intent, error: userResolved.error })
        return
      }
      let resourceResolved = await resolveResource(resourceQuery, signal)
      if ('aborted' in resourceResolved || signal?.aborted) return
      if ('error' in resourceResolved) {
        emit({ type: 'entities.notfound', intent: e.intent, error: resourceResolved.error })
        return
      }
      let targetEmail = await resolveUserEmail(userResolved.targetUserId, signal)
      if (signal?.aborted) return
      emit({
        type: 'entities.resolved',
        intent: e.intent,
        params: e.params,
        resolved: {
          targetUserId: userResolved.targetUserId,
          targetEmail,
          resourceId: resourceResolved.resourceId,
          targetQuery,
          resourceQuery,
        },
        adminUserId: e.adminUserId,
        adminEmail: e.adminEmail,
      })
      return
    }

    if (ACTIONABLE_INTS.has(e.intent)) {
      let resolved = await resolveTargetUser(targetQuery, signal)
      if ('aborted' in resolved || signal?.aborted) return
      if ('error' in resolved) {
        emit({ type: 'entities.notfound', intent: e.intent, error: resolved.error })
        return
      }
      emit({
        type: 'entities.resolved',
        intent: e.intent,
        params: e.params,
        resolved: { targetUserId: resolved.targetUserId, targetQuery },
        adminUserId: e.adminUserId,
        adminEmail: e.adminEmail,
      })
      return
    }

    emit({
      type: 'entities.resolved',
      intent: e.intent,
      params: e.params,
      resolved: resolveTargetByPattern(targetQuery),
      adminUserId: e.adminUserId,
      adminEmail: e.adminEmail,
    })
  },
}
