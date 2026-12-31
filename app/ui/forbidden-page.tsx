import type { Handle, RemixNode } from 'remix/component'
import { css } from 'remix/component'
import { theme } from '../ui/theme/theme.ts'
import { routes } from '../routes.ts'

import { Layout } from './layout.tsx'

interface ForbiddenPageProps {
  /** Optional message to display below the title. Defaults to a generic message. */
  message?: string
  /**
   * Render the frame-safe fragment without the document shell. The default is
   * a complete document via `Layout`, because a browser navigation to a
   * forbidden page must still get the shared shell (guide 04 §"Document
   * shells, head content, and HTML responses").
   */
  frame?: boolean
}

const DEFAULT_MESSAGE = 'Sie haben keine Administratorberechtigung für diesen Bereich.'

function ForbiddenPanel(handle: Handle<{ message: string }>) {
  return () => (
    <div data-forbidden="true" mix={pageCss}>
      <div mix={cardCss}>
        <h1 mix={titleCss}>403</h1>
        <p mix={messageCss}>{handle.props.message}</p>
        <a href={routes.home.href()} mix={linkCss}>
          Zur Startseite
        </a>
      </div>
    </div>
  )
}

/**
 * Renders the 403 Forbidden node directly from props. Used by middleware (e.g.
 * {@link requireAdmin}) that must produce a node outside a component frame.
 *
 * Document navigations get the app's shared `Layout`/`Document` shell; frame
 * subrequests get only the panel so the frame response stays a fragment.
 */
export function renderForbiddenPage(props: ForbiddenPageProps = {}): RemixNode {
  let message = props.message ?? DEFAULT_MESSAGE
  let panel = <ForbiddenPanel message={message} />
  return props.frame ? panel : <Layout title="Zugriff verweigert">{panel}</Layout>
}

const pageCss = css({
  fontFamily: theme.fontFamily.sans,
  display: 'flex',
  justifyContent: 'center',
  alignItems: 'center',
  minHeight: '100vh',
  margin: 0,
  backgroundColor: theme.surface.lvl0,
  color: theme.colors.text.primary,
})

const cardCss = css({
  textAlign: 'center',
  padding: theme.space.xxl,
  maxWidth: '480px',
})

const titleCss = css({
  fontSize: theme.fontSize.xxl,
  fontWeight: theme.fontWeight.bold,
  margin: 0,
  color: theme.surface.dangerText,
})

const messageCss = css({
  fontSize: theme.fontSize.lg,
  color: theme.colors.text.secondary,
  margin: `${theme.space.sm} 0 ${theme.space.lg}`,
})

const linkCss = css({
  color: theme.colors.text.link,
  textDecoration: 'underline',
  fontSize: theme.fontSize.md,
  '&:hover': {
    opacity: 0.8,
  },
})
