import { createController } from 'remix/router'
import { redirect } from 'remix/response/redirect'
import * as s from 'remix/data-schema'

import { requireAuth } from '../../../middleware/auth.ts'
import { requireAdmin } from '../../../middleware/admin.ts'
import { renderAdminPage } from '../../../ui/admin-layout.tsx'
import { AdminDashboardContent } from '../../../ui/admin-page.tsx'
import { getSelfFrameTarget } from '../../../utils/frame-target.ts'
import { countDashboardStats } from '../../../data/admin-dashboard.ts'
import {
  clearPageSize,
  isPageSizeKey,
  pageKeyFormSchema,
  pageSizeFormSchema,
  setPageSize,
} from '../../../utils/get-page-size.ts'
import { routes } from '../../../routes.ts'
import { flashError } from '../../../utils/flash.ts'

export default createController(routes.admin, {
  middleware: [requireAuth(), requireAdmin()],

  actions: {
    async index(context) {
      let stats = await countDashboardStats(context.db)
      return renderAdminPage(
        context.render,
        'dashboard',
        <AdminDashboardContent stats={stats} frameTarget={getSelfFrameTarget()} />,
      )
    },

    // Shared "Einträge pro Seite" endpoint behind every admin grid, mirroring
    // routes.verwaltung.pageSize. The control submits the page key and the
    // grid URL to return to; a change resets paging so a stale page/offset
    // cannot land on an out-of-range page.
    async pageSize(context) {
      let session = context.session
      if (session) {
        if (context.formData.get('_action') === 'reset-page-size') {
          let parsed = s.parseSafe(pageKeyFormSchema, context.formData)
          if (parsed.success && isPageSizeKey(parsed.value.pageKey)) {
            clearPageSize(session, parsed.value.pageKey)
          } else {
            flashError(session, 'Unbekannter Seitenbereich.')
          }
        } else {
          let parsed = s.parseSafe(pageSizeFormSchema, context.formData)
          if (parsed.success && isPageSizeKey(parsed.value.pageKey)) {
            setPageSize(session, parsed.value.pageSize, parsed.value.pageKey)
          } else {
            flashError(
              session,
              parsed.success
                ? 'Unbekannter Seitenbereich.'
                : (parsed.issues[0]?.message ?? 'Ungültige Einträge pro Seite.'),
            )
          }
        }
      }
      return redirect(adminReturnTo(context.formData), 303)
    },

    // GET twin for a frame reload of the POST action path.
    async pageSizeResolve(context) {
      let returnTo = context.url.searchParams.get('returnTo')
      let data = new FormData()
      if (returnTo) data.set('returnTo', returnTo)
      return redirect(adminReturnTo(data), 303)
    },
  },
})

/**
 * Resolve the grid URL to return to after saving a page size. The value is a
 * client-supplied form field, so it must resolve to a same-app path under
 * /admin; anything else falls back to the dashboard. Offset and the uploads
 * page param are dropped because changing the page size invalidates the
 * position.
 */
function adminReturnTo(formData: FormData): string {
  let fallback = routes.admin.index.href()
  let raw = formData.get('returnTo')
  if (typeof raw !== 'string' || raw.length === 0) return fallback

  let url: URL
  try {
    url = new URL(raw, 'http://internal.invalid')
  } catch {
    return fallback
  }
  if (url.origin !== 'http://internal.invalid') return fallback
  let root = routes.admin.index.href()
  if (url.pathname !== root && !url.pathname.startsWith(root + '/')) return fallback

  url.searchParams.delete('offset')
  url.searchParams.delete('page')
  let query = url.searchParams.toString()
  return url.pathname + (query ? '?' + query : '')
}
