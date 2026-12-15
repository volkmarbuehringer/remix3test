import { clientEntry, type Handle } from 'remix/component'

const SIDEBAR_ID = 'sidebar-shell-nav'
const TOGGLE_ID = 'sidebar-shell-toggle'

/**
 * Wires the phone-only "Bereiche" button to the admin shell sidebar.
 *
 * The shell is a two-column grid on desktop; at <=768px the sidebar becomes a
 * drawer (CSS hides it until it gets `is-open`). Listeners are registered on
 * `document` and resolve the current elements by id on every click, so they
 * keep working across frame navigations that replace the shell DOM.
 */
export const SidebarToggle = clientEntry(
  import.meta.url + '#SidebarToggle',
  function SidebarToggleEntry(handle: Handle) {
    // Schedule browser-only setup after the client commit (guide 05
    // §"DOM references, global events, and cleanup"): setup also runs during
    // SSR, and the queued task is a no-op there.
    handle.queueTask(() => {
      if (handle.signal.aborted) return
      document.addEventListener(
        'click',
        (event) => {
          let target = event.target as HTMLElement | null
          if (!target) return

          let sidebar = document.getElementById(SIDEBAR_ID)
          if (!sidebar) return

          let toggle = target.closest('#' + TOGGLE_ID)
          if (toggle) {
            let open = sidebar.classList.toggle('is-open')
            toggle.setAttribute('aria-expanded', String(open))
            return
          }

          // Choosing a destination collapses the open drawer so the content is
          // visible immediately. Only an actual link qualifies: the sidebar also
          // contains the row action menus (rename/duplicate/delete) and the
          // search controls, and collapsing on those would hide the menu the
          // user just opened.
          if (
            sidebar.classList.contains('is-open') &&
            sidebar.contains(target) &&
            target.closest('a[href]')
          ) {
            sidebar.classList.remove('is-open')
            document.getElementById(TOGGLE_ID)?.setAttribute('aria-expanded', 'false')
          }
        },
        { signal: handle.signal },
      )

      // Crossing the breakpoint resets the drawer so a resize doesn't inherit a
      // stale open/closed class.
      let media = window.matchMedia('(max-width: 768px)')
      media.addEventListener(
        'change',
        (event) => {
          if (event.matches) return
          let sidebar = document.getElementById(SIDEBAR_ID)
          let toggle = document.getElementById(TOGGLE_ID)
          if (!sidebar || !toggle) return
          sidebar.classList.remove('is-open')
          toggle.setAttribute('aria-expanded', 'false')
        },
        { signal: handle.signal },
      )

      // Hydration marker for e2e: the button is server-rendered, and a click
      // before this delegated listener attaches is a silent no-op.
      document.getElementById(TOGGLE_ID)?.setAttribute('data-sidebar-toggle-ready', 'true')
    })

    return () => null
  },
)
