import { clientEntry, css, type Handle } from 'remix/component'

import { prefersReducedMotion } from '../utils/motion.ts'
import { theme } from './theme/theme.ts'

/**
 * Inline undo for row-delete forms in admin grids.
 *
 * Wired on `/admin/clients` (and demonstrated in the UI gallery): add
 * `data-undo-delete` to a row delete `<form>` inside a `<tr>` and render
 * `<AdminRowDeleteUndo />` on the page (remove `data-confirm` so the inline
 * undo window replaces the confirmation dialog for the reversible action).
 * Clicking delete hides the row immediately and inserts an inline notice with
 * Undo and a countdown; nothing is sent until the window expires. Undo
 * restores the row and returns focus to its delete button. Hovering or
 * keyboard focus inside the notice pauses the countdown and resets it to the
 * full window (adapted from record-store's cart undo row).
 *
 * Caveat: this delays the POST, so navigating away before the window expires
 * cancels the delete instead of committing it. The record-store cart instead
 * commits immediately and exposes a server restore endpoint, which is the
 * safer shape if i-frame/frame navigation must not drop a pending delete.
 */

const FORM_SELECTOR = 'form[data-undo-delete]'
const DEFAULT_UNDO_WINDOW_MS = 5000
const DEFAULT_MESSAGE = 'Eintrag entfernt.'
const DEFAULT_LABEL = 'Rückgängig'

interface AdminRowDeleteUndoProps {
  /** Undo window before the delete form submits; a form can override it with `data-undo-timeout` (ms). */
  timeoutMs?: number
}

interface StagedDelete {
  form: HTMLFormElement
  submitter: HTMLElement | null
  row: HTMLTableRowElement
  notice: HTMLTableRowElement
  undoButton: HTMLButtonElement
  progress: HTMLSpanElement
  totalMs: number
  timer: ReturnType<typeof setTimeout> | undefined
  animation: Animation | undefined
  hovered: boolean
  focused: boolean
  wasHidden: boolean
  previousDisplay: string
  noticeController: AbortController
  committing: boolean
}

function parseTimeout(raw: string | null, fallback: number): number {
  if (raw == null) return fallback
  let value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback
}

function createNoticeRow(
  row: HTMLTableRowElement,
  message: string,
  label: string,
): {
  notice: HTMLTableRowElement
  undoButton: HTMLButtonElement
  progress: HTMLSpanElement
} {
  let notice = document.createElement('tr')
  notice.setAttribute('data-undo-notice', '')

  let cell = document.createElement('td')
  cell.colSpan = Math.max(1, row.cells.length)
  cell.style.padding = `${theme.space.sm} ${theme.space.md}`
  cell.style.backgroundColor = theme.surface.lvl1
  cell.style.borderBottom = `1px solid ${theme.colors.border.subtle}`
  cell.style.color = theme.colors.text.secondary
  cell.style.fontSize = theme.fontSize.sm
  cell.style.lineHeight = theme.lineHeight.normal
  cell.style.whiteSpace = 'normal'
  cell.style.textAlign = 'left'

  let wrap = document.createElement('div')
  wrap.style.display = 'flex'
  wrap.style.alignItems = 'center'
  wrap.style.flexWrap = 'wrap'
  wrap.style.gap = theme.space.sm

  let text = document.createElement('span')
  text.setAttribute('role', 'status')
  text.textContent = message

  let undoButton = document.createElement('button')
  undoButton.type = 'button'
  undoButton.setAttribute('data-undo-action', '')
  undoButton.textContent = label
  undoButton.style.font = 'inherit'
  undoButton.style.fontWeight = theme.fontWeight.semibold
  undoButton.style.color = theme.colors.text.link
  undoButton.style.background = 'none'
  undoButton.style.border = 'none'
  undoButton.style.padding = `${theme.space.xs} ${theme.space.sm}`
  undoButton.style.cursor = 'pointer'
  undoButton.style.textDecoration = 'underline'
  undoButton.style.outline = 'none'
  undoButton.addEventListener('focus', () => {
    undoButton.style.outline = `2px solid ${theme.colors.focus.ring}`
    undoButton.style.outlineOffset = '2px'
  })
  undoButton.addEventListener('blur', () => {
    undoButton.style.outline = 'none'
  })

  wrap.append(text, undoButton)

  let progress = document.createElement('span')
  progress.setAttribute('aria-hidden', 'true')
  progress.style.display = 'block'
  progress.style.height = '2px'
  progress.style.marginTop = theme.space.xs
  progress.style.backgroundColor = theme.colors.focus.ring
  progress.style.transformOrigin = 'left center'

  cell.append(wrap, progress)
  notice.append(cell)
  return { notice, undoButton, progress }
}

export const AdminRowDeleteUndo = clientEntry(
  import.meta.url + '#AdminRowDeleteUndo',
  function AdminRowDeleteUndo(handle: Handle<AdminRowDeleteUndoProps>) {
    let staged: StagedDelete | null = null
    let ready = false
    // Last input modality: programmatic focus after a pointer delete must not
    // pause the undo window; keyboard focus (Tab/Enter/Space) pauses it.
    let keyboardFocus = false

    function cleanupNotice(current: StagedDelete) {
      if (current.timer !== undefined) {
        clearTimeout(current.timer)
        current.timer = undefined
      }
      current.animation?.cancel()
      current.animation = undefined
      current.noticeController.abort()
      current.notice.remove()
    }

    function startCountdown(current: StagedDelete) {
      if (staged !== current || current.committing) return
      if (current.timer !== undefined) {
        clearTimeout(current.timer)
        current.timer = undefined
      }
      current.animation?.cancel()
      current.animation = undefined
      if (!prefersReducedMotion() && current.totalMs > 0) {
        current.animation = current.progress.animate(
          [{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }],
          { duration: current.totalMs, easing: 'linear', fill: 'forwards' },
        )
      }
      current.timer = setTimeout(() => {
        if (staged === current) commit(current)
      }, current.totalMs)
    }

    function stopCountdown(current: StagedDelete) {
      if (current.timer !== undefined) {
        clearTimeout(current.timer)
        current.timer = undefined
      }
      current.animation?.cancel()
      current.animation = undefined
    }

    function restore(current: StagedDelete, options: { focus: boolean }) {
      if (staged !== current) return
      staged = null
      cleanupNotice(current)
      current.row.hidden = current.wasHidden
      current.row.style.display = current.previousDisplay
      current.row.removeAttribute('data-undo-removed')
      if (options.focus && current.submitter?.isConnected) {
        current.submitter.focus({ preventScroll: true })
      }
    }

    function commit(current: StagedDelete) {
      if (staged !== current || current.committing) return
      staged = null
      current.committing = true
      cleanupNotice(current)
      if (!current.form.isConnected) return
      // The row stays hidden until the frame/follow-up render replaces it.
      current.form.setAttribute('data-undo-committing', 'true')
      try {
        current.form.requestSubmit(
          current.submitter instanceof HTMLElement && current.submitter.isConnected
            ? current.submitter
            : undefined,
        )
      } finally {
        current.form.removeAttribute('data-undo-committing')
      }
    }

    function stage(form: HTMLFormElement, submitter: HTMLElement | null, event: SubmitEvent) {
      let row = form.closest<HTMLTableRowElement>('tr')
      if (!row || !row.parentElement) return false
      event.preventDefault()

      if (staged) restore(staged, { focus: false })

      let message = form.getAttribute('data-undo-message') ?? DEFAULT_MESSAGE
      let label = form.getAttribute('data-undo-label') ?? DEFAULT_LABEL
      let totalMs = parseTimeout(
        form.getAttribute('data-undo-timeout'),
        handle.props.timeoutMs ?? DEFAULT_UNDO_WINDOW_MS,
      )
      let wasHidden = row.hasAttribute('hidden')
      let previousDisplay = row.style.display
      let { notice, undoButton, progress } = createNoticeRow(row, message, label)

      row.hidden = true
      row.style.display = 'none'
      row.setAttribute('data-undo-removed', 'true')
      row.parentElement.insertBefore(notice, row.nextSibling)

      let current: StagedDelete = {
        form,
        submitter,
        row,
        notice,
        undoButton,
        progress,
        totalMs,
        timer: undefined,
        animation: undefined,
        hovered: false,
        focused: false,
        wasHidden,
        previousDisplay,
        noticeController: new AbortController(),
        committing: false,
      }
      staged = current

      let { signal } = current.noticeController
      undoButton.addEventListener(
        'click',
        () => {
          restore(current, { focus: true })
        },
        { signal },
      )
      notice.addEventListener(
        'pointerenter',
        () => {
          current.hovered = true
          stopCountdown(current)
        },
        { signal },
      )
      notice.addEventListener(
        'pointerleave',
        () => {
          current.hovered = false
          if (!current.focused) startCountdown(current)
        },
        { signal },
      )
      notice.addEventListener(
        'focusin',
        () => {
          if (!keyboardFocus || current.focused) return
          current.focused = true
          stopCountdown(current)
        },
        { signal },
      )
      notice.addEventListener(
        'focusout',
        () => {
          if (!current.focused) return
          current.focused = false
          if (!current.hovered) startCountdown(current)
        },
        { signal },
      )

      // Move focus to the recovery action whether the delete came from the row
      // button, keyboard submit, or the row context menu.
      undoButton.focus({ preventScroll: true })
      if (!current.focused && !current.hovered) startCountdown(current)
      return true
    }

    function onSubmit(event: SubmitEvent) {
      let form = event.target
      if (!(form instanceof HTMLFormElement)) return
      if (!form.matches(FORM_SELECTOR)) return
      if (form.getAttribute('data-undo-committing') === 'true') return
      if (event.defaultPrevented) return
      let submitter = event.submitter instanceof HTMLElement ? event.submitter : null
      stage(form, submitter, event)
    }

    handle.queueTask(() => {
      if (handle.signal.aborted || typeof document === 'undefined') return
      document.addEventListener('submit', onSubmit, { capture: true, signal: handle.signal })
      document.addEventListener(
        'keydown',
        () => {
          keyboardFocus = true
        },
        { capture: true, signal: handle.signal },
      )
      document.addEventListener(
        'pointerdown',
        () => {
          keyboardFocus = false
        },
        { capture: true, signal: handle.signal },
      )
      ready = true
      void handle.update()
    })
    handle.signal.addEventListener(
      'abort',
      () => {
        if (staged) restore(staged, { focus: false })
      },
      { once: true },
    )

    return () => (
      <div hidden data-row-delete-undo-ready={ready ? 'true' : undefined} mix={hostStyle} />
    )
  },
)

const hostStyle = css({ display: 'none' })
