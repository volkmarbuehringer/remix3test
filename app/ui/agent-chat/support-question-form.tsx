import type { Handle } from 'remix/component'
import { css } from 'remix/component'

import { routes } from '../../routes.ts'
import { theme } from '../theme/theme.ts'
import { tryGetCsrfToken } from '../csrf-token-input.tsx'

interface SupportQuestionFormProps {
  runId: string
  toolCallId?: string | null | undefined
  threadId?: string | null | undefined
  question: string
  options?: { label: string; description?: string }[] | null | undefined
  selectionMode: string
}

const formStyle = css({
  padding: theme.space.md,
  border: `2px solid ${theme.colors.warning.border}`,
  borderRadius: theme.radius.lg,
  background: theme.surface.lvl0,
  alignSelf: 'flex-start',
  width: '100%',
  marginTop: theme.space.sm,
})

const titleStyle = css({
  fontWeight: theme.fontWeight.semibold,
  fontSize: theme.fontSize.md,
  marginBottom: theme.space.md,
  color: theme.colors.warning.foreground,
})

const optionStyle = css({ display: 'block', margin: `${theme.space.xs} 0`, cursor: 'pointer' })
const optionDescriptionStyle = css({ opacity: 0.6, fontSize: theme.fontSize.xs })

const freeTextStyle = css({
  width: '100%',
  padding: `${theme.space.xs} ${theme.space.sm}`,
  border: `1px solid ${theme.colors.border.control}`,
  borderRadius: theme.radius.sm,
  fontSize: theme.fontSize.sm,
  boxSizing: 'border-box',
  background: theme.surface.lvl0,
  color: theme.colors.text.primary,
})

const actionsStyle = css({ marginTop: theme.space.md })

const answerStyle = css({
  padding: `${theme.space.xs} ${theme.space.lg}`,
  background: theme.colors.action.primary.background,
  color: theme.colors.action.primary.foreground,
  border: 'none',
  borderRadius: theme.radius.sm,
  fontSize: theme.fontSize.sm,
  cursor: 'pointer',
})

/**
 * The no-JS answer control for a suspended support-agent ask_user question.
 *
 * Rendered server-side on the support-agent index when the pending-gate store
 * reports a suspended question, so the answer can be submitted with a plain
 * form method="post" (vendor guide 11). The stream client intercepts submit and
 * switches to the SSE transport. A multi_select posts the answer field
 * repeatedly, which the answer action normalizes into a JSON array. Keep the
 * ids, classes and field names in sync with supportQuestionCard (the streamed
 * card).
 */
export function SupportQuestionForm(handle: Handle<SupportQuestionFormProps>) {
  return () => {
    let { runId, toolCallId, threadId, question, options, selectionMode } = handle.props
    let token = tryGetCsrfToken()
    let multi = selectionMode === 'multi_select'

    return (
      <form
        id="support-agent-question"
        class="support-agent-question-form"
        method="post"
        action={routes.admin.supportAgent.answer.href()}
        data-run-id={runId}
        mix={formStyle}
      >
        {token ? <input type="hidden" name="_csrf" value={token} /> : null}
        <input type="hidden" name="runId" value={runId} />
        {toolCallId ? <input type="hidden" name="toolCallId" value={toolCallId} /> : null}
        {threadId ? <input type="hidden" name="threadId" value={threadId} /> : null}
        <input type="hidden" name="selectionMode" value={selectionMode} />
        <div mix={titleStyle}>{question}</div>
        {options && options.length > 0 ? (
          <div id="q-options">
            {options.map((option, index) => (
              <label mix={optionStyle}>
                <input
                  type={multi ? 'checkbox' : 'radio'}
                  class="q-option"
                  name="answer"
                  value={option.label}
                  checked={!multi && index === 0}
                />{' '}
                {option.label}
                {option.description ? (
                  <span mix={optionDescriptionStyle}> — {option.description}</span>
                ) : null}
              </label>
            ))}
          </div>
        ) : (
          <input
            id="q-free-text"
            name="answer"
            type="text"
            placeholder="Antwort eingeben..."
            mix={freeTextStyle}
          />
        )}
        <div mix={actionsStyle}>
          <button type="submit" class="q-answer-btn" mix={answerStyle}>
            Antworten
          </button>
        </div>
      </form>
    )
  }
}
