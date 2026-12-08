import { createMixin } from 'remix/component'

/**
 * Hides a menu item on wide viewports, for actions that already exist as
 * visible toolbar controls there and only fold into the "…" menu on the
 * narrow/touch layout.
 *
 * `menu.item()` decides whether an item is interactable from the `hidden`
 * property, not from computed `display`. A `display: none` media query would
 * therefore leave a hidden item in the menu's keyboard rotation and let Enter
 * activate a control the user cannot see, so keep the attribute in sync with
 * the same breakpoint the toolbar uses.
 */
export const touchOnlyMenuItem = createMixin<HTMLElement>(
  (handle) => {
    let media = window.matchMedia('(max-width: 768px)')
    let node: HTMLElement | undefined
    let listening = false

    let sync = () => {
      if (node) node.hidden = !media.matches
    }

    handle.addEventListener('insert', (event) => {
      node = event.node as HTMLElement
      if (!listening) {
        listening = true
        media.addEventListener('change', sync, { signal: handle.signal })
      }
      sync()
    })

    handle.addEventListener('remove', () => {
      node = undefined
    })

    return () => {
      sync()
      return handle.element
    }
  },
  { ssr: false },
)()
