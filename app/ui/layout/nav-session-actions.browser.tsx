import * as tooltip from '@remix-run/ui/tooltip'
import { clientEntry, type Handle } from 'remix/component'

import { Glyph } from '../theme/glyph/glyph.tsx'
import { Tooltip } from '../theme/tooltip.tsx'
import { iconLinkCss, logoutBtnCss, logoutFormCss, navCollapseCss } from './nav-actions-styles.ts'

interface NavSessionActionsProps {
  csrfToken?: string | undefined
  logoutAction: string
  settingsDocument: boolean
  settingsHref: string
}

/**
 * Settings and logout icon links in the header.
 *
 * A client entry (rather than plain server markup) so the vendor tooltip can
 * attach focus/hover behavior; both controls remain ordinary links/buttons and
 * work without JavaScript. The labels stay German, matching the visible UI.
 */
export const NavSessionActions = clientEntry(
  import.meta.url + '#NavSessionActions',
  function NavSessionActionsEntry(handle: Handle<NavSessionActionsProps>) {
    return () => {
      let { csrfToken, logoutAction, settingsDocument, settingsHref } = handle.props

      return (
        <div mix={navCollapseCss}>
          <tooltip.GroupContext>
            <Tooltip label="Einstellungen">
              <a
                href={settingsHref}
                {...(settingsDocument ? { 'data-rmx-document': '' } : {})}
                mix={[iconLinkCss, tooltip.trigger()]}
                aria-label="Einstellungen"
              >
                <Glyph name="cog" width={18} height={18} />
              </a>
            </Tooltip>
            <form method="POST" action={logoutAction} mix={logoutFormCss}>
              {csrfToken ? <input type="hidden" name="_csrf" value={csrfToken} /> : null}
              <Tooltip label="Abmelden">
                <button type="submit" mix={[logoutBtnCss, tooltip.trigger()]} aria-label="Abmelden">
                  <Glyph name="close" width={18} height={18} />
                </button>
              </Tooltip>
            </form>
          </tooltip.GroupContext>
        </div>
      )
    }
  },
)
