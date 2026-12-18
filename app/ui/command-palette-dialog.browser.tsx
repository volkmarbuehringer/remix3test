import * as dialog from '@remix-run/ui/dialog'
import type { Handle } from 'remix/component'
import { css, on, ref } from 'remix/component'

import type { CommandPaletteItem } from './command-palette.browser.tsx'
import { theme } from './theme/theme.ts'

interface CommandPaletteDialogProps {
  items: readonly CommandPaletteItem[]
  open: boolean
  onClose: () => void
  returnFocus?: HTMLElement | null | undefined
}

const backdropStyle = css({
  backgroundColor: theme.colors.overlay.scrim,
  '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
})

const surfaceStyle = css({
  inset: 0,
  width: 'min(620px, calc(100vw - 2rem))',
  height: 'max-content',
  maxHeight: 'min(70dvh, 540px)',
  margin: 'auto',
  overflow: 'hidden',
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
  background: theme.surface.lvl0,
  color: theme.colors.text.primary,
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.lg,
  boxShadow: theme.shadow.md,
  fontFamily: theme.fontFamily.sans,
})

const inputWrapStyle = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.sm,
  padding: `${theme.space.md} ${theme.space.lg}`,
  borderBottom: `1px solid ${theme.colors.border.subtle}`,
})

const inputStyle = css({
  flex: 1,
  minWidth: 0,
  border: 'none',
  outline: 'none',
  background: 'transparent',
  color: theme.colors.text.primary,
  font: 'inherit',
  fontSize: theme.fontSize.md,
  '&::placeholder': { color: theme.colors.text.muted },
})

const hintStyle = css({
  flexShrink: 0,
  fontSize: theme.fontSize.xxs,
  color: theme.colors.text.muted,
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.sm,
  padding: '2px 6px',
})

const listStyle = css({
  margin: 0,
  padding: theme.space.xs,
  listStyle: 'none',
  overflowY: 'auto',
  flex: 1,
  minHeight: 0,
})

const itemStyle = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.space.md,
  width: '100%',
  boxSizing: 'border-box',
  padding: `${theme.space.sm} ${theme.space.md}`,
  border: 'none',
  borderRadius: theme.radius.md,
  background: 'transparent',
  color: theme.colors.text.primary,
  cursor: 'pointer',
  font: 'inherit',
  fontSize: theme.fontSize.sm,
  textAlign: 'left',
  '&[data-active="true"]': { background: theme.surface.lvl2 },
  '&:focus-visible': {
    outline: `2px solid ${theme.colors.focus.ring}`,
    outlineOffset: '-2px',
  },
})

const groupStyle = css({
  flexShrink: 0,
  fontSize: theme.fontSize.xxs,
  color: theme.colors.text.muted,
})

const emptyStyle = css({
  margin: 0,
  padding: theme.space.lg,
  textAlign: 'center',
  color: theme.colors.text.muted,
  fontSize: theme.fontSize.sm,
})

/**
 * The lazily imported dialog body. Receives a plain serializable item list and
 * a controlled `open` prop from the shell host; navigation is an ordinary
 * document navigation so it works identically from every frame surface.
 */
export function CommandPaletteDialog(handle: Handle<CommandPaletteDialogProps>) {
  let query = ''
  let activeIndex = 0
  let wasOpen = false
  let inputEl: HTMLInputElement | null = null

  function visibleItems(): CommandPaletteItem[] {
    let needle = query.trim().toLowerCase()
    if (!needle) return [...handle.props.items]
    return handle.props.items.filter((item) =>
      `${item.label} ${item.group}`.toLowerCase().includes(needle),
    )
  }

  function choose(item: CommandPaletteItem | undefined) {
    if (!item) return
    handle.props.onClose()
    window.location.assign(item.href)
  }

  return () => {
    let open = handle.props.open
    if (open !== wasOpen) {
      wasOpen = open
      if (open) {
        query = ''
        activeIndex = 0
      }
    }
    let items = visibleItems()
    if (activeIndex >= items.length) activeIndex = Math.max(0, items.length - 1)
    let finalFocus = handle.props.returnFocus

    return (
      <dialog.Context
        open={open}
        onOpenChange={(next) => {
          if (!next) handle.props.onClose()
        }}
      >
        <dialog.Portal>
          <div data-command-palette-overlay="" mix={[backdropStyle, dialog.backdrop()]} />
          <dialog.SurfaceContext>
            <div
              data-command-palette-dialog=""
              aria-label="Befehlspalette"
              mix={[surfaceStyle, dialog.surface(finalFocus ? { finalFocus } : undefined)]}
            >
              <div mix={inputWrapStyle}>
                <input
                  type="search"
                  role="combobox"
                  list={undefined}
                  value={query}
                  placeholder="Springen zu Seite oder Aktion…"
                  aria-label="Befehl suchen"
                  aria-autocomplete="list"
                  aria-expanded="true"
                  aria-haspopup="listbox"
                  aria-controls="command-palette-list"
                  aria-activedescendant={
                    items[activeIndex] ? `command-palette-item-${activeIndex}` : undefined
                  }
                  autocomplete="off"
                  mix={[
                    inputStyle,
                    ref((node: HTMLInputElement) => {
                      inputEl = node
                    }),
                    dialog.focusOnShow(),
                    on('input', (event) => {
                      query = (event.currentTarget as HTMLInputElement).value
                      activeIndex = 0
                      void handle.update()
                    }),
                    on('keydown', (event) => {
                      if (event.key === 'ArrowDown') {
                        event.preventDefault()
                        activeIndex = items.length === 0 ? 0 : (activeIndex + 1) % items.length
                        void handle.update()
                        inputEl?.focus()
                      } else if (event.key === 'ArrowUp') {
                        event.preventDefault()
                        activeIndex =
                          items.length === 0 ? 0 : (activeIndex - 1 + items.length) % items.length
                        void handle.update()
                        inputEl?.focus()
                      } else if (event.key === 'Enter') {
                        event.preventDefault()
                        choose(items[activeIndex])
                      }
                    }),
                  ]}
                />
                <span mix={hintStyle}>Strg/⌘ K</span>
              </div>

              {items.length === 0 ? (
                <p role="status" mix={emptyStyle}>
                  Keine passenden Befehle.
                </p>
              ) : (
                <ul id="command-palette-list" role="listbox" mix={listStyle}>
                  {items.map((item, index) => (
                    <li
                      key={`${item.group}:${item.href}:${item.label}`}
                      id={`command-palette-item-${index}`}
                      role="option"
                      aria-selected={index === activeIndex}
                      data-active={index === activeIndex ? 'true' : 'false'}
                      mix={[
                        itemStyle,
                        on('pointerenter', () => {
                          if (activeIndex === index) return
                          activeIndex = index
                          void handle.update()
                        }),
                        on('click', () => choose(item)),
                      ]}
                    >
                      <span>{item.label}</span>
                      <span mix={groupStyle}>{item.group}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </dialog.SurfaceContext>
        </dialog.Portal>
      </dialog.Context>
    )
  }
}
