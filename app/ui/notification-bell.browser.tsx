import * as tooltip from '@remix-run/ui/tooltip'
import { clientEntry, css, type Handle } from 'remix/component'
import { theme } from './theme/theme.ts'
import { Tooltip } from './theme/tooltip.tsx'

interface NotificationBellProps {
  /** Per-user SSE endpoint that pushes a `new` event when a notification lands. */
  eventsUrl: string
  /** JSON endpoint returning `{ count }` for the current user's unread notifications. */
  unreadCountUrl: string
  /** Inbox page link the bell navigates to. */
  inboxUrl: string
}

/**
 * Bell + unread badge in the main nav.
 *
 * Subscribes to the per-user notification SSE channel and bumps the badge on a
 * live `new` event — no page reload. The initial count is fetched from
 * `unreadCountUrl` on mount so the badge is correct on a fresh page load, then
 * kept live by the stream. A `read` event (marking one/all notifications read)
 * triggers a refetch because the bell survives the inbox's soft navigation and
 * would otherwise keep the mount-time count.
 */
export const NotificationBell = clientEntry(
  import.meta.url + '#NotificationBell',
  function NotificationBellEntry(handle: Handle<NotificationBellProps>) {
    let count = 0
    let syncToken = 0
    let eventSource: EventSource | null = null
    let started = false

    function syncCount() {
      let { unreadCountUrl } = handle.props
      if (!unreadCountUrl) return
      // Ignore superseded responses: a `new` event can land while a read-event
      // refetch is in flight, and the older count must not overwrite it. The
      // fetch follows the entry lifetime, and a disposed entry never applies a
      // late result (guide 14 §"Match component cleanup to the work's lifetime").
      let token = ++syncToken
      fetch(unreadCountUrl, { signal: handle.signal })
        .then((r) => r.json())
        .then((data) => {
          if (token !== syncToken || handle.signal.aborted) return
          count = typeof data?.count === 'number' ? data.count : 0
          void handle.update()
        })
        .catch(() => {})
    }

    handle.queueTask(() => {
      if (handle.signal.aborted || started) return
      started = true

      syncCount()

      let { eventsUrl } = handle.props
      if (!eventsUrl || typeof EventSource === 'undefined') return
      eventSource = new EventSource(eventsUrl)
      eventSource.addEventListener(
        'new',
        () => {
          count++
          void handle.update()
          // Reconcile: a read refetch started before this event would otherwise
          // settle on a pre-new count.
          syncCount()
        },
        { signal: handle.signal },
      )
      eventSource.addEventListener('read', () => syncCount(), { signal: handle.signal })
      handle.signal.addEventListener('abort', () => {
        eventSource?.close()
        eventSource = null
      })
    })

    return () => {
      let { inboxUrl } = handle.props
      return (
        <Tooltip label="Benachrichtigungen">
          <a href={inboxUrl} mix={[bellLinkCss, tooltip.trigger()]} aria-label="Benachrichtigungen">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" mix={bellSvgCss}>
              <path
                d="M12 3a5.5 5.5 0 0 0-5.5 5.5V13l-1.8 3.2A.6.6 0 0 0 5.25 17h13.5a.6.6 0 0 0 .55-.8L17.5 13V8.5A5.5 5.5 0 0 0 12 3Z"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinejoin="round"
              />
              <path
                d="M9.5 19.5a2.5 2.5 0 0 0 5 0"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
            </svg>
            {count > 0 ? (
              <span mix={badgeCss} data-bell-count>
                {count > 99 ? '99+' : count}
              </span>
            ) : null}
          </a>
        </Tooltip>
      )
    }
  },
)

const bellLinkCss = css({
  position: 'relative',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '34px',
  height: '34px',
  borderRadius: theme.radius.sm,
  color: theme.colors.text.primary,
  textDecoration: 'none',
})

const bellSvgCss = css({
  flexShrink: 0,
})

const badgeCss = css({
  position: 'absolute',
  top: '-4px',
  right: '-6px',
  minWidth: '16px',
  height: '16px',
  padding: '0 4px',
  borderRadius: theme.radius.full,
  background: theme.colors.action.primary.background,
  color: theme.colors.action.primary.foreground,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: theme.fontSize.xxxs,
  lineHeight: theme.lineHeight.none,
  fontWeight: theme.fontWeight.bold,
  textAlign: 'center',
})
