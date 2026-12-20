import { createController } from 'remix/router'

import { requireAuth } from '../../../middleware/auth.ts'
import { requireAdmin } from '../../../middleware/admin.ts'
import { fragmentResponseInit } from '../../../utils/fragment-response.ts'
import { routes } from '../../../routes.ts'
import { parseId } from '../../../utils/ids.ts'
import { delay } from '../../../utils/async.ts'
import { StatsFragment } from '../../../ui/admin-fragments/stats-fragment.tsx'
import { RecentActivityFragment } from '../../../ui/admin-fragments/recent-activity-fragment.tsx'
import { UserDetailFragment } from '../../../ui/admin-fragments/user-detail-fragment.tsx'

export default createController(routes.admin.fragments, {
  middleware: [requireAuth(), requireAdmin()],

  actions: {
    async stats(context) {
      await delay(50)

      let now = new Date()
      let uptimeSeconds = Math.floor(process.uptime())
      let hours = Math.floor(uptimeSeconds / 3600)
      let minutes = Math.floor((uptimeSeconds % 3600) / 60)

      return context.render(
        <StatsFragment
          serverTime={now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}
          serverDate={now.toLocaleDateString('de-DE')}
          uptime={`${hours}h ${minutes}m`}
          nodeVersion={process.version}
        />,
        fragmentResponseInit(),
      )
    },

    async recentActivity(context) {
      await delay(100)

      let now = new Date()

      let activities = [
        {
          id: 1,
          userId: 101,
          action: 'Neue Chat-Konversation erstellt',
          time: new Date(now.getTime() - 30000),
        },
        {
          id: 2,
          userId: 102,
          action: 'Workflow gelöscht',
          time: new Date(now.getTime() - 120000),
        },
        {
          id: 3,
          userId: 103,
          action: 'KI-Agent-Konfiguration aktualisiert',
          time: new Date(now.getTime() - 300000),
        },
        {
          id: 4,
          userId: 101,
          action: 'Chat-Protokoll exportiert',
          time: new Date(now.getTime() - 600000),
        },
        {
          id: 5,
          userId: 104,
          action: 'Admin-Einstellungen geändert',
          time: new Date(now.getTime() - 900000),
        },
        {
          id: 6,
          userId: 102,
          action: 'Neuen Agent-Prozess ausgeführt',
          time: new Date(now.getTime() - 1800000),
        },
      ]

      return context.render(
        <RecentActivityFragment activities={activities} />,
        fragmentResponseInit(),
      )
    },

    async userDetail(context) {
      await delay(30)

      let userId = parseId(context.params.userId) ?? 0
      let userNames: Record<number, string> = {
        101: 'Alice Johnson',
        102: 'Bob Smith',
        103: 'Carol Williams',
        104: 'David Brown',
      }
      let userRoles: Record<number, string> = {
        101: 'Admin',
        102: 'Editor',
        103: 'Viewer',
        104: 'Viewer',
      }

      return context.render(
        <UserDetailFragment
          userId={userId}
          name={userNames[userId] ?? `Benutzer #${userId}`}
          role={userRoles[userId] ?? 'Unbekannt'}
        />,
        fragmentResponseInit(),
      )
    },
  },
})
