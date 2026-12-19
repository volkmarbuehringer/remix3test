import { clientEntry, on, ref, type Handle } from 'remix/component'

import { prefersReducedMotion } from '../utils/motion.ts'
import { footerActionCss } from './footer-styles.ts'
import { Glyph } from './theme/glyph/glyph.tsx'

/**
 * "Nach oben" utility for authenticated product pages.
 *
 * Product pages scroll inside `[data-page-scroller]`, not the document, so a
 * plain `#` anchor would leave the real scroller where it is. The button also
 * moves focus to the page heading after scrolling, keeping keyboard users at
 * the start of the content instead of stranded in the footer.
 */
export const FooterBackToTop = clientEntry(
  import.meta.url + '#FooterBackToTop',
  function FooterBackToTop(_handle: Handle) {
    function backToTop() {
      let scroller = document.querySelector<HTMLElement>('[data-page-scroller]')
      let behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth'
      if (scroller) scroller.scrollTo({ top: 0, behavior })
      else window.scrollTo({ top: 0, behavior })

      let heading = (scroller ?? document).querySelector<HTMLElement>('h1')
      if (heading) {
        if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1')
        heading.focus({ preventScroll: true })
      }
    }

    return () => (
      <button
        type="button"
        data-footer-back-to-top=""
        mix={[
          footerActionCss,
          ref((el) => {
            el.dataset.footerBackToTopReady = 'true'
          }),
          on('click', backToTop),
        ]}
      >
        <Glyph name="chevronUp" width={12} height={12} />
        <span>Nach oben</span>
      </button>
    )
  },
)
