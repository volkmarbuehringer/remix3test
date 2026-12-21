import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { legal, routes, system } from './routes.ts'
import { ADMIN_NAV_GROUPS, ROUTE_LABELS } from './ui/navigation.ts'

// ---------------------------------------------------------------------------
// Route-contract fitness test
//
// The frame transport commits an intercepted form's action path as the frame's
// address: after a `data-rmx-target` submit the browser (and the SSE invalidate
// reload) can GET that path without a POST body. Every such path therefore has
// to resolve as a GET, or the reload 404s. The convention is a `*Resolve` (or a
// natural `show`) GET twin at the same path — see `routes.admin.lists` and
// `routes.admin.uploads` for the documented contract.
//
// That invariant cannot be checked by the type system or by `remix doctor`
// (which only verifies controller entry-point files exist), so it is enforced
// here: a mutation path either has a same-path GET twin, or an explicit
// exemption that names the transport which keeps it out of the frame.
//
// When this test fails: add the GET twin and a resolver handler (preferred), or
// add an exemption to EXEMPT_UNSAFE_ROUTES with the transport that makes the
// twin unnecessary. Do not silence it by widening the method sets below.
// ---------------------------------------------------------------------------

type RouteLeaf = {
  /** Dotted key path in the route contract, e.g. `admin.users.toggleDisabledResolve`. */
  key: string
  method: string
  /** The route-pattern source, e.g. `/admin/users/:id`. */
  path: string
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS', 'ANY'])

/**
 * How an unsafe route is reached without the frame runtime committing its path.
 * Every kind is a claim that the action path is never left in the address bar
 * as a frame `src`, so no GET reload can land on it.
 */
type Transport =
  /** A plain document `<form>` (or `data-rmx-document`): the browser follows the PRG redirect itself. */
  | 'native-form'
  /** A clientEntry `fetch`/`sendBeacon`/`EventSource` call. */
  | 'client-fetch'
  /** A machine endpoint (JSON, webhook, CSP report): never rendered as a page. */
  | 'machine-endpoint'
  /** No submit site exists; the route is kept for API parity only. */
  | 'no-submit-site'

type Exemption = {
  transport: Transport
  /** Why no GET twin is needed. Specific enough that a reviewer can re-check it. */
  reason: string
}

const EXEMPT_UNSAFE_ROUTES: Record<string, Exemption> = {
  // ── Machine endpoints ────────────────────────────────────────────
  'api.login': {
    transport: 'machine-endpoint',
    reason:
      'JSON token login (`Response.json`) consumed by fetch, never a page; see app/actions/api/login.',
  },
  'api.logout': {
    transport: 'machine-endpoint',
    reason:
      'Bearer-token JSON logout (`Response.json`) consumed by fetch; see app/actions/api/logout.',
  },
  'system.webhook': {
    transport: 'machine-endpoint',
    reason: 'Inbound webhook receiver (Hermes); external POST, no browser form.',
  },
  'system.appWebhook': {
    transport: 'machine-endpoint',
    reason: 'Inbound app webhook receiver; external POST, no browser form.',
  },
  'system.callback': {
    transport: 'machine-endpoint',
    reason: 'OAuth/mail callback receiver; external POST, no browser form.',
  },
  'system.cspReports': {
    transport: 'machine-endpoint',
    reason: 'Browser Reporting API collector; reports are POSTed by the browser itself.',
  },

  // ── Native document forms (PRG; the action path is never a frame src) ──
  'auth.logout': {
    transport: 'native-form',
    reason:
      'Plain `<form method="POST">` in app/ui/layout/nav-session-actions.browser.tsx and app/ui/appointment-sidebar.tsx.',
  },
  'notifications.markRead': {
    transport: 'native-form',
    reason: 'Plain `<form method="POST">` rendered by the notifications controller.',
  },
  'notifications.markAllRead': {
    transport: 'native-form',
    reason: 'Plain `<form method="POST">` rendered by the notifications controller.',
  },
  'notifications.pageSize': {
    transport: 'native-form',
    reason: 'PageSizeControl renders a plain `<form method="POST">` with no data-rmx-target.',
  },
  'admin.pageSize': {
    transport: 'native-form',
    reason: 'PageSizeControl renders a plain `<form method="POST">` with no data-rmx-target.',
  },
  'verwaltung.pageSize': {
    transport: 'native-form',
    reason: 'PageSizeControl renders a plain `<form method="POST">` with no data-rmx-target.',
  },
  'chat.approve': {
    transport: 'native-form',
    reason: 'Plain `<form method="post">` in app/ui/agent-chat/approval-form.tsx (no target).',
  },
  'chat.decline': {
    transport: 'native-form',
    reason: 'Same approval form as chat.approve, via the decline submitter.',
  },
  'chat.answer': {
    transport: 'native-form',
    reason: 'Plain `<form method="post">` in app/ui/agent-chat/question-form.tsx (no target).',
  },
  'admin.supportAgent.toolDecision': {
    transport: 'native-form',
    reason:
      'Plain `<form method="post">` in app/ui/agent-chat/support-approval-form.tsx (no target).',
  },
  'admin.supportAgent.answer': {
    transport: 'native-form',
    reason:
      'Plain `<form method="post">` in app/ui/agent-chat/support-question-form.tsx (no target).',
  },
  'admin.chatlog.claim': {
    transport: 'native-form',
    reason: 'RestfulForm carries data-rmx-document; the claim navigates the whole document.',
  },
  'admin.uploads.downloadMany': {
    transport: 'native-form',
    reason: 'Download form carries data-rmx-document so the ZIP attachment is not intercepted.',
  },
  'verwaltung.offerings.deletePast': {
    transport: 'native-form',
    reason:
      'app/actions/admin/public/admin-delete-past-button.tsx builds a form and calls form.submit().',
  },

  // ── clientEntry fetches ──────────────────────────────────────────
  'lists.update': {
    transport: 'client-fetch',
    reason: 'Autosave PATCHes via fetch with If-Match; see lists-client.tsx flush/save path.',
  },
  'lists.move': {
    transport: 'client-fetch',
    reason: 'Drag/keyboard reorder POSTs via the lists clientEntry, not a form submit.',
  },
  'lists.moveItems': {
    transport: 'client-fetch',
    reason: 'Bulk move target operation run by the lists clientEntry.',
  },
  'lists.merge': {
    transport: 'client-fetch',
    reason: 'Bulk merge target operation run by the lists clientEntry.',
  },
  'lists.copyItems': {
    transport: 'client-fetch',
    reason: 'Bulk copy target operation run by the lists clientEntry.',
  },
  'lists.insertList': {
    transport: 'client-fetch',
    reason: 'List snapshot insert run by the lists target picker, not a form submit.',
  },
  'appointment.update': {
    transport: 'client-fetch',
    reason: 'The appointment grid PATCHes via fetch; see app/ui/appointment-grid.browser.tsx.',
  },
  'appointment.destroy': {
    transport: 'client-fetch',
    reason: 'The appointment grid DELETEs via fetch; see app/ui/appointment-grid.browser.tsx.',
  },
  'appointment.types.update': {
    transport: 'client-fetch',
    reason:
      'The appointment-type panel PATCHes via fetch; see app/ui/appointtype-panel.browser.tsx.',
  },
  'appointment.types.destroy': {
    transport: 'client-fetch',
    reason:
      'The appointment-type panel DELETEs via fetch; see app/ui/appointtype-panel.browser.tsx.',
  },
  'appointmentsNew.destroy': {
    transport: 'no-submit-site',
    reason:
      'No form or fetch site targets this DELETE; kept for route parity. Add a GET twin if one appears.',
  },
  'admin.agentEvents.resume': {
    transport: 'client-fetch',
    reason:
      'The agent-events stream controller POSTs resume via fetch; see agent-events-stream.tsx.',
  },
}

function isRouteLeaf(value: unknown): value is { method: string; pattern: { source: string } } {
  if (typeof value !== 'object' || value === null) return false
  let candidate = value as { method?: unknown; pattern?: { source?: unknown } }
  return typeof candidate.method === 'string' && typeof candidate.pattern?.source === 'string'
}

function collectLeaves(tree: object, prefix = '', out: RouteLeaf[] = []): RouteLeaf[] {
  for (let [key, value] of Object.entries(tree)) {
    let keyPath = prefix ? `${prefix}.${key}` : key
    if (isRouteLeaf(value)) {
      out.push({ key: keyPath, method: value.method, path: value.pattern.source })
    } else if (value !== null && typeof value === 'object') {
      collectLeaves(value as object, keyPath, out)
    }
  }
  return out
}

/**
 * The whole route contract, including the page trees and the machine endpoints
 * mounted directly in `app/router.ts` (so a page route added to `system` is
 * checked too). The named trees are flattened into one root so key paths read
 * as `admin.users.toggleDisabledResolve` / `system.webhook`.
 */
const leaves = collectLeaves({ ...routes, legal, system })
const leavesByKey = new Map(leaves.map((leaf) => [leaf.key, leaf]))
const getPaths = new Set(
  leaves.filter((leaf) => leaf.method === 'GET' || leaf.method === 'ANY').map((leaf) => leaf.path),
)

describe('route contract', () => {
  it('exposes a walkable tree of method + path leaves', () => {
    assert.ok(
      leaves.length > 100,
      `expected the full route tree, collected ${leaves.length} leaves`,
    )

    for (let leaf of leaves) {
      assert.ok(
        SAFE_METHODS.has(leaf.method) || UNSAFE_METHODS.has(leaf.method),
        `${leaf.key} has an unexpected method "${leaf.method}"`,
      )
      assert.match(leaf.path, /^\//, `${leaf.key} must carry an absolute path, got "${leaf.path}"`)
    }
  })

  it('registers each method + path pair exactly once', () => {
    let byMethodAndPath = new Map<string, string>()

    for (let leaf of leaves) {
      let id = `${leaf.method} ${leaf.path}`
      let previous = byMethodAndPath.get(id)
      assert.equal(previous, undefined, `${id} is registered twice: ${previous} and ${leaf.key}`)
      byMethodAndPath.set(id, leaf.key)
    }
  })

  it('gives every unsafe route a same-path GET twin, or a documented exemption', () => {
    let missing = leaves
      .filter((leaf) => UNSAFE_METHODS.has(leaf.method))
      .filter((leaf) => !getPaths.has(leaf.path))
      .filter((leaf) => EXEMPT_UNSAFE_ROUTES[leaf.key] === undefined)

    let offenders = missing.map((leaf) => `  ${leaf.method} ${leaf.path}  (${leaf.key})`)

    assert.deepEqual(
      offenders,
      [],
      'These mutation routes can be committed as a frame src but have no GET twin, so a ' +
        'reload would 404:\n\n' +
        offenders.join('\n') +
        '\n\nAdd a GET route + resolver handler at the same path, or an exemption in ' +
        'app/route-contract.test.ts that names the transport keeping it out of the frame.',
    )
  })

  it('keeps the exemption table honest', () => {
    for (let [key, exemption] of Object.entries(EXEMPT_UNSAFE_ROUTES)) {
      let leaf = leavesByKey.get(key)
      assert.ok(leaf, `stale exemption "${key}": no such route leaf in the contract`)

      assert.ok(
        UNSAFE_METHODS.has(leaf.method),
        `stale exemption "${key}": ${leaf.method} is not a mutation method`,
      )

      assert.ok(
        !getPaths.has(leaf.path),
        `stale exemption "${key}": the route now has a GET twin at ${leaf.path}; drop the exemption`,
      )

      assert.ok(
        exemption.reason.trim().length >= 20,
        `exemption "${key}" needs a specific reason, not "${exemption.reason}"`,
      )
    }
  })
})

// ---------------------------------------------------------------------------
// Navigation registry
//
// `app/ui/navigation.ts` is the single source of admin page labels: the sidebar
// entry, the breadcrumb label, and the dashboard card title all derive from it.
// These checks keep it wired to the real route contract — a nav entry pointing
// at an unregistered path, or a breadcrumb label keyed to a path that is not a
// route, would otherwise only surface as a link that 404s.
// ---------------------------------------------------------------------------

describe('navigation registry', () => {
  it('points every admin nav entry at a registered GET route', () => {
    for (let group of ADMIN_NAV_GROUPS) {
      for (let item of group.items) {
        let href = item.route.href()
        assert.ok(
          getPaths.has(href),
          `sidebar entry "${item.id}" points at ${href}, which is not a registered GET route`,
        )
      }
    }
  })

  it('uses unique nav ids', () => {
    let seen = new Set<string>()
    for (let group of ADMIN_NAV_GROUPS) {
      for (let item of group.items) {
        assert.equal(seen.has(item.id), false, `duplicate admin nav id "${item.id}"`)
        seen.add(item.id)
      }
    }
  })

  it('gives every sidebar page the same label in the breadcrumb trail', () => {
    for (let group of ADMIN_NAV_GROUPS) {
      for (let item of group.items) {
        let href = item.route.href()
        assert.equal(
          ROUTE_LABELS[href],
          item.label,
          `breadcrumb label for ${href} must match the sidebar label "${item.label}"`,
        )
      }
    }
  })

  it('keys every breadcrumb label to a real route path', () => {
    for (let path of Object.keys(ROUTE_LABELS)) {
      // Parent paths (`/admin/clients/`) label a trail segment, not a leaf.
      assert.ok(
        getPaths.has(path) || path.endsWith('/'),
        `${path} has a breadcrumb label but is neither a GET route nor a parent path`,
      )
    }
  })
})
