import type { Middleware } from 'remix/router'

import { routes } from '../routes.ts'
import { requireAuth } from './auth.ts'
import { requireAdmin } from './admin.ts'

/**
 * The back-office URL surface. Every route below one of these prefixes is
 * admin-only unless it is listed in {@link CUSTOMER_ACCESS_PREFIXES}.
 *
 * Keeping the boundary on the URL prefix (instead of repeating
 * `requireAdmin()` in every controller) means a new admin page cannot ship
 * unguarded by forgetting one line. The per-controller guards stay in place as
 * defense in depth and for tests that exercise a controller directly.
 */
const ADMIN_PREFIXES = [routes.admin.index.href(), routes.verwaltung.index.href()]

/**
 * Customer-accessible paths that deliberately live below an admin prefix.
 *
 * The uploads grid is owner-scoped (`admins see all, everyone else sees their
 * own`) and is linked from the customer upload form, so it cannot take the
 * admin-only boundary. Keep this list exact and documented: anything broader
 * turns the boundary back into a convention.
 */
export const CUSTOMER_ACCESS_PREFIXES = [routes.admin.uploads.index.href()]

/**
 * Admin-only endpoints that authenticate themselves because their clients are
 * EventSource streams. A redirect/403 HTML page is unusable to them, so their
 * controller (`requireAdminSseAuth`) owns the plain 401/403 response instead.
 *
 * These are still admin-only; the boundary just must not answer first.
 */
export const SELF_AUTHENTICATING_PREFIXES = [routes.admin.webhookRequests.events.index.href()]

function isUnder(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + '/')
}

/** Whether `pathname` belongs to the admin/back-office surface. */
export function isAdminAreaPath(pathname: string): boolean {
  return ADMIN_PREFIXES.some((prefix) => isUnder(pathname, prefix))
}

/**
 * Whether `pathname` is the documented customer-facing exception inside the
 * admin surface.
 */
export function isCustomerAccessPath(pathname: string): boolean {
  return CUSTOMER_ACCESS_PREFIXES.some((prefix) => isUnder(pathname, prefix))
}

/** Whether `pathname` owns its auth response (SSE endpoints). */
export function isSelfAuthenticatingPath(pathname: string): boolean {
  return SELF_AUTHENTICATING_PREFIXES.some((prefix) => isUnder(pathname, prefix))
}

/**
 * One choke point for admin authorization.
 *
 * Runs after `render()` (so the forbidden page has a renderer and CSP nonce)
 * and before the route handler. Non-admin requests are redirected to login when
 * unauthenticated and get the standard 403 page when authenticated as a
 * customer. `/admin/uploads` is the single intentional exception.
 */
export function adminAreaBoundary(): Middleware {
  let authenticate = requireAuth()
  let guard = requireAdmin()

  return async (context, next) => {
    let pathname = context.url.pathname
    if (
      !isAdminAreaPath(pathname) ||
      isCustomerAccessPath(pathname) ||
      isSelfAuthenticatingPath(pathname)
    ) {
      return next()
    }
    // requireAuth() first so an unauthenticated navigation keeps its return
    // path (`?returnTo=`); requireAdmin() then handles the authenticated
    // customer with the standard 403 page.
    return await authenticate(context, async () => await guard(context, next))
  }
}
