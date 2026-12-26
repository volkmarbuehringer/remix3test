import { createController } from 'remix/router'
import { redirect } from 'remix/response/redirect'
import * as s from 'remix/data-schema'
import { requireAuth } from '../../middleware/auth.ts'
import { requireAdmin } from '../../middleware/admin.ts'
import { renderVerwaltungPage } from '../../ui/verwaltung-layout.tsx'
import { VerwaltungDashboardContent } from '../../ui/verwaltung-page.tsx'
import { getSelfFrameTarget } from '../../utils/frame-target.ts'
import { countDashboardStats } from '../../data/admin-dashboard.ts'
import {
  clearPageSize,
  isPageSizeKey,
  pageKeyFormSchema,
  pageSizeFormSchema,
  setPageSize,
} from '../../utils/get-page-size.ts'
import { routes } from '../../routes.ts'
import { flashError } from '../../utils/flash.ts'
export default createController(routes.verwaltung, {
  middleware: [requireAuth(), requireAdmin()],

  actions: {
    async index(context) {
      let stats = await countDashboardStats(context.db)
      return renderVerwaltungPage(
        context.render,
        <VerwaltungDashboardContent stats={stats} frameTarget={getSelfFrameTarget()} />,
        {
          title: 'Übersicht – Verwaltung',
        },
      )
    },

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
      return redirect(verwaltungReturnTo(context.formData), 303)
    },

    // GET twin for a frame reload of the POST action path.
    async pageSizeResolve(context) {
      let returnTo = context.url.searchParams.get('returnTo')
      let data = new FormData()
      if (returnTo) data.set('returnTo', returnTo)
      return redirect(verwaltungReturnTo(data), 303)
    },
  },
})

/**
 * Resolve the grid URL to return to after saving a page size. The value is a
 * client-supplied form field, so it must resolve to a same-app path under
 * /verwaltung; anything else falls back to the dashboard. `offset` is dropped
 * because changing the page size invalidates the current page position.
 */
function verwaltungReturnTo(formData: FormData): string {
  let fallback = routes.verwaltung.index.href()
  let raw = formData.get('returnTo')
  if (typeof raw !== 'string' || raw.length === 0) return fallback

  let url: URL
  try {
    url = new URL(raw, 'http://internal.invalid')
  } catch {
    return fallback
  }
  if (url.origin !== 'http://internal.invalid') return fallback
  let root = routes.verwaltung.index.href()
  if (url.pathname !== root && !url.pathname.startsWith(root + '/')) return fallback

  url.searchParams.delete('offset')
  let query = url.searchParams.toString()
  return url.pathname + (query ? '?' + query : '')
}
