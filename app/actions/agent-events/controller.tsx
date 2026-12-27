import { createController } from 'remix/router'
import { css, type Handle } from 'remix/component'
import * as s from 'remix/data-schema'
import * as f from 'remix/data-schema/form-data'
import { requireAdmin } from '../../middleware/admin.ts'
import {
  createAbortScope,
  safeClose,
  sseErrorResponse,
  sseEvent,
  sseHeaders,
} from '../../utils/agent-sse.ts'
import {
  completeNativeForm,
  createNativeTurnGuard,
  isSseRequest,
  redirectWithFlash,
} from '../../utils/agent-chat.ts'
import { renderAdminPage } from '../../ui/admin-layout.tsx'
import { theme } from '../../ui/theme/theme.ts'
import { AgentEventsPage } from '../../ui/agent-events-page.tsx'
import { EXAMPLE_COMMANDS } from '../../ui/agent-events-log.ts'
import { routes, frames } from '../../routes.ts'
import { EventBus, type BaseEvent, MAX_MESSAGE_LENGTH } from './event-bus.ts'
import { INTENTS } from './intents.ts'
import { registerHandlers } from './register.ts'
import { getCurrentUser } from '../../utils/context.ts'
import { mastra as realMastra } from '../mastra/index.ts'
import { pipeWorkflowStream } from './workflow-sse.ts'
import {
  upsertActiveRun,
  markSuspended,
  clearActiveRun,
  findActiveRun,
  findRunById,
} from './active-run-store.ts'

// One native (no-JS) composer turn per admin at a time; see createNativeTurnGuard.
const nativeAgentEventTurns = createNativeTurnGuard()

// Injectable run-starter seam so tests can stub the Mastra workflow run without
// initializing Mastra or a real run (mirrors the __setAgent/__setExecutors
// pattern used by the handlers).
type RunStream = { runId: string; fullStream: ReadableStream<unknown> | AsyncIterable<unknown> }
type RunFactory = (
  workflowId: string,
  opts: {
    resourceId?: string
    runId?: string
    inputData?: Record<string, unknown>
    resumeData?: { confirmed: boolean }
    closeOnSuspend?: boolean
  },
) => Promise<RunStream>

const defaultRunFactory: RunFactory = async (workflowId, opts) => {
  let wf = realMastra.getWorkflow(
    workflowId as 'userManagementWorkflow' | 'deleteUserAppointmentsWorkflow',
  )
  if (opts.runId != null) {
    let run = await wf.createRun({ runId: opts.runId })
    let stream = run.resumeStream({ resumeData: opts.resumeData as { confirmed: boolean } })
    return { runId: stream.runId, fullStream: stream.fullStream }
  }
  let run = await wf.createRun({ resourceId: opts.resourceId as string })
  // getWorkflow(union) narrows run.stream's inputData to the intersection of the
  // two workflow input schemas; cast to that intersection (extra fields such as
  // the user-management `action` are stripped by the per-workflow zod schema).
  let stream = run.stream({
    inputData: opts.inputData as {
      action: 'cancel' | 'lock' | 'unlock'
      targetUserId: number
      resourceId: number
      adminUserId: number
      adminEmail: string
    },
    ...(opts.closeOnSuspend !== undefined ? { closeOnSuspend: opts.closeOnSuspend } : {}),
  })
  return { runId: stream.runId, fullStream: stream.fullStream }
}

let _runFactory: RunFactory = defaultRunFactory
export function __setRunFactory(fn: RunFactory | undefined) {
  _runFactory = fn ?? defaultRunFactory
}

// Injectable run-status resolver for the reconnect snapshot verification, so
// tests can stub Mastra storage (mirrors __setRunFactory). Returns the live
// snapshot status plus the suspended step's payload/id when the run suspended.
type RunSnapshot = {
  status: string
  stepId?: string | undefined
  suspendPayload?: Record<string, unknown> | undefined
}
type RunStatusResolver = (workflowId: string, runId: string) => Promise<RunSnapshot | null>

const defaultRunStatusResolver: RunStatusResolver = async (workflowId, runId) => {
  let wf = realMastra.getWorkflow(
    workflowId as 'userManagementWorkflow' | 'deleteUserAppointmentsWorkflow',
  )
  let run = await wf.getWorkflowRunById(runId)
  if (!run) return null
  // The snapshot's steps retain the suspended step's payload (see
  // workflow-event-processor cleanStepResult); fall back to the index row.
  let stepId: string | undefined
  let suspendPayload: Record<string, unknown> | undefined
  for (let [id, step] of Object.entries((run.steps as Record<string, unknown>) ?? {})) {
    let st = step as { status?: string; suspendPayload?: Record<string, unknown> }
    if (st?.status === 'suspended') {
      stepId = id
      suspendPayload = st.suspendPayload
      break
    }
  }
  return { status: run.status, stepId, suspendPayload }
}

let _runStatusResolver: RunStatusResolver = defaultRunStatusResolver
export function __setRunStatusResolver(fn: RunStatusResolver | undefined) {
  _runStatusResolver = fn ?? defaultRunStatusResolver
}

// Tracks the workflow used to start a run so a subsequent resume can re-attach
// to the correct workflow. Bounded and
// TTL-expired: a resume must never silently guess a workflow when the run is
// unknown, which would re-attach a delete run to userManagementWorkflow.
const WORKFLOW_MAP_MAX = 200
const WORKFLOW_MAP_TTL_MS = 1000 * 60 * 60 // 1 hour
const workflowRunMap = new Map<string, { workflowId: string; ts: number }>()

function recordRunWorkflow(runId: string, workflowId: string): void {
  let now = Date.now()
  for (let [k, v] of workflowRunMap) {
    if (now - v.ts > WORKFLOW_MAP_TTL_MS) workflowRunMap.delete(k)
  }
  if (workflowRunMap.size >= WORKFLOW_MAP_MAX) {
    let oldest = workflowRunMap.keys().next().value
    if (oldest != null) workflowRunMap.delete(oldest)
  }
  workflowRunMap.set(runId, { workflowId, ts: now })
}

function lookupRunWorkflow(runId: string): string | undefined {
  let entry = workflowRunMap.get(runId)
  if (!entry) return undefined
  if (Date.now() - entry.ts > WORKFLOW_MAP_TTL_MS) {
    workflowRunMap.delete(runId)
    return undefined
  }
  return entry.workflowId
}

const exampleChipStyle = css({
  padding: '0.4rem 0.75rem',
  borderRadius: theme.radius.full,
  border: `1px solid ${theme.colors.border.default}`,
  background: theme.surface.lvl0,
  color: theme.colors.text.secondary,
  fontFamily: theme.fontFamily.mono,
  fontSize: theme.fontSize.xs,
  cursor: 'pointer',
  '&:hover': {
    borderColor: theme.colors.action.primary.background,
    color: theme.colors.brand.accent,
    background: theme.surface.lvl1,
  },
})

function AgentEventsEmptyState(_handle: Handle) {
  return () => (
    <div
      mix={css({
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
        gap: theme.space.md,
        padding: theme.space.xl,
        textAlign: 'center',
      })}
    >
      <svg
        width="44"
        height="44"
        viewBox="0 0 24 24"
        fill="none"
        stroke={theme.colors.text.muted}
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
      </svg>
      <div
        mix={css({
          fontSize: theme.fontSize.md,
          fontWeight: theme.fontWeight.semibold,
          color: theme.colors.text.primary,
        })}
      >
        Noch keine Agent-Events
      </div>
      <p
        mix={css({
          margin: 0,
          maxWidth: '26rem',
          fontSize: theme.fontSize.sm,
          lineHeight: theme.lineHeight.relaxed,
          color: theme.colors.text.muted,
        })}
      >
        Sende unten einen Befehl, um die Event-Pipeline zu beobachten — Eingabevalidierung,
        Absichtserkennung, Entitätsauflösung und Bestätigungsschritte erscheinen hier.
      </p>
      <div
        mix={css({
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          gap: theme.space.xs,
          marginTop: theme.space.sm,
          maxWidth: '30rem',
        })}
      >
        {EXAMPLE_COMMANDS.map((command) => (
          <button key={command} type="button" data-agent-command={command} mix={exampleChipStyle}>
            {command}
          </button>
        ))}
      </div>
    </div>
  )
}

// ── Prompt validation ────────────────────────────────────────────────

/**
 * The agent-prompt message field.
 *
 * There is deliberately no `s.defaulted` fallback: `s.defaulted` returns its
 * default without running the wrapped schema, so a *missing* field would parse
 * as `''` and fall into the SSE pipeline instead of failing fast like the
 * pre-schema code did. Without it, a missing field fails the `s.string()` type
 * check, which `promptIssueMessage` maps back to "Nachricht ist erforderlich".
 *
 * Length is checked against the untrimmed value first, then the value is
 * trimmed — so the two canonical failure messages surface in the same order as
 * the original hand-rolled checks. Exported for the schema's regression tests
 * (`prompt-schema.test.ts`).
 */
export const promptSchema = f.object({
  message: f.field(
    s
      .string()
      .refine(
        (value) => value.length <= MAX_MESSAGE_LENGTH,
        `Nachricht ist zu lang (max. ${MAX_MESSAGE_LENGTH} Zeichen)`,
      )
      .transform((value) => value.trim())
      .refine((value) => value.length > 0, 'Nachricht ist erforderlich'),
  ),
})

/**
 * Maps a `promptSchema` issue to one of the two canonical messages the
 * documented error contract promises. Schema-level type failures (a missing or
 * non-string `message` field) surface their generic messages ("Expected
 * string", "Expected text field") to admins, so they are folded into
 * "Nachricht ist erforderlich" here instead.
 */
export function promptIssueMessage(first: string | undefined): string {
  return first === 'Nachricht ist erforderlich' || first?.startsWith('Nachricht ist zu lang')
    ? first
    : 'Nachricht ist erforderlich'
}

export default createController(routes.admin.agentEvents, {
  middleware: [requireAdmin()],

  actions: {
    async index(context) {
      return renderAdminPage(context.render, 'agentevents', <AgentEventsPage />)
    },

    async panel(context) {
      return context.render(<AgentEventsEmptyState />)
    },

    async action(context) {
      let native = !isSseRequest(context.request)
      let redirectTo = routes.admin.agentEvents.index.href()
      let parsed = s.parseSafe(promptSchema, context.formData)
      if (!parsed.success) {
        let issue = promptIssueMessage(parsed.issues[0]?.message)
        if (native) return redirectWithFlash(context, { ok: false, message: issue, redirectTo })
        return sseErrorResponse(issue, 400)
      }
      let message = parsed.value.message

      let user = getCurrentUser()
      // The stream owns a scope so a cancelled body stops the event pipeline
      // and the underlying workflow instead of leaving it running.
      let scope = createAbortScope(context.request.signal)
      let body = new ReadableStream({
        start: async (controller) => {
          let bus = new EventBus()
          registerHandlers(bus)
          let initialEvent: BaseEvent = {
            type: 'request.received',
            message,
            adminUserId: user.id,
            adminEmail: user.email,
          }

          for await (let event of bus.run(initialEvent, scope.signal)) {
            if (scope.signal.aborted) break

            switch (event.type) {
              case 'request.validated':
                controller.enqueue(
                  sseEvent('status', { text: 'Eingabe validiert', kind: 'success' }),
                )
                break

              case 'request.invalid':
                controller.enqueue(sseEvent('agent-error', { error: event.error }))
                safeClose(controller)
                return

              case 'intent.classified':
                controller.enqueue(
                  sseEvent('status', {
                    text: `Absicht erkannt: ${event.intent}`,
                    kind: 'success',
                  }),
                )
                break

              case 'intent.unclear':
                controller.enqueue(sseEvent('message', { text: event.text }))
                controller.enqueue(sseEvent('complete', {}))
                safeClose(controller)
                return

              case 'entities.resolved':
                controller.enqueue(
                  sseEvent('status', { text: 'Entitäten aufgelöst', kind: 'success' }),
                )
                break

              case 'entities.notfound':
                controller.enqueue(
                  sseEvent('navigate', {
                    href:
                      event.intent === INTENTS.DELETE_APPOINTMENTS
                        ? routes.verwaltung.appointments.index.href()
                        : routes.admin.users.index.href(),
                    target: frames.agentEventsPanel,
                    history: 'push',
                  }),
                )
                controller.enqueue(sseEvent('message', { text: event.error }))
                controller.enqueue(sseEvent('complete', {}))
                safeClose(controller)
                return

              case 'workflow.requested': {
                controller.enqueue(
                  sseEvent('navigate', {
                    href: event.navigate.href,
                    target: event.navigate.target,
                    history: 'push',
                  }),
                )
                let input = event.input as Record<string, unknown>
                let targetUserId = Number(input.targetUserId || 0)
                let inputData = {
                  action: input.action as 'cancel' | 'lock' | 'unlock' | 'delete-resource',
                  targetUserId,
                  resourceId: Number(input.resourceId || 0),
                  adminUserId: Number(input.adminUserId || 0),
                  adminEmail: String(input.adminEmail || ''),
                }
                try {
                  let { runId, fullStream } = await _runFactory(event.workflowId, {
                    resourceId: String(targetUserId),
                    inputData,
                    closeOnSuspend: false,
                  })
                  recordRunWorkflow(runId, event.workflowId)
                  await upsertActiveRun(user.id, {
                    runId,
                    workflowId: event.workflowId,
                    status: 'running',
                  })
                  controller.enqueue(sseEvent('start', { runId, workflowId: event.workflowId }))
                  await pipeWorkflowStream(fullStream, controller, scope.signal, {
                    includeReport: false,
                    runId,
                    workflowId: event.workflowId,
                    onRunState: (state) => {
                      if (state.phase === 'suspended') {
                        return markSuspended(user.id, runId, state.stepId, state.suspendPayload)
                      }
                      if (
                        state.phase === 'finished' ||
                        state.phase === 'error' ||
                        state.phase === 'canceled'
                      ) {
                        return clearActiveRun(user.id, runId)
                      }
                      return undefined
                    },
                  })
                } catch (err) {
                  console.error('[agentEvents] start workflow error:', err)
                  try {
                    controller.enqueue(
                      sseEvent('agent-error', {
                        error: 'Workflow konnte nicht gestartet werden',
                      }),
                    )
                  } catch {
                    /* already errored */
                  }
                  safeClose(controller)
                }
                return
              }

              case 'navigate':
                controller.enqueue(
                  sseEvent('navigate', {
                    href: event.href,
                    target: event.target,
                    history: 'push',
                  }),
                )
                break

              case 'message':
                controller.enqueue(sseEvent('message', { text: event.text }))
                controller.enqueue(sseEvent('complete', {}))
                safeClose(controller)
                return
            }
          }

          if (!scope.signal.aborted) controller.enqueue(sseEvent('complete', {}))
          safeClose(controller)
        },
        cancel() {
          scope.abort()
          scope.cleanup()
        },
      })

      let run = () => new Response(body, { headers: sseHeaders() })
      if (native) {
        if (!nativeAgentEventTurns.tryBegin(user.id)) {
          return redirectWithFlash(context, {
            ok: false,
            message: 'Nachricht wird bereits verarbeitet.',
            redirectTo,
          })
        }
        try {
          return await completeNativeForm(context, run, {
            success: 'Nachricht gesendet.',
            error: 'Nachricht konnte nicht gesendet werden.',
            redirectTo,
          })
        } finally {
          nativeAgentEventTurns.end(user.id)
        }
      }
      return run()
    },

    async resume(context) {
      let runId = context.formData.get('runId')?.toString()
      if (!runId) {
        return sseErrorResponse('Missing runId', 400)
      }
      let confirmed = context.formData.get('confirmed')?.toString() === 'true'
      let adminId = getCurrentUser().id
      // Resolve the workflow for THIS run id from the durable index (not the
      // admin's current active run — that may have moved to a newer run).
      let runRow = await findRunById(runId)
      // Only enforce ownership when the run is indexed; a run with no index row
      // (pre-reconnect flow) is resolved purely from the client/memory.
      if (runRow && runRow.adminUserId !== adminId) {
        return sseErrorResponse('Unknown runId: cannot determine workflow to resume', 400)
      }
      let workflowId =
        context.formData.get('workflowId')?.toString() ||
        lookupRunWorkflow(runId) ||
        runRow?.workflowId
      // Never guess a workflow: resuming an unknown run against the wrong
      // workflow (e.g. a delete run defaulted to userManagementWorkflow) would
      // silently re-attach the wrong semantics — fail fast instead.
      if (!workflowId) {
        return sseErrorResponse('Unknown runId: cannot determine workflow to resume', 400)
      }

      let scope = createAbortScope(context.request.signal)
      let body = new ReadableStream({
        start: async (controller) => {
          try {
            let { runId: outRunId, fullStream } = await _runFactory(workflowId, {
              runId,
              resumeData: { confirmed },
            })
            controller.enqueue(sseEvent('start', { runId: outRunId, workflowId }))
            await pipeWorkflowStream(fullStream, controller, scope.signal, {
              includeReport: false,
              runId,
              workflowId,
              onRunState: (state) => {
                if (state.phase === 'suspended') {
                  return markSuspended(adminId, runId, state.stepId, state.suspendPayload)
                }
                if (
                  state.phase === 'finished' ||
                  state.phase === 'error' ||
                  state.phase === 'canceled'
                ) {
                  return clearActiveRun(adminId, runId)
                }
                return undefined
              },
            })
          } catch (err) {
            console.error('[agentEvents] resume error:', err)
            try {
              controller.enqueue(sseEvent('agent-error', { error: 'Failed to resume workflow' }))
            } catch {
              /* already errored */
            }
            safeClose(controller)
          }
        },
        cancel() {
          scope.abort()
          scope.cleanup()
        },
      })

      return new Response(body, { headers: sseHeaders() })
    },

    async reconnect(context) {
      let adminId = getCurrentUser().id
      let row = await findActiveRun(adminId)
      if (!row) {
        return context.json({ status: 'none' })
      }

      // The index is a pointer; the Mastra snapshot is the source of truth.
      // Reconnect is best-effort: a resolver failure (unknown workflow, storage
      // down) must not 500 — treat the run as unavailable and clear the stale
      // pointer so a later reconnect can recover.
      let run: RunSnapshot | null
      try {
        run = await _runStatusResolver(row.workflowId, row.runId)
      } catch {
        await clearActiveRun(adminId, row.runId)
        return context.json({ status: 'none' })
      }

      if (!run) {
        // Run gone from storage entirely → truly stale.
        await clearActiveRun(adminId, row.runId)
        return context.json({ status: 'none' })
      }

      if (run.status === 'running') {
        // Still in flight (e.g. mid-flight reload before the gate): the run is
        // executing in the background and may suspend momentarily. Keep the row
        // and surface nothing yet — a later reconnect will recover it.
        return context.json({ status: 'none' })
      }

      if (run.status !== 'suspended') {
        // success / failed / canceled → stale.
        await clearActiveRun(adminId, row.runId)
        return context.json({ status: 'none' })
      }

      // The run suspended. The index payload may be NULL when the run suspended
      // after the SSE loop died (mid-flight reload), so fall back to the
      // snapshot's suspended step payload.
      let payload = row.suspendPayload ?? run.suspendPayload
      if (!payload) {
        return context.json({ status: 'none' })
      }
      return context.json({
        status: 'suspended',
        runId: row.runId,
        workflowId: row.workflowId,
        stepId: row.stepId ?? run.stepId ?? null,
        suspendPayload: payload,
      })
    },
  },
})
