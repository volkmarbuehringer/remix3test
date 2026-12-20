import { routes } from '../routes.ts'

/**
 * Single source of admin page metadata.
 *
 * The sidebar, the breadcrumb labels, and the dashboard quick-access cards all
 * name the same pages. They used to be three parallel lists, and the labels had
 * already drifted (`Admin Dashboard` in the breadcrumbs vs `Dashboard` in the
 * nav, `Lists` vs `Listen`, `KI Chat` vs `Support-Agent`). Register a page once
 * here: the sidebar entry, its breadcrumb label, and the quick-access card
 * title all derive from this table.
 *
 * `ADMIN_NAV_GROUPS` is `as const` so {@link AdminNavItem} is the literal id
 * union; the admin layout's icon map is typed by it, so a new nav item fails
 * typecheck until it has an icon.
 */

export const ADMIN_NAV_GROUPS = [
  {
    items: [{ id: 'dashboard', label: 'Dashboard', route: routes.admin.index }],
  },
  {
    label: 'Daten',
    items: [
      { id: 'chatlog', label: 'Chat-Protokolle', route: routes.admin.chatlog.index },
      { id: 'messages', label: 'Nachrichten', route: routes.admin.messages.index },
      { id: 'lists', label: 'Listen', route: routes.admin.lists.index },
      { id: 'support', label: 'Support-Agent', route: routes.admin.supportAgent.index },
      { id: 'clients', label: 'Client-Test', route: routes.admin.clients.index },
      {
        id: 'clientsService',
        label: 'Client-Test (Service)',
        route: routes.admin.clientsService.index,
      },
      { id: 'users', label: 'Benutzer', route: routes.admin.users.index },
      { id: 'uploads', label: 'Uploads', route: routes.admin.uploads.index },
      { id: 'uploadnew', label: 'Upload (Dateisystem)', route: routes.admin.uploadnew.index },
      { id: 'webhooks', label: 'Webhooks', route: routes.admin.webhookRequests.index },
      { id: 'agentevents', label: 'Agent-Events', route: routes.admin.agentEvents.index },
    ],
  },
] as const

export type AdminNavItem = (typeof ADMIN_NAV_GROUPS)[number]['items'][number]['id']

/** The label a trail uses for a route with a path variable (`/x/:id` → `/x/`). */
function routeParentPath(route: { pattern: { source: string } }): string {
  return route.pattern.source.replace(/\/[:*][^/]*$/, '/')
}

/** The canonical page label for a sidebar entry (breadcrumb + card title). */
export function adminNavLabel(id: AdminNavItem): string {
  for (let group of ADMIN_NAV_GROUPS) {
    for (let item of group.items) {
      if (item.id === id) return item.label
    }
  }
  // Unreachable for a valid AdminNavItem; keeps the return type honest without a cast.
  throw new Error(`Unknown admin nav item: ${id}`)
}

/**
 * Page labels for the breadcrumb trail, keyed by href.
 *
 * Sidebar pages derive their label from {@link ADMIN_NAV_GROUPS}; only pages
 * without a sidebar entry are listed explicitly, so a renamed nav item cannot
 * leave a stale breadcrumb behind.
 */
export const ROUTE_LABELS: Record<string, string> = {
  ...Object.fromEntries(
    ADMIN_NAV_GROUPS.flatMap((group) => group.items.map((item) => [item.route.href(), item.label])),
  ),

  [routes.home.href()]: 'Startseite',

  // Auth
  [routes.auth.login.index.href()]: 'Anmelden',
  [routes.auth.register.index.href()]: 'Registrieren',
  [routes.auth.registerSent.href()]: 'E-Mail prüfen',
  [routes.auth.forgotten.index.href()]: 'Passwort vergessen',

  // Settings
  [routes.settings.index.href()]: 'Einstellungen',
  [routes.notifications.index.href()]: 'Benachrichtigungen',
  [routes.chat.index.href()]: 'Beratung',

  // Admin pages without a sidebar entry
  [routes.admin.fragments.stats.href()]: 'Statistiken',
  [routes.admin.fragments.recentActivity.href()]: 'Letzte Aktivitäten',
  [routeParentPath(routes.admin.fragments.userDetail)]: 'Benutzerdetails',
  [routes.admin.output.index.href()]: 'Benutzer-PDF',

  // Verwaltung
  [routes.verwaltung.index.href()]: 'Verwaltung',
  [routes.verwaltung.appointments.events.href()]: 'Termine',
  [routes.verwaltung.appointments.index.href()]: 'Termine',
  [routes.verwaltung.offeringConfigs.index.href()]: 'Angebotskonfigurationen',
  [routes.verwaltung.offerings.configSave.href()]: 'Konfiguration',
  [routes.verwaltung.offerings.index.href()]: 'Angebote',
  [routes.verwaltung.offerings.weekGenerate.href()]: 'Wochenansicht',
  [routes.verwaltung.pdf.index.href()]: 'PDF-Export',
  [routes.verwaltung.report1.index.href()]: 'Monatsauswertung',
  [routes.verwaltung.resources.index.href()]: 'Ressourcen',
  [routes.verwaltung.usersExport.index.href()]: 'Benutzer-Export',
  [routes.verwaltung.usersPdf.index.href()]: 'Benutzer-PDF',

  // Lists
  [routes.lists.index.href()]: 'Listen',

  // Appointment
  // The `/appointments/new` route renders the editable "Meine Termine" list
  // (the create flow opens from it), so the breadcrumb uses the visible h1
  // label instead of the old "Neuer Termin" shortcut label.
  [routes.appointmentsNew.index.href()]: 'Meine Termine',
  [routes.appointment.index.href()]: 'Terminbuchung',
  [routes.appointment.events.href()]: 'Termine',
  [routes.appointment.types.index.href()]: 'Termintypen',

  // Client
  [routeParentPath(routes.admin.clients.edit)]: 'Bearbeiten',
  [routeParentPath(routes.admin.clientsService.edit)]: 'Bearbeiten',
}
