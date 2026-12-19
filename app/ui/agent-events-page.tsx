import type { Handle } from 'remix/component'
import { css, Frame } from 'remix/component'
import { theme } from './theme/theme.ts'
import { routes, frames } from '../routes.ts'
import { MAX_MESSAGE_LENGTH } from '../utils/message-limits.ts'
import { examplePlaceholder } from './agent-events-log.ts'
import { AgentEventsStream } from '../assets/streams/public/agent-events-stream.tsx'
import { AgentChatShell, ChatComposer } from './agent-chat/shell.tsx'
import { agentEventsStreamStyles } from './agent-chat/stream-styles.ts'
import { tryGetCsrfToken } from './csrf-token-input.tsx'
import { FrameFallback } from './frame-fallback.browser.tsx'

const frameContainerStyle = css({
  flex: 1,
  minHeight: 0,
})

const pageHeaderStyle = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.space.md,
  padding: `${theme.space.md} ${theme.space.lg}`,
  background: theme.surface.lvl0,
  borderBottom: `1px solid ${theme.colors.border.default}`,
  flexShrink: 0,
})

const pageHeadingStyle = css({
  margin: 0,
  fontSize: theme.fontSize.xl,
  lineHeight: theme.lineHeight.tight,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.primary,
})

const confirmGateStyle = css({
  display: 'none',
  margin: '0 1rem 0.5rem',
  padding: '0.75rem 1rem',
  borderTop: `1px solid ${theme.colors.border.default}`,
  borderRight: `1px solid ${theme.colors.border.default}`,
  borderBottom: `1px solid ${theme.colors.border.default}`,
  borderLeft: `4px solid ${theme.colors.action.primary.background}`,
  borderRadius: theme.radius.md,
  background: theme.surface.lvl1,
  boxShadow: theme.shadow.sm,
  flexDirection: 'column',
  gap: '0.5rem',
})

const statusBarStyle = css({
  background: theme.surface.lvl0,
  borderTop: `1px solid ${theme.colors.border.default}`,
  display: 'flex',
  flexDirection: 'column',
  maxHeight: '14rem',
})

const statusHeaderStyle = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: '0.375rem 1rem',
  borderBottom: `1px solid ${theme.colors.border.subtle}`,
  fontSize: theme.fontSize.xxs,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.muted,
  textTransform: 'uppercase',
  letterSpacing: theme.letterSpacing.meta,
})

const statusBodyStyle = css({
  flex: 1,
  minHeight: 0,
  overflowY: 'auto',
  padding: '0.25rem 1rem 0.5rem',
  display: 'flex',
  flexDirection: 'column',
  gap: '0.125rem',
})

const clearBtnStyle = css({
  border: 'none',
  background: 'transparent',
  color: theme.colors.text.muted,
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: '1.5rem',
  fontSize: theme.fontSize.xxs,
  padding: '0.125rem 0.375rem',
  borderRadius: theme.radius.sm,
  '&:hover': { color: theme.colors.text.primary, background: theme.surface.lvl2 },
})

export function AgentEventsPage(_handle: Handle) {
  return () => (
    <AgentChatShell
      variant="fullHeight"
      header={
        <header mix={pageHeaderStyle}>
          <h1 mix={pageHeadingStyle}>Agent-Events</h1>
        </header>
      }
      composer={
        <ChatComposer
          variant="inline"
          formId="agent-events-form"
          formAction={routes.admin.agentEvents.action.href()}
          formMethod="POST"
          csrfToken={tryGetCsrfToken()}
          textareaId="agent-events-input"
          textarea={{
            name: 'message',
            rows: 2,
            required: true,
            ariaLabel: 'Nachricht an Agent-Events',
            placeholder: examplePlaceholder(),
            autoComplete: 'off',
            maxLength: MAX_MESSAGE_LENGTH,
          }}
          submitId="agent-events-submit"
          submitLabel="Senden"
          align="flex-end"
          wrapTextarea
          counter={{ id: 'ae-char-count', initial: `0 / ${MAX_MESSAGE_LENGTH}` }}
          meta="Enter zum Senden · Shift+Enter für eine neue Zeile"
        />
      }
      stream={<AgentEventsStream />}
    >
      <div
        id="agent-events-frame-container"
        data-active-frame={frames.agentEventsPanel}
        mix={[frameContainerStyle, agentEventsStreamStyles]}
      >
        <Frame
          name={frames.agentEventsPanel}
          src={routes.admin.agentEvents.panel.href()}
          fallback={<FrameFallback label="Pipeline wird geladen…" name={frames.agentEventsPanel} />}
        />
      </div>

      <div id="ae-confirm-gate" mix={confirmGateStyle} />

      <div id="ae-status-bar" mix={statusBarStyle}>
        <div mix={statusHeaderStyle}>
          <span>Aktivität</span>
          <button id="ae-clear-log" type="button" mix={clearBtnStyle}>
            Leeren
          </button>
        </div>
        <div id="ae-status-body" mix={statusBodyStyle} />
      </div>
    </AgentChatShell>
  )
}
