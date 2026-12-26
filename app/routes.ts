import { del, get, patch, post, put, route, form, resources } from 'remix/routes'

export const frames = {
  adminContent: 'admin-content',
  listsContent: 'lists-content',
  adminStats: 'admin-stats',
  adminRecentActivity: 'admin-recent-activity',
  adminChatlogDetail: 'admin-chatlog-detail',

  appointmentContent: 'appointment-content',
  appointmentsNewContent: 'appointments-new-content',
  appointTypes: 'appoint-types',
  settingsPanel: 'settings-panel',
  notificationsContent: 'notifications-content',

  agentEventsPanel: 'agent-events-panel',
  supportAgentPanel: 'support-agent-panel',
} as const

export const routes = route({
  assets: get('/assets/*path'),
  home: get('/'),
  health: get('/health'),

  api: route('api', {
    login: post('/login'),
    logout: post('/logout'),
  }),

  apiLists: route('api/lists', {
    index: get('/'),
    show: get('/:id'),
    create: post('/'),
    update: put('/:id'),
    destroy: del('/:id'),
  }),

  lists: route('lists', {
    index: get('/'),
    targets: get('/targets'),
    pdf: get('/:id/pdf'),
    create: post('/'),
    update: patch('/:id'),
    move: post('/:id/move'),
    moveItems: post('/:id/move-items'),
    copy: post('/:id/copy'),
    merge: post('/:id/merge'),
    copyItems: post('/:id/copy-items'),
    insertList: post('/:id/insert-list'),
    destroy: post('/:id/delete'),
    // The frame commits a POST form action as its address, so a reload GETs
    // these write endpoints. Redirect them to the grid (the same destination
    // the POST redirects to) instead of leaving the path unresolved.
    copyResolve: get('/:id/copy'),
    destroyResolve: get('/:id/delete'),
    // Server-confirmed undo: the list is soft-deleted immediately, then the
    // sidebar's inline notice posts here to clear the tombstone.
    restore: post('/:id/restore'),
    restoreResolve: get('/:id/restore'),
  }),

  auth: route('auth', {
    login: form('login'),
    register: form('register'),
    registerSent: get('/register-sent'),
    logout: post('logout'),
    verify: get('/verify/:token'),
    forgotten: form('forgotten'),
    forgottenReset: form('forgotten/:token'),
  }),

  settings: form('settings'),

  notifications: route('notifications', {
    index: get('/'),
    events: get('/events'),
    unreadCount: get('/unread-count'),
    markRead: post('/:id/read'),
    markAllRead: post('/mark-all-read'),
    pageSize: post('/page-size'),
    pageSizeResolve: get('/page-size'),
  }),

  chat: route('chat', {
    index: get('/'),
    action: post('/'),
    approve: post('/approve'),
    decline: post('/decline'),
    answer: post('/answer'),
    reconnect: get('/reconnect'),
  }),

  appointment: route('appointment', {
    index: get('/'),
    create: post('/'),
    update: patch('/:id'),
    destroy: del('/:id'),
    events: get('/events'),
    types: route('types', {
      index: get('/'),
      create: post('/'),
      update: patch('/:id'),
      destroy: del('/:id'),
    }),
  }),

  appointmentsNew: route('appointments/new', {
    index: get('/'),
    create: post('/'),
    destroy: del('/:id'),
    // GET twin for the frame-committed DELETE action path.
    destroyResolve: get('/:id'),
    events: get('/events'),
  }),

  admin: route('admin', {
    index: get('/'),
    // Shared endpoint behind every Admin grid's "Einträge pro Seite" slider;
    // mirrors the Verwaltung grid control (the form carries the page key and
    // the grid URL to return to).
    pageSize: post('/page-size'),
    pageSizeResolve: get('/page-size'),

    // PDF output for the admin users grid: every row matching the current
    // search/status filter in the grid's sort order (filter/status/sort/order
    // query params). The page links here with `data-rmx-document` so the
    // browser performs a native document navigation and the frame runtime does
    // not swallow the attachment.
    output: route('output', {
      index: get('/'),
    }),

    clients: route('clients', {
      index: get('/'),
      // The frame commits the PUT/DELETE form action path as its src; a later
      // reload GETs that path. Render the grid (with the edit panel while the
      // row exists) so the action path resolves as a GET instead of 404ing.
      show: get('/:id'),
      edit: get('/edit/:rowId'),
      create: post('/'),
      update: put('/:id'),
      destroy: del('/:id'),
      // Server-confirmed undo: the delete soft-deletes immediately, then the
      // grid's inline notice posts here to clear the tombstone.
      restore: post('/:id/restore'),
      restoreResolve: get('/:id/restore'),
      toggleStatus: post('/:id/toggle-status'),
      // The frame commits the POST toggle action path as its src; a stale
      // reload GETs it. Render the grid so it resolves instead of 405ing.
      toggleStatusResolve: get('/:id/toggle-status'),
    }),

    // Alternative client lab backed by the Go clients webservice. Same UI
    // surface and frame contract as `admin.clients`, but every read/write and
    // the page is resolved by the service over HTTP.
    clientsService: route('clients-service', {
      index: get('/'),
      show: get('/:id'),
      edit: get('/edit/:rowId'),
      create: post('/'),
      update: put('/:id'),
      destroy: del('/:id'),
      toggleStatus: post('/:id/toggle-status'),
      toggleStatusResolve: get('/:id/toggle-status'),
    }),

    chatlog: route('chatlog', {
      index: get('/'),
      destroy: post('/:id/delete'),
      // Frame action-path resolver: the frame commits the POST delete form
      // action as its src after submission, so that path must also resolve as
      // a GET to avoid a 404 on reload.
      destroyResolve: get('/:id/delete'),
      // Adopt a customer/legacy conversation into the current admin's support
      // scope (POST only: it mutates thread ownership and navigates away).
      claim: post('/:id/claim'),

      fragments: route('fragments', {
        detail: get('/detail/:id'),
      }),
    }),

    messages: route('messages', {
      index: get('/'),
      action: post('/'),
      destroy: post('/:id/delete'),
      // The frame commits the POST form action path as its address after a
      // submission, and the live ConnectionIndicator reloads it on invalidate.
      // The action path must therefore also resolve as a GET (form action ==
      // frame src); this resolver renders the messages list.
      destroyResolve: get('/:id/delete'),
      // Server-confirmed undo: the delete soft-deletes immediately, then the
      // grid's inline notice posts here to clear the tombstone.
      restore: post('/:id/restore'),
      restoreResolve: get('/:id/restore'),
      subscribe: get('/subscribe'),
    }),

    lists: route('lists', {
      index: get('/'),
      // The frame commits the PUT/DELETE action path (`/admin/lists/:id`) as its
      // address, so a reload GETs it. Redirect to the grid's edit panel (or the
      // grid after a delete) instead of leaving the path unresolved.
      show: get('/:id'),
      create: post('/'),
      update: put('/:id'),
      destroy: del('/:id'),
      // Server-confirmed undo: the delete soft-deletes immediately, then the
      // grid's inline notice posts here to clear the tombstone.
      restore: post('/:id/restore'),
      restoreResolve: get('/:id/restore'),
    }),

    users: route('users', {
      index: get('/'),
      // Form action == frame src: the update/destroy action path must also be a
      // valid GET so a reload resolves to the grid/edit panel, not a 404 (same
      // contract as the resolve routes below).
      show: get('/:id'),
      create: post('/'),
      update: put('/:id'),
      destroy: del('/:id'),
      toggleDisabled: post('/:id/toggle-disabled'),
      // The frame commits the POST toggle action path as its src after a
      // submission, and a later reload (e.g. the agent-events workflow-finish
      // reload) GETs that path. Render the users grid so a stale GET resolves
      // instead of a 405 (see admin chatlog/messages destroyResolve).
      toggleDisabledResolve: get('/:id/toggle-disabled'),
    }),

    uploads: route('uploads', {
      index: get('/'),
      action: post('/'),
      // PDF export of the uploads grid: every row matching the current
      // search/kind filter in the grid's sort order (filter/kind/sort/order
      // query params). The page links here with `data-rmx-document` so the
      // browser performs a native document navigation and the frame runtime
      // does not swallow the attachment.
      pdf: get('/pdf'),
      download: get('/:id/download'),
      destroy: post('/:id/delete'),
      // The frame commits the POST delete form action path (form action ==
      // frame src) as its address after submission, and the live
      // ConnectionIndicator reloads it on invalidate. Render the list so that a
      // GET of the action path resolves instead of falling to a 404 on the
      // POST-only delete route (see admin chatlog/messages destroyResolve).
      destroyResolve: get('/:id/delete'),
      // Multirow delete: the grid submits a single fixed POST path (not per-id)
      // for all selected rows, so it needs its own GET resolver for the same
      // frame-reload reason. `/delete-many` (one segment) cannot collide with
      // `/:id/delete` (two segments).
      destroyMany: post('/delete-many'),
      destroyManyResolve: get('/delete-many'),
      // Multirow download: the grid POSTs the selected ids and receives a ZIP
      // attachment. The form submits with `data-rmx-document`, so the frame
      // runtime does not intercept it and the action path is never committed as
      // the frame src — no GET resolver is needed.
      downloadMany: post('/download-many'),
    }),

    // Streaming upload from guide chapter 13: the future `formData()` parser
    // streams each part straight into filesystem storage, while `upload_files`
    // records queryable metadata (no BYTEA column).
    uploadnew: route('uploadnew', {
      index: get('/'),
      action: post('/'),
      download: get('/:id/download'),
      destroy: post('/:id/delete'),
      // The frame commits the POST delete form action path (form action ==
      // frame src) as its address after submission; a stale reload GETs it, so
      // render the page instead of falling to a 404 (see admin uploads).
      destroyResolve: get('/:id/delete'),
    }),

    webhookRequests: route('webhook-requests', {
      index: get('/'),
      // Static `create`/`events` are declared before the `:id` routes so they are
      // not swallowed by the dynamic `show` segment.
      create: form('create'),
      events: route('events', { index: get('/') }),
      resend: post('/:id/resend'),
      // The frame runtime commits the POST/PUT form action path as the top
      // frame's src after an intercepted submission; any reload (including the
      // SSE ConnectionIndicator's invalidate reload racing the in-flight POST)
      // GETs that path. Both resolver paths must therefore also resolve as GETs
      // — see admin chatlog/messages destroyResolve.
      resendResolve: get('/:id/resend'),
      update: put('/:id'),
      show: get('/:id'),
    }),

    fragments: route('fragments', {
      stats: get('/stats'),
      recentActivity: get('/recent-activity'),
      userDetail: get('/user-detail/:userId'),
    }),

    agentEvents: route('agent-events', {
      index: get('/'),
      panel: get('/panel'),
      action: post('/'),
      resume: post('/resume'),
      reconnect: get('/reconnect'),
    }),

    supportAgent: route('support-agent', {
      index: get('/'),
      panel: get('/panel'),
      action: post('/'),
      toolDecision: post('/tool-decision'),
      answer: post('/answer'),
      reconnect: get('/reconnect'),
    }),
  }),

  verwaltung: route('verwaltung', {
    index: get('/'),
    // Shared endpoint behind every Verwaltung grid's "Einträge pro Seite"
    // slider; the form carries the page key and the grid URL to return to.
    pageSize: post('/page-size'),
    pageSizeResolve: get('/page-size'),

    offerings: route('offerings', {
      index: get('/'),
      // Form action == frame src: a frame-targeted form commits its action path
      // as the frame's address, so every mutation path must also resolve as a
      // GET for a later reload (or the SSE invalidate reload). `show` is the
      // twin for the PUT/DELETE row actions; `configResolve`/`weekResolve` are
      // the twins for the two panel POSTs. See admin/lists for the same
      // contract.
      show: get('/:id'),
      create: post('/'),
      update: put('/:id'),
      destroy: del('/:id'),
      configSave: post('/config'),
      configResolve: get('/config'),
      weekGenerate: post('/week'),
      weekResolve: get('/week'),
      deletePast: post('/delete-past'),
      // Server-confirmed undo: the delete soft-deletes immediately, then the
      // grid's inline notice posts here to clear the tombstone.
      restore: post('/:id/restore'),
      restoreResolve: get('/:id/restore'),
    }),

    appointments: route('appointments', {
      index: get('/'),
      // Raw /:id renders the edit panel — the frame commits this path as its
      // address after a PUT/DELETE, so it must be a valid GET (see README:
      // form action == frame src). Mirrors ?editing=<id>.
      show: get('/:id'),
      create: post('/'),
      update: put('/:id'),
      destroy: del('/:id'),
      // Server-confirmed undo: the delete soft-deletes immediately, then the
      // grid's inline notice posts here to clear the tombstone.
      restore: post('/:id/restore'),
      restoreResolve: get('/:id/restore'),
      events: get('/events'),
      // ICS calendar export of the currently filtered appointment grid. The
      // page links here with `data-rmx-document` so the browser performs a
      // native document navigation and the attachment is not swallowed by the
      // frame runtime.
      ics: get('/ics'),
    }),

    resources: resources('resources', { exclude: ['new', 'edit'] }),

    offeringConfigs: route('offering-configs', {
      index: get('/'),
      show: get('/:id'),
      create: post('/'),
      update: put('/:id'),
      destroy: del('/:id'),
      // Server-confirmed undo: the delete soft-deletes immediately, then the
      // grid's inline notice posts here to clear the tombstone.
      restore: post('/:id/restore'),
      restoreResolve: get('/:id/restore'),
    }),

    report1: route('report1', {
      index: get('/'),
      // PDF export of the currently filtered monthly evaluation. The page links
      // here with `data-rmx-document` so the browser performs a native document
      // navigation and the attachment response is not swallowed by the frame runtime.
      pdf: get('/pdf'),
    }),

    pdf: route('pdf', {
      index: get('/'),
    }),

    usersPdf: route('users-pdf', {
      index: get('/'),
    }),

    usersExport: route('users-export', {
      index: get('/'),
      create: post('/'),
    }),
  }),

  // Frame traversal scroll-restoration reproduction (see
  // app/actions/scroll-restoration/). Mirrors the upstream demo so we can
  // assert that the browser Back button restores scroll when a top-level
  // client entry reconciliation shrinks the document.
  scrollRestoration: route('scroll-restoration', {
    index: get('/'),
    detail: get('/detail'),
    items: get('/frames/scroll-restoration-items'),
    // Scroll-anchoring reproduction: a detail-only client entry is inserted
    // before the preserved collection entry, so browser scroll anchoring can
    // interfere with traversal restoration.
    anchoring: get('/anchoring'),
    anchoringDetail: get('/anchoring/detail'),
    anchoringItems: get('/frames/scroll-anchoring-items'),
  }),

  // Development-only component gallery: server-renders every *.demo.tsx under
  // app/ui and hydrates the selected demo. The controller returns 404 in
  // production; the route is always mapped so remix doctor sees its entry.
  ui: route('ui', {
    index: get('/'),
    demo: get('/demo/*filename'),
    // Checked-in HTML fragments streamed from disk through `openLazyFile()` +
    // `createFileResponse()`. Used by the lazy-frames/static-artifact pattern:
    // a `<Frame>` can consume plain HTML without the component renderer.
    html: get('/html/:name'),
    // Styles for checked-in HTML fragments. A linked stylesheet keeps the
    // artifact compatible with the app's nonce-gated CSP; an inline `<style>`
    // in a static file has no request nonce and is blocked.
    css: get('/css/:name'),
  }),
})

// Legal pages for the German-facing site. Kept at the URL root so the footer
// links read as the conventional /impressum and /datenschutz.
export const legal = route({
  impressum: get('/impressum'),
  datenschutz: get('/datenschutz'),
})

export const system = {
  // Prometheus scrape endpoint. Disabled (404) in production unless
  // METRICS_TOKEN is set; open in development/test.
  metrics: get('/metrics'),
  webhook: post('/webhook'),
  // Browser-generated CSP reports (Reporting API / legacy report-uri).
  cspReports: post('/csp-reports'),
  appWebhook: post('/app-webhook'),
  callback: post('/callback'),
  // Legacy viewer paths. The webhook-requests viewer moved under /admin (it is an
  // admin-only tool); keep the old top-level URLs working for bookmarks and
  // stale SSE tabs by permanently redirecting them to the new admin path.
  webhookRequestsLegacyRoot: get('/webhook-requests'),
  webhookRequestsLegacy: get('/webhook-requests/*path'),
} as const
