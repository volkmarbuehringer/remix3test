import type { Handle } from 'remix/component'
import { css } from 'remix/component'

import { routes } from '../../routes.ts'
import { theme } from '../theme/theme.ts'
import { tryGetCsrfToken } from '../csrf-token-input.tsx'
import { describeToolApproval } from './approval-copy.ts'

interface ChatApprovalFormProps {
  runId: string
  toolCallId?: string | null | undefined
  threadId?: string | null | undefined
  args?: Record<string, unknown> | null | undefined
  /** Overrides the copy derived from `args` (used by the live stream). */
  title?: string | undefined
  description?: string | undefined
}

const formStyle = css({
  padding: theme.space.lg,
  border: `2px solid ${theme.colors.action.danger.border}`,
  borderRadius: theme.radius.lg,
  background: theme.surface.lvl0,
  alignSelf: 'flex-start',
  width: '100%',
})

const titleStyle = css({
  fontWeight: theme.fontWeight.semibold,
  fontSize: theme.fontSize.lg,
  marginBottom: theme.space.md,
  color: theme.surface.dangerText,
})

const descriptionStyle = css({
  fontSize: theme.fontSize.md,
  color: theme.colors.text.secondary,
  marginBottom: theme.space.md,
  whiteSpace: 'pre-wrap',
})

const actionsStyle = css({ display: 'flex', gap: theme.space.md })

const approveStyle = css({
  padding: `${theme.space.sm} ${theme.space.xl}`,
  background: theme.colors.action.danger.background,
  color: theme.colors.action.danger.foreground,
  border: 'none',
  borderRadius: theme.radius.md,
  fontSize: theme.fontSize.md,
  cursor: 'pointer',
})

const declineStyle = css({
  padding: `${theme.space.sm} ${theme.space.xl}`,
  background: theme.surface.lvl1,
  color: 'inherit',
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.md,
  fontSize: theme.fontSize.md,
  cursor: 'pointer',
})

/**
 * The no-JS approval control for a suspended customer tool call.
 *
 * Rendered server-side on GET /chat when the pending-gate store reports a
 * suspended `tool_decision`, so the decision can be made with a plain
 * `<form method="post">` (vendor guide 11). The stream client intercepts submit
 * and switches to the SSE transport; each button carries a `formaction` so the
 * one form can approve or decline.
 */
export function ChatApprovalForm(handle: Handle<ChatApprovalFormProps>) {
  return () => {
    let { runId, toolCallId, threadId, args } = handle.props
    let copy = describeToolApproval(args)
    let title = handle.props.title ?? copy.title
    let description = handle.props.description ?? copy.description
    let token = tryGetCsrfToken()

    return (
      <form
        id="chat-approval"
        class="chat-decision-form"
        method="post"
        action={routes.chat.approve.href()}
        data-run-id={runId}
        mix={formStyle}
      >
        {token ? <input type="hidden" name="_csrf" value={token} /> : null}
        <input type="hidden" name="runId" value={runId} />
        {toolCallId ? <input type="hidden" name="toolCallId" value={toolCallId} /> : null}
        {threadId ? <input type="hidden" name="threadId" value={threadId} /> : null}
        <div mix={titleStyle}>{title}</div>
        {description ? <div mix={descriptionStyle}>{description}</div> : null}
        <div mix={actionsStyle}>
          <button
            type="submit"
            name="decision"
            value="approve"
            class="approve-btn"
            formaction={routes.chat.approve.href()}
            mix={approveStyle}
          >
            [X] Bestätigen
          </button>
          <button
            type="submit"
            name="decision"
            value="decline"
            class="decline-btn"
            formaction={routes.chat.decline.href()}
            mix={declineStyle}
          >
            [/] Ablehnen
          </button>
        </div>
      </form>
    )
  }
}
