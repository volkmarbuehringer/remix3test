import type { Handle, RemixNode } from 'remix/component'
import { css } from 'remix/component'
import { ImportMap } from 'remix/component/server'
import { getContext } from 'remix/middleware/async-context'
import { Cookie } from 'remix/headers/cookie'
import { theme as themeTokens, RMX_01_GLYPHS } from '../ui/theme/theme.ts'

import { routes } from '../routes.ts'
import { DarkTheme, Theme } from '../theme.tsx'
import { getCsrfToken } from 'remix/middleware/csrf'
import { getAssetEntry } from '../middleware/asset-entry.ts'
import { getCspNonce } from '../middleware/security-headers.ts'
import { themeBootstrapScript } from './theme-bootstrap.ts'
import { viewportBootstrapScript } from './viewport-bootstrap.ts'
import { FlashAnnouncer } from './flash-announcer.browser.tsx'
import { ToastHost } from './toast-host.browser.tsx'
import { ConfirmDelete } from './confirm-delete.browser.tsx'
import { APP_OVERLAY_ROOT_ID } from './overlay-root.tsx'
import { motion } from './theme/motion.ts'

interface DocumentProps {
  children?: RemixNode
  /** App-controlled head nodes only; never pass user input or `unsafeHTML()` here. */
  head?: RemixNode
  title?: string | undefined
  description?: string | undefined
  ogImage?: string | undefined
  ogType?: string | undefined
}

const DEFAULT_TITLE = readAppDisplayName('Newapp')

// Vendor popovers/dialogs portal to <body> and paint with a small
// `--rmx-layer-order` z-index (default `--rmx-layer-base: 0`), so they no
// longer sit in the browser's top layer. Keeping the app's own z-index layers
// (sticky nav, grids, dialogs' in-page neighbours) inside one isolated
// stacking context lets those portaled surfaces paint above all of them.
// Portals must stay outside this wrapper (they target <body>).
const appContentCss = css({
  display: 'flex',
  flexDirection: 'column',
  flex: '1 1 0',
  minHeight: 0,
  isolation: 'isolate',
})

function getThemeFromCookie(): string | null {
  try {
    let cookieHeader = getContext().request.headers.get('Cookie') ?? ''
    return Cookie.from(cookieHeader).get('theme') ?? null
  } catch {
    // getContext() may not be available
  }
  return null
}

export function Document(handle: Handle<DocumentProps>) {
  return () => {
    let {
      title = DEFAULT_TITLE,
      description,
      ogImage,
      ogType = 'website',
      children,
      head,
    } = handle.props
    let theme = getThemeFromCookie()
    // Preserve the explicit choice; no attribute means "follow the OS", which
    // <meta name="color-scheme" content="light dark"> already handles.
    let dataTheme = theme === 'dark' || theme === 'light' ? theme : undefined
    let nonce = getCspNonce()
    let entry = getAssetEntry()

    return (
      <html
        lang="de"
        data-rmx-preserve-attrs="data-theme"
        data-theme={dataTheme}
        mix={css({ overflowY: 'scroll' })}
      >
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <meta name="color-scheme" content="light dark" />
          <CsrfMetaTag />
          <title>{title}</title>
          {description ? <meta name="description" content={description} /> : null}
          <meta property="og:title" content={title} />
          {description ? <meta property="og:description" content={description} /> : null}
          <meta property="og:type" content={ogType} />
          {ogImage ? <meta property="og:image" content={ogImage} /> : null}
          <meta name="twitter:card" content={ogImage ? 'summary_large_image' : 'summary'} />
          {/* Served from `public/` so `img-src` never needs a `data:` source. */}
          <link rel="icon" href="/favicon.svg" />
          {/* Self-hosted (see public/fonts) — never load webfonts from a third-party CDN. */}
          <link rel="stylesheet" href="/fonts/fonts.css" />
          <Theme nonce={nonce} />
          <DarkTheme.Style nonce={nonce} />
          {head}
          <style nonce={nonce}>{`
            /* Used by app/ui/connection-indicator.browser.tsx. It lives in the
               shell so the component does not render a <style> inside its <div>
               (invalid content model). */
            @keyframes sse-pulse {
              0%, 100% { opacity: 1; }
              50% { opacity: 0.4; }
            }
            /* Used by app/assets/streams/public/support-agent-stream.tsx. A
               client-created <style> cannot carry the request nonce, so its
               thinking-dots animation lives in the nonced shell. */
            @keyframes support-agent-dots {
              0%, 20% { content: ''; }
              40% { content: '.'; }
              60% { content: '..'; }
              80%, 100% { content: '...'; }
            }
            .support-agent-dots::after {
              content: '';
              animation: support-agent-dots 1.2s infinite;
            }
            /* The hidden attribute must win over an authored display rule (the
               resource search toggles it while the cards keep their flex
               display). */
            [hidden] { display: none !important; }
            /* The explicit theme must also drive color-scheme: vendor
               light-dark(...) styles (menus, buttons) resolve from the used
               color scheme, not from the data-theme attribute directly. */
            html[data-theme="dark"] { color-scheme: dark; }
            html[data-theme="light"] { color-scheme: light; }
            /* Server-rendered panels (app/ui/mixins/panel-entrance.ts) animate
               from CSS so they do not need a hydration boundary. */
            @keyframes app-panel-enter {
              from { opacity: 0; transform: translateY(4px); }
              to { opacity: 1; transform: none; }
            }
            /* Cross-document View Transitions for full-document navigations
               (login/logout and links marked data-rmx-document). Frame swaps
               never trigger a document navigation and stay untouched.
               Supported by Chrome 126+ and Safari 18.2+; other browsers ignore
               the at-rule and keep the normal navigation. The media guard also
               opts reduced-motion users out before the UA snapshots a page. */
            @media (prefers-reduced-motion: no-preference) {
              @view-transition { navigation: auto; }
            }
            /* Scoped same-document frame transition
               (app/assets/frame-transition.browser.ts, admin lists grid ⇄ editor).
               Only the named region participates, so the unchanged shell keeps
               painting instead of cross-fading the whole viewport. The attribute
               is set immediately before startViewTransition() and removed when the
               transition settles; reduced motion is checked in script before the
               attribute is set. */
            html[data-frame-transition]::view-transition-old(root),
            html[data-frame-transition]::view-transition-new(root) {
              display: none;
            }
            html[data-frame-transition]::view-transition-group(admin-lists-content) {
              animation-duration: ${motion.duration.emphasis};
            }
            /* Page-level sequential fade for frame navigations between pages.
               Only the named page content region fades; the shell stays live.
               The explicit keyframes replace the UA cross-fade/plus-lighter blend
               so the old page reaches zero opacity before the new page appears. */
            @keyframes app-frame-page-fade-out {
              from { opacity: 1; }
              to { opacity: 0; }
            }
            @keyframes app-frame-page-fade-in {
              from { opacity: 0; }
              to { opacity: 1; }
            }
            html[data-frame-transition]::view-transition-group(app-page-content) {
              animation: none;
            }
            html[data-frame-transition]::view-transition-old(app-page-content) {
              animation-name: app-frame-page-fade-out;
              animation-duration: ${motion.duration.fast};
              animation-timing-function: linear;
              animation-fill-mode: both;
              mix-blend-mode: normal;
            }
            html[data-frame-transition]::view-transition-new(app-page-content) {
              animation-name: app-frame-page-fade-in;
              animation-duration: ${motion.duration.emphasis};
              animation-delay: ${motion.duration.fast};
              animation-timing-function: cubic-bezier(0, 0, 0.2, 1);
              animation-fill-mode: both;
              mix-blend-mode: normal;
            }
            /* Global reduced-motion guard: component-level CSS transitions
               (hover lifts, nav fades) have no local prefers-reduced-motion
               rule of their own, so kill movement in the shell. The single
               iteration also stops infinite animations (connection pulse,
               thinking dots) instead of cycling them every 0.01ms. */
            @media (prefers-reduced-motion: reduce) {
              body { transition: none !important; }
              *, *::before, *::after {
                transition: none !important;
                animation-duration: 0.01ms !important;
                animation-iteration-count: 1 !important;
              }
              html[data-frame-transition]::view-transition-old(app-page-content),
              html[data-frame-transition]::view-transition-new(app-page-content) {
                animation: none;
              }
            }
          `}</style>
          <script nonce={nonce}>{themeBootstrapScript}</script>
          <script nonce={nonce}>{viewportBootstrapScript}</script>
          {(() => {
            if (!entry) return null
            return (
              <>
                {/* The renderer inherits the csp() nonce for the generated import map. */}
                <ImportMap value={entry.importMap} />
                {entry.preloads.map((href) => (
                  // The Firefox multiple-import-maps polyfill evaluates the
                  // polyfilled graph from blob URLs; those module scripts inherit
                  // this document's nonce, so `script-src` needs no `blob:` source
                  // only while the entry and preloads are nonced (vendor README).
                  <link key={href} rel="modulepreload" href={href} nonce={nonce} />
                ))}
              </>
            )
          })()}
          {/* Guide 04 §"Document shells, head content, and HTML responses": the
              browser entry script belongs in <head>. It is a module script, so it
              is deferred until the document is parsed. The fallback covers a
              document rendered outside the asset-entry middleware; a real
              document request fails loudly before this can reach the browser. */}
          <script
            type="module"
            src={entry?.href ?? routes.assets.href({ path: 'app/assets/entry.tsx' })}
            nonce={nonce}
          />
        </head>
        <body
          mix={css({
            margin: 0,
            fontFamily: themeTokens.fontFamily.sans,
            backgroundColor: themeTokens.surface.lvl0,
            color: themeTokens.colors.text.primary,
            display: 'flex',
            flexDirection: 'column',
            minHeight: '100vh',
            transition: `background-color ${motion.duration.base} ease, color ${motion.duration.base} ease`,
          })}
        >
          <RMX_01_GLYPHS />
          {/* Persistent live region for the one-shot success flash; it lives
              outside every frame so a frame swap cannot replace it with a new
              live region (which screen readers do not announce). */}
          <FlashAnnouncer />
          <ToastHost />
          <ConfirmDelete />
          <div data-app-content="" mix={appContentCss}>
            {children}
          </div>
          {/* Shell-owned portal destination (app/ui/overlay-root.tsx). It must
              stay outside every frame and after the shell so client overlay
              layers land last in DOM/tab order and outside the named
              view-transition regions. */}
          <div id={APP_OVERLAY_ROOT_ID} />
        </body>
      </html>
    )
  }
}

function CsrfMetaTag() {
  return () => {
    try {
      let token = getCsrfToken(getContext())
      return <meta name="csrf-token" content={token} />
    } catch {
      return null
    }
  }
}

function readAppDisplayName(value: string): string {
  return value.startsWith('%%') ? 'Remix App' : decodeURIComponent(value)
}
