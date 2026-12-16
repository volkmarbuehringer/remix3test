import * as tooltip from '@remix-run/ui/tooltip'
import { clientEntry, css, on, ref, type Handle } from 'remix/component'

import { theme } from './theme/theme.ts'
import { Glyph } from './theme/glyph/glyph.tsx'
import { Tooltip } from './theme/tooltip.tsx'
import { prefersReducedMotion } from '../utils/motion.ts'

/**
 * Dark/light switcher, rendered in the document shell (main-nav). The button
 * is component-owned DOM: the click handler is bound via `on('click')` to the
 * actual button, so it is removed when the button is removed — no delegated
 * document listener and no module-scoped guard.
 *
 * The toggle flips `data-theme` on <html> and mirrors the choice into
 * localStorage (the no-flash inline script on next load) and a `theme` cookie
 * (the server reads it for the first paint). `<html>` declares
 * `data-rmx-preserve-attrs="data-theme"` so a frame reconcile keeps the
 * client-owned attribute.
 */

const COOKIE_META = 'path=/; max-age=31536000; SameSite=Lax'

type ViewTransitionLike = {
  ready?: Promise<unknown>
  finished?: Promise<unknown>
}

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => ViewTransitionLike | undefined
}

function applyTheme(): void {
  let html = document.documentElement
  let isDark = html.getAttribute('data-theme') === 'dark'
  if (isDark) {
    // Set an explicit `light` attribute (rather than removing it) so
    // `color-scheme: light` keeps vendor `light-dark(...)` styles in the app
    // theme even when the OS preference is dark.
    html.setAttribute('data-theme', 'light')
    localStorage.setItem('theme', 'light')
    document.cookie = `theme=light; ${COOKIE_META}`
  } else {
    html.setAttribute('data-theme', 'dark')
    localStorage.setItem('theme', 'dark')
    document.cookie = `theme=dark; ${COOKIE_META}`
  }
}

/**
 * Flip the theme inside a same-document View Transition when the platform
 * supports it. The browser snapshots the old palette, runs the update, then
 * cross-fades; unsupported browsers and reduced-motion users get the plain
 * synchronous flip.
 */
function toggleTheme(): void {
  let viewTransitionDocument = document as ViewTransitionDocument
  if (typeof viewTransitionDocument.startViewTransition !== 'function' || prefersReducedMotion()) {
    applyTheme()
    return
  }

  let applied = false
  let update = () => {
    applied = true
    applyTheme()
  }
  try {
    let transition = viewTransitionDocument.startViewTransition(update)
    // A newer transition skips the previous one and rejects its `ready` (and
    // `finished` when aborted) promises. No caller awaits them here, so absorb
    // the rejections instead of surfacing an unhandled AbortError.
    void transition?.ready?.catch(() => {})
    void transition?.finished?.catch(() => {})
  } catch {
    // If the platform refuses to start (hidden document, racing transition),
    // the setter must still run exactly once.
    if (!applied) applyTheme()
  }
}

export const ThemeToggle = clientEntry(
  import.meta.url + '#ThemeToggle',
  function ThemeToggle(_handle: Handle) {
    return () => (
      <Tooltip label="Design umschalten">
        <button
          id="theme-toggle"
          aria-label="Design umschalten"
          mix={[
            themeBtnCss,
            tooltip.trigger(),
            // Hydration signal for e2e: the tooltip listeners are attached
            // only after the client entry runs.
            ref((el) => {
              el.dataset.themeToggleReady = 'true'
            }),
            on('click', toggleTheme),
          ]}
          type="button"
        >
          <Glyph name="moon" width={16} height={16} />
        </button>
      </Tooltip>
    )
  },
)

// ── Styles (moved from main-nav.tsx with the button markup) ──

const themeBtnCss = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  color: theme.colors.text.secondary,
  minWidth: '2.75rem',
  minHeight: '2.75rem',
  borderRadius: theme.radius.md,
  marginLeft: theme.space.xs,
  transition: 'color 150ms ease, background-color 150ms ease',
  '&:hover': { color: theme.colors.text.primary, background: theme.surface.lvl2 },
})
