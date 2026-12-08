import * as tooltip from '@remix-run/ui/tooltip'
import { clientEntry, css, type Handle } from 'remix/component'

import { theme } from '../theme/theme.ts'
import { Glyph } from '../theme/glyph/glyph.tsx'
import { Tooltip } from '../theme/tooltip.tsx'

interface ChatlogCloseLinkProps {
  closeHref: string
  returnId?: string | undefined
}

/**
 * The chatlog pane's close control.
 *
 * A client entry so the vendor tooltip can hydrate; the anchor keeps its
 * `data-chatlog-close`/`data-chatlog-return` contract for the pane's delegated
 * close handler and its real href for the no-JS path.
 */
export const ChatlogCloseLink = clientEntry(
  import.meta.url + '#ChatlogCloseLink',
  function ChatlogCloseLinkEntry(handle: Handle<ChatlogCloseLinkProps>) {
    return () => {
      let { closeHref, returnId } = handle.props

      return (
        <Tooltip label="Konversation schließen">
          <a
            href={closeHref}
            data-chatlog-close="true"
            data-chatlog-return={returnId ?? ''}
            aria-label="Konversation schließen"
            mix={[closeButtonStyle, tooltip.trigger()]}
          >
            <Glyph name="close" width={14} height={14} />
          </a>
        </Tooltip>
      )
    }
  },
)

/** Header close control, matching the editor panels' icon close button. */
const closeButtonStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '1.75rem',
  height: '1.75rem',
  flexShrink: 0,
  borderRadius: theme.radius.sm,
  color: theme.colors.text.muted,
  textDecoration: 'none',
  '&:hover': { background: theme.surface.lvl3, color: theme.colors.text.primary },
  '&:focus-visible': {
    outline: '2px solid ' + theme.colors.focus.ring,
    outlineOffset: '1px',
  },
})
