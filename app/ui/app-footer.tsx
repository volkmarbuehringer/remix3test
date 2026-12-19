import { type Handle } from 'remix/component'

import { legal } from '../routes.ts'
import { FooterBackToTop } from './footer-back-to-top.browser.tsx'
import {
  footerActionCss,
  footerCopyrightCss,
  footerCss,
  footerInnerAppCss,
  footerInnerCss,
  footerLegalNavCss,
  footerLinkCss,
  footerShortcutCss,
  footerUtilityCss,
} from './footer-styles.ts'
import { Glyph } from './theme/glyph/glyph.tsx'

type FooterSurface = 'public' | 'app'

interface AppFooterProps {
  /**
   * `public` is used by the landing and legal pages; `app` additionally exposes
   * the in-product "Nach oben" action because those pages scroll inside the
   * bounded page container rather than the document.
   */
  surface?: FooterSurface
}

/**
 * Shared footer for every full-document page.
 *
 * It is a compact utility/trust bar, not a second navigation menu: legal and
 * contact links in the centre, copyright on the left, and real actions
 * (command palette, back-to-top) on the right.
 */
export function AppFooter(handle: Handle<AppFooterProps>) {
  return () => {
    let surface = handle.props.surface ?? 'public'
    return (
      <footer data-app-footer={surface} mix={footerCss}>
        <div mix={surface === 'app' ? footerInnerAppCss : footerInnerCss}>
          <p mix={footerCopyrightCss}>
            &copy; {new Date().getFullYear()} newapp<span aria-hidden="true">.</span>
          </p>
          <nav mix={footerLegalNavCss} aria-label="Rechtliches und Kontakt">
            <a href={legal.impressum.href()} mix={footerLinkCss}>
              Impressum
            </a>
            <a href={legal.datenschutz.href()} mix={footerLinkCss}>
              Datenschutz
            </a>
            <a href="mailto:hallo@newapp.example" mix={footerLinkCss}>
              Kontakt
            </a>
          </nav>
          <div mix={footerUtilityCss}>
            <button
              type="button"
              data-command-palette-open=""
              aria-label="Befehlspalette öffnen (Strg+K)"
              mix={footerActionCss}
            >
              <Glyph name="search" width={12} height={12} />
              <span>Suche</span>
              <kbd aria-hidden="true" mix={footerShortcutCss}>
                Strg K
              </kbd>
            </button>
            {surface === 'app' ? <FooterBackToTop /> : null}
          </div>
        </div>
      </footer>
    )
  }
}
