import type { Handle } from 'remix/component'
import { css } from 'remix/component'
import { theme } from '../../ui/theme/theme.ts'
import { createController } from 'remix/router'
import { redirect } from 'remix/response/redirect'
import * as s from 'remix/data-schema'

import { frames, routes } from '../../routes.ts'
import { requireAuth } from '../../middleware/auth.ts'
import { getCurrentUser } from '../../utils/context.ts'
import {
  clearPageSize,
  getPageSize,
  getPageSizeOverride,
  pageSizeFormSchema,
  setPageSize,
  PAGE_SIZE_KEYS,
} from '../../utils/get-page-size.ts'
import { parseId } from '../../utils/ids.ts'
import { parseOffsetParam } from '../../utils/query-params.ts'
import { isFrameTargeted } from '../../utils/frame-target.ts'
import { FrameShell } from '../../ui/frame-shell.tsx'
import { PageSection, panelCss } from '../../ui/page-primitives.tsx'
import { CsrfTokenInput } from '../../ui/csrf-token-input.tsx'
import { PageSizeControl } from '../../ui/page-size-control.tsx'
import { notificationsChannel, broadcastNotificationRead } from '../../utils/notifications-sse.ts'
import { flashError } from '../../utils/flash.ts'
import { NotificationsLive } from './public/notifications-live.tsx'
import {
  listUserNotifications,
  markRead,
  markAllRead,
  unreadCount as countUnread,
} from '../../data/notifications.ts'
import type { Notification } from '../../data/schema.ts'

const DEFAULT_PAGE_SIZE = 15

export default createController(routes.notifications, {
  middleware: [requireAuth()],
  actions: {
    async index(context) {
      let user = getCurrentUser()
      let pageSize = getPageSize(context.session, DEFAULT_PAGE_SIZE, PAGE_SIZE_KEYS.notifications)
      let pageSizeOverride = getPageSizeOverride(context.session, PAGE_SIZE_KEYS.notifications)
      let offset = parseOffsetParam(context.url.searchParams.get('offset'))
      let { rows, hasMore } = await listUserNotifications(context.db, user.id, {
        pageSize,
        offset,
      })
      let panel = (
        <NotificationsPanel
          notifications={rows}
          offset={offset}
          pageSize={pageSize}
          pageSizeOverride={pageSizeOverride}
          hasMore={hasMore}
        />
      )
      if (isFrameTargeted(context.request, frames.notificationsContent)) {
        return context.render(panel)
      }
      // The full document is just the shell: a blocking self-relay frame inlines
      // the panel for the initial response and the live entry reloads only it.
      return context.render(
        <FrameShell name={frames.notificationsContent} title="Benachrichtigungen" />,
      )
    },

    async pageSize(context) {
      let session = context.session
      if (session) {
        if (context.formData.get('_action') === 'reset-page-size') {
          clearPageSize(session, PAGE_SIZE_KEYS.notifications)
        } else {
          let parsed = s.parseSafe(pageSizeFormSchema, context.formData)
          if (parsed.success) {
            setPageSize(session, parsed.value.pageSize, PAGE_SIZE_KEYS.notifications)
          } else {
            flashError(session, parsed.issues[0]?.message ?? 'Ungültige Einträge pro Seite.')
          }
        }
      }
      return redirect(routes.notifications.index.href(), 303)
    },

    // GET twin for a frame reload of the POST action path.
    async pageSizeResolve() {
      return redirect(routes.notifications.index.href(), 303)
    },

    events(context) {
      let user = getCurrentUser()
      return notificationsChannel.subscribe(context.request, String(user.id))
    },

    async unreadCount(context) {
      let user = getCurrentUser()
      let count = await countUnread(context.db, user.id)
      return context.json({ count })
    },

    async markRead(context) {
      let user = getCurrentUser()
      let id = parseId(context.params.id)
      if (id != null) {
        let changed = await markRead(context.db, user.id, id)
        // The inbox posts through a soft navigation, so the persistent nav bell
        // needs an out-of-band signal to refetch its unread count.
        if (changed) broadcastNotificationRead(user.id)
      }
      return redirect(backUrl(context.url, routes.notifications.index.href()), 303)
    },

    async markAllRead(context) {
      let user = getCurrentUser()
      let changed = await markAllRead(context.db, user.id)
      if (changed > 0) broadcastNotificationRead(user.id)
      return redirect(backUrl(context.url, routes.notifications.index.href()), 303)
    },
  },
})

function backUrl(url: URL, base: string): string {
  let offset = parseOffsetParam(url.searchParams.get('offset'))
  return offset > 0 ? `${base}?offset=${offset}` : base
}

// ── Notifications inbox page ──

const TYPE_LABELS: Record<string, string> = {
  confirmation: 'Bestätigung',
  reminder: 'Erinnerung',
  cancellation: 'Storno',
}

type NotificationsPanelProps = {
  notifications: Notification[]
  offset: number
  pageSize: number
  /** The saved per-page override, or null when the global default applies. */
  pageSizeOverride: number | null
  hasMore: boolean
}

function NotificationsPanel(handle: Handle<NotificationsPanelProps>) {
  return () => {
    let { notifications, offset, pageSize, pageSizeOverride, hasMore } = handle.props
    let base = routes.notifications.index.href()
    let prevHref = offset > 0 ? `${base}?offset=${Math.max(0, offset - pageSize)}` : base
    let nextHref = `${base}?offset=${offset + pageSize}`

    return (
      <PageSection
        title="Benachrichtigungen"
        description="Bestätigungen, Erinnerungen und Stornierungen zu Ihren Terminen."
      >
        <div mix={panelCss} data-notifications-panel>
          {/*
            The toolbar renders even with an empty inbox so the live entry stays
            mounted: it must observe the first notification that arrives.
          */}
          <div mix={toolbarCss}>
            <NotificationsLive eventsUrl={routes.notifications.events.href()} />
            {notifications.length === 0 ? null : (
              <form action={routes.notifications.markAllRead.href()} method="POST">
                <CsrfTokenInput />
                <input type="hidden" name="_action" value="mark-all-read" />
                <button type="submit" mix={markAllBtnCss}>
                  Alle als gelesen markieren
                </button>
              </form>
            )}
          </div>

          {notifications.length === 0 ? (
            <p mix={emptyCss}>Keine Benachrichtigungen.</p>
          ) : (
            <>
              <ul mix={listCss} data-notifications-list>
                {notifications.map((n) => (
                  <li
                    key={n.id}
                    mix={[itemCss, n.read_at == null ? unreadCss : readCss]}
                    data-notification-id={n.id}
                  >
                    <div mix={itemMainCss}>
                      <span mix={badgeCss}>{TYPE_LABELS[n.type] ?? n.type}</span>
                      <div mix={itemTextCss}>
                        <strong mix={titleCss}>{n.title}</strong>
                        <span mix={bodyCss}>{n.body}</span>
                        <span mix={timeCss}>{formatTimestamp(n.created_at)}</span>
                      </div>
                    </div>
                    <div mix={itemActionsCss}>
                      {n.appointment_id != null ? (
                        <a href={routes.appointment.index.href()} mix={linkCss}>
                          Zum Termin
                        </a>
                      ) : null}
                      {n.read_at == null ? (
                        <form
                          action={routes.notifications.markRead.href({ id: n.id })}
                          method="POST"
                        >
                          <CsrfTokenInput />
                          <input type="hidden" name="_action" value="mark-read" />
                          <button type="submit" mix={readBtnCss}>
                            Als gelesen
                          </button>
                        </form>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>

              <div mix={paginationCss}>
                {offset > 0 ? (
                  <a
                    href={prevHref}
                    data-rmx-target={frames.notificationsContent}
                    mix={pageLinkCss}
                  >
                    Zurück
                  </a>
                ) : (
                  <span />
                )}
                <div mix={paginationEndCss}>
                  {hasMore ? (
                    <a
                      href={nextHref}
                      data-rmx-target={frames.notificationsContent}
                      mix={pageLinkCss}
                    >
                      Weiter
                    </a>
                  ) : (
                    <span />
                  )}
                  <PageSizeControl
                    action={routes.notifications.pageSize.href()}
                    frameTarget={frames.notificationsContent}
                    pageKey={PAGE_SIZE_KEYS.notifications}
                    pageSize={pageSize}
                    pageSizeOverride={pageSizeOverride}
                    controlId="notifications-page-size"
                  />
                </div>
              </div>
            </>
          )}
        </div>
      </PageSection>
    )
  }
}

function formatTimestamp(ms: number): string {
  let d = new Date(ms)
  let date = d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
  let time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
  return `${date}, ${time} Uhr`
}

// ── Styles ──

const emptyCss = css({
  color: theme.colors.text.muted,
  padding: '1.5rem 0',
})

const toolbarCss = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.space.sm,
  marginBottom: '1rem',
})

const markAllBtnCss = css({
  padding: '0.5rem 0.9rem',
  borderRadius: theme.radius.sm,
  border: `1px solid ${theme.colors.border.subtle}`,
  background: theme.surface.lvl1,
  color: theme.colors.text.primary,
  cursor: 'pointer',
})

const listCss = css({
  display: 'flex',
  flexDirection: 'column',
  gap: '0.5rem',
  padding: 0,
  margin: 0,
  listStyle: 'none',
})

const itemCss = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '1rem',
  padding: '0.85rem 1rem',
  borderRadius: theme.radius.sm,
  border: `1px solid ${theme.colors.border.subtle}`,
  background: theme.surface.lvl1,
})

const unreadCss = css({
  background: theme.surface.lvl2,
})

const readCss = css({
  opacity: 0.7,
})

const itemMainCss = css({
  display: 'flex',
  alignItems: 'flex-start',
  gap: '0.75rem',
  minWidth: 0,
})

const badgeCss = css({
  flexShrink: 0,
  padding: '0.15rem 0.5rem',
  borderRadius: theme.radius.sm,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  background: theme.colors.border.subtle,
  color: theme.colors.text.primary,
})

const itemTextCss = css({
  display: 'flex',
  flexDirection: 'column',
  gap: '0.15rem',
  minWidth: 0,
})

const titleCss = css({
  fontSize: theme.fontSize.sm,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.primary,
})

const bodyCss = css({
  fontSize: theme.fontSize.sm,
  color: theme.colors.text.secondary,
})

const timeCss = css({
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.muted,
})

const itemActionsCss = css({
  display: 'flex',
  alignItems: 'center',
  gap: '0.75rem',
  flexShrink: 0,
})

const linkCss = css({
  fontSize: theme.fontSize.sm,
  color: theme.colors.text.primary,
  textDecoration: 'underline',
})

const readBtnCss = css({
  padding: '0.35rem 0.7rem',
  borderRadius: theme.radius.sm,
  border: `1px solid ${theme.colors.border.subtle}`,
  background: theme.surface.lvl0,
  color: theme.colors.text.primary,
  cursor: 'pointer',
  fontSize: theme.fontSize.sm,
})

const paginationCss = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  flexWrap: 'wrap',
  gap: '0.75rem',
  marginTop: '1rem',
})

const paginationEndCss = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'flex-end',
  flexWrap: 'wrap',
  gap: '0.75rem',
})

const pageLinkCss = css({
  padding: '0.5rem 0.9rem',
  borderRadius: theme.radius.sm,
  border: `1px solid ${theme.colors.border.subtle}`,
  color: theme.colors.text.primary,
  textDecoration: 'none',
})
