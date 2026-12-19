import type { Handle, RemixNode } from 'remix/component'
import { clientEntry, css, on, ref } from 'remix/component'

import { Glyph } from './theme/glyph/glyph.tsx'
import { theme } from './theme/theme.ts'

export interface CommandPaletteItem {
  label: string
  href: string
  group: string
}

interface CommandPaletteDialogProps {
  items: readonly CommandPaletteItem[]
  open: boolean
  onClose: () => void
  /** Element focused before the palette opened, restored by the dialog. */
  returnFocus?: HTMLElement | null | undefined
}

type CommandPaletteDialogComponent = (handle: Handle<CommandPaletteDialogProps>) => () => RemixNode

let loadedDialog: CommandPaletteDialogComponent | null = null
let loadingDialog: Promise<CommandPaletteDialogComponent> | null = null

/**
 * Loads the heavy dialog (and `@remix-run/ui/dialog`) only on first intent.
 * The always-loaded host stays tiny: one button and one document key listener.
 */
function loadDialog(): Promise<CommandPaletteDialogComponent> {
  if (loadedDialog) return Promise.resolve(loadedDialog)
  loadingDialog ??= import('./command-palette-dialog.browser.tsx')
    .then((module) => {
      loadedDialog = module.CommandPaletteDialog
      return loadedDialog
    })
    .catch((error) => {
      loadingDialog = null
      throw error
    })
  return loadingDialog
}

const triggerStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '34px',
  height: '34px',
  padding: 0,
  border: 'none',
  borderRadius: theme.radius.sm,
  background: 'transparent',
  color: theme.colors.text.primary,
  cursor: 'pointer',
  '&:hover': { background: theme.surface.lvl2 },
  '&:focus-visible': {
    outline: `2px solid ${theme.colors.focus.ring}`,
    outlineOffset: '1px',
  },
})

const hiddenMarkerStyle = css({ display: 'none' })

/**
 * Shell-owned host for the lazy command palette.
 *
 * Mirrors the record-store Now Playing boundary: this module loads on every
 * page but owns only the lazy-loading boundary and the trigger; the dialog
 * module, its dialog stack, and filtering code download on first hover/focus/
 * click or Ctrl/Cmd+K. The palette is a normal global widget, so it survives
 * same-document frame swaps while open.
 */
export const CommandPaletteHost = clientEntry(
  import.meta.url + '#CommandPaletteHost',
  function CommandPaletteHost(handle: Handle<{ items: readonly CommandPaletteItem[] }>) {
    let PaletteDialog = loadedDialog
    let open = false
    let pendingOpen = false
    let triggerEl: HTMLButtonElement | null = null
    let returnFocus: HTMLElement | null = null

    function captureReturnFocus(fallbackTrigger?: HTMLElement | null) {
      if (open) return
      let active = document.activeElement
      returnFocus =
        active instanceof HTMLElement && active !== document.body
          ? active
          : (fallbackTrigger ?? triggerEl)
    }

    function warm() {
      void loadDialog().catch((error) => console.error('Failed to load command palette:', error))
    }

    function requestOpen(fallbackTrigger?: HTMLElement | null) {
      captureReturnFocus(fallbackTrigger)
      if (PaletteDialog) {
        open = true
        void handle.update()
        return
      }
      pendingOpen = true
      void loadDialog()
        .then((component) => {
          if (handle.signal.aborted) return
          PaletteDialog = component
          if (pendingOpen) {
            pendingOpen = false
            open = true
          }
          void handle.update()
        })
        .catch((error) => {
          pendingOpen = false
          console.error('Failed to load command palette:', error)
        })
    }

    function close() {
      open = false
      void handle.update()
    }

    return () => (
      <>
        <span
          data-command-palette-ready=""
          mix={[
            hiddenMarkerStyle,
            ref((_node, signal) => {
              document.addEventListener(
                'keydown',
                (event) => {
                  if (
                    event.defaultPrevented ||
                    !(event.metaKey || event.ctrlKey) ||
                    event.key.toLowerCase() !== 'k'
                  ) {
                    return
                  }
                  event.preventDefault()
                  requestOpen()
                },
                { signal },
              )
              // Delegated opener for the shared footer trigger. Footer is
              // rendered outside this component and stays server-only, so a
              // data attribute avoids a second client entry just to open the
              // dialog.
              document.addEventListener(
                'click',
                (event) => {
                  let target = event.target
                  if (!(target instanceof Element)) return
                  let trigger = target.closest<HTMLElement>('[data-command-palette-open]')
                  if (!trigger) return
                  event.preventDefault()
                  requestOpen(trigger)
                },
                { signal },
              )
            }),
          ]}
        />
        <button
          type="button"
          data-command-palette-trigger=""
          aria-label="Befehlspalette öffnen"
          title="Befehlspalette (Strg+K)"
          mix={[
            triggerStyle,
            ref((node: HTMLButtonElement) => {
              triggerEl = node
            }),
            on('pointerenter', warm),
            on('focus', warm),
            on('click', () => requestOpen()),
          ]}
        >
          <Glyph name="search" width={18} height={18} />
        </button>
        {PaletteDialog ? (
          <PaletteDialog
            items={handle.props.items}
            open={open}
            onClose={close}
            returnFocus={returnFocus}
          />
        ) : null}
      </>
    )
  },
)
