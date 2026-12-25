import { clientEntry, css, type Handle } from 'remix/component'

import { theme } from './theme/theme.ts'

type ConnectionState = 'connecting' | 'connected' | 'disconnected' | 'reconnecting'

interface ConnectionIndicatorProps {
  url: string
  /** How to reload when an 'invalidate' event is received.
   *  'frame' (default) calls handle.frame.reload() — for pages inside a Frame.
   *  'window' calls window.location.reload() — for standalone pages. */
  reloadMode?: 'frame' | 'window'
  /** Optional list of URL search param names. When any of these params
   *  are present in the current URL, invalidate events will NOT trigger
   *  a reload (e.g., skip reload during editing). */
  skipReloadParams?: string[]
}

/**
 * Client-side SSE connection status indicator.
 *
 * Renders a colored dot + status text reflecting the current state of
 * an `EventSource` subscription. The component automatically cleans up
 * the connection when removed from the DOM.
 *
 * @example
 * ```tsx
 * <div mix={containerStyle}>
 *   <ConnectionIndicator url="/admin/messages/subscribe" />
 * </div>
 * ```
 */
export const ConnectionIndicator = clientEntry(
  import.meta.url,
  function ConnectionIndicator(handle: Handle<ConnectionIndicatorProps>) {
    let state: ConnectionState = 'connecting'
    let eventSource: EventSource | null = null
    // The EventSource URL is the subscription this entry opened; a frame reload keeps the
    // entry (and its connection) alive, so the endpoint is fixed for the entry's lifetime.
    // Configuration that can change with the server render is read from `handle.props` at
    // event time instead of being snapshotted here (guide 07 §"Name and reload frames":
    // setup state survives while props refresh).
    let subscriptionUrl = handle.props.url

    // Post-hydration setup: establish the SSE connection
    handle.queueTask(() => {
      if (handle.signal.aborted || !subscriptionUrl) return

      eventSource = new EventSource(subscriptionUrl)

      eventSource.addEventListener(
        'open',
        () => {
          state = 'connected'
          void handle.update()
        },
        { signal: handle.signal },
      )

      eventSource.addEventListener(
        'connected',
        () => {
          state = 'connected'
          void handle.update()
        },
        { signal: handle.signal },
      )

      eventSource.addEventListener(
        'invalidate',
        () => {
          let reloadMode = handle.props.reloadMode ?? 'frame'
          let skipReloadParams = handle.props.skipReloadParams ?? []
          // An inline undo notice is one-shot server state tied to the current
          // grid render; reloading here would drop the notice and its focus.
          // The submit itself also broadcasts invalidation, so skip while that
          // delete/restore navigation is settling.
          if (
            document.querySelector('tr[data-undo-notice]') ||
            document.documentElement.hasAttribute('data-undo-navigation')
          ) {
            return
          }
          // Skip reload if any guard params are present (e.g., editing, creating)
          if (skipReloadParams.length > 0) {
            let params = new URLSearchParams(window.location.search)
            for (let p of skipReloadParams) {
              if (params.has(p)) return
            }
          }
          // An invalidate event signals that data has changed on the server.
          // Reload according to the reloadMode: window reload for standalone
          // pages, frame reload for pages inside a Remix Frame.
          if (reloadMode === 'window') {
            window.location.reload()
          } else {
            handle.frame.reload().catch(() => {})
          }
        },
        { signal: handle.signal },
      )

      eventSource.addEventListener(
        'error',
        () => {
          // EventSource auto-reconnects; show reconnecting on error.
          // If readyState is CLOSED, it won't auto-reconnect.
          if (eventSource?.readyState === EventSource.CLOSED) {
            state = 'disconnected'
          } else {
            state = 'reconnecting'
          }
          void handle.update()
        },
        { signal: handle.signal },
      )

      // Clean up the EventSource when this entry is removed from the DOM
      handle.signal.addEventListener('abort', () => {
        eventSource?.close()
        eventSource = null
      })
    })

    return () => {
      let { stateText, dotColor, pulse } = getStateStyles(state)

      return (
        <div
          mix={indicatorContainerStyle}
          aria-live="polite"
          aria-label={`SSE-Verbindung: ${stateText}`}
        >
          <span
            mix={[
              dotStyle,
              css({
                background: dotColor,
                animation: pulse ? `sse-pulse 1.5s ease-in-out infinite` : 'none',
              }),
            ]}
          />
          <span mix={stateTextStyle}>{stateText}</span>
        </div>
      )
    }
  },
)

function getStateStyles(state: ConnectionState): {
  stateText: string
  dotColor: string
  pulse: boolean
} {
  switch (state) {
    case 'connected':
      return { stateText: 'Verbunden', dotColor: theme.colors.success.foreground, pulse: true }
    case 'connecting':
      return { stateText: 'Verbinde…', dotColor: theme.colors.warning.foreground, pulse: true }
    case 'reconnecting':
      return {
        stateText: 'Verbinde erneut…',
        dotColor: theme.colors.warning.foreground,
        pulse: true,
      }
    default:
      return {
        stateText: 'Getrennt',
        dotColor: theme.colors.action.danger.background,
        pulse: false,
      }
  }
}

// ── Styles ──

const indicatorContainerStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.space.sm,
  padding: `${theme.space.xs} ${theme.space.md}`,
  borderRadius: theme.radius.full,
  fontSize: theme.fontSize.xs,
  lineHeight: theme.lineHeight.none,
  fontWeight: theme.fontWeight.medium,
  whiteSpace: 'nowrap',
})

const dotStyle = css({
  display: 'inline-block',
  width: theme.space.sm,
  height: theme.space.sm,
  borderRadius: theme.radius.full,
  flexShrink: 0,
})

const stateTextStyle = css({
  color: 'inherit',
})
