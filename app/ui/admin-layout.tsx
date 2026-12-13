import type { RemixNode } from 'remix/component'
import { Glyph } from '../ui/theme/glyph/glyph.tsx'

import { routes, frames } from '../routes.ts'
import { createSidebarLayout } from './sidebar-layout.tsx'
import { ADMIN_NAV_GROUPS, type AdminNavItem } from './navigation.ts'

// ── Icons ───────────────────────────────────────────────────────

/**
 * One icon per sidebar entry. Typed as a complete Record so adding an item to
 * `ADMIN_NAV_GROUPS` fails typecheck until it has an icon (the old `switch`
 * had a `default`, which silently gave every new entry the same glyph).
 */
const NAV_ICONS: Record<AdminNavItem, () => RemixNode> = {
  dashboard: () => <Glyph name="menu" width={16} height={16} />,
  chatlog: chatSvg,
  messages: mailSvg,
  lists: () => <Glyph name="menu" width={16} height={16} />,
  support: supportSvg,
  clients: usersSvg,
  clientsService: usersSvg,
  users: usersSvg,
  uploads: uploadSvg,
  uploadnew: uploadSvg,
  webhooks: webhookSvg,
  agentevents: agentEventsSvg,
}

function navIcon(id: AdminNavItem): RemixNode {
  return NAV_ICONS[id]()
}

function sidebarHeaderIcon(): RemixNode {
  return <Glyph name="alert" width={14} height={14} />
}

// ── SVG helpers ─────────────────────────────────────────────────

function chatSvg(): RemixNode {
  return <Glyph name="chat" width={16} height={16} />
}

function supportSvg(): RemixNode {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  )
}

function mailSvg(): RemixNode {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" />
      <polyline points="22,6 12,13 2,6" />
    </svg>
  )
}

function uploadSvg(): RemixNode {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </svg>
  )
}

function usersSvg(): RemixNode {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  )
}

function agentEventsSvg(): RemixNode {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
    </svg>
  )
}

function webhookSvg(): RemixNode {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M18 8a6 6 0 0 1 0 8" />
      <path d="M6 8a6 6 0 0 0 0 8" />
      <path d="M2 12h20" />
    </svg>
  )
}

// ── Exports ─────────────────────────────────────────────────────

export const { renderPage: renderAdminPage, Layout: AdminLayout } =
  createSidebarLayout<AdminNavItem>({
    frameTarget: frames.adminContent,
    acceptFrameTargets: [frames.listsContent],
    contentOnlyTargets: [frames.agentEventsPanel, frames.supportAgentPanel],
    fullHeightTargets: [
      routes.admin.agentEvents.index.href(),
      routes.admin.supportAgent.index.href(),
      routes.admin.uploads.index.href(),
    ],
    navGroups: ADMIN_NAV_GROUPS,
    navIcon,
    headerIcon: sidebarHeaderIcon(),
    headerLabel: 'Admin',
  })
