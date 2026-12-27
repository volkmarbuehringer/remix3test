import { clientEntry, css, type Handle, type NavigationEvent } from 'remix/component'

import { prefersReducedMotion } from '../utils/motion.ts'

/**
 * Server-confirmed inline undo for admin grid row deletes.
 *
 * The grid submits its normal DELETE form immediately; the server soft-deletes
 * the row and renders a one-shot undo notice row (`tr[data-undo-notice]`) in
 * the response. This entry only enhances that server-owned notice:
 *
 * - starts the countdown and progress animation on each notice;
 * - pauses the countdown while hovered (pointer) or keyboard-focused and
 *   restarts the full window when both leave;
 * - moves focus to Undo after the swap, back to the restored row's delete
 *   button after Undo, or to the grid region when the notice expires;
 * - drops timers/listeners when the grid is replaced or the entry disposes.
 *
 * The restore form is part of the server-rendered notice, so Undo works even
 * without JavaScript. With JavaScript disabled the notice simply stays visible
 * until the next navigation (the grid render after the delete consumes the
 * one-shot undo state); the expiry/dismiss behavior is the enhancement.
 */

const NOTICE_SELECTOR = 'tr[data-undo-notice]'
const DELETE_FORM_SELECTOR = 'form[data-undo-delete]'
const RESTORE_FORM_SELECTOR = 'form[data-undo-restore]'
const FOCUS_REGION_SELECTOR = '[data-undo-focus-region]'
const DEFAULT_UNDO_WINDOW_MS = 5000

interface AdminRowDeleteUndoProps {
  /**
   * Countdown before the notice disappears. Defaults to the notice's
   * `data-undo-timeout` (set by the grid), then 5000 ms.
   */
  timeoutMs?: number | undefined
}

interface NoticeState {
  notice: HTMLTableRowElement
  undoButton: HTMLElement | null
  progress: HTMLElement | null
  timeoutMs: number
  hovered: boolean
  focused: boolean
  timer: ReturnType<typeof setTimeout> | undefined
  animation: Animation | undefined
  controller: AbortController
  expiring: boolean
}

type SyncMode = 'initial' | 'mutation' | 'reload'

function parseTimeout(raw: string | null): number | undefined {
  if (raw == null) return undefined
  let value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined
}

function noticeId(notice: HTMLTableRowElement): string {
  let id = notice.getAttribute('data-undo-id')
  if (id) return id
  return (
    notice
      .querySelector<HTMLFormElement>(RESTORE_FORM_SELECTOR)
      ?.getAttribute('data-undo-restore') ?? ''
  )
}

function rowIdForDeleteForm(form: HTMLFormElement): string {
  let rowId = form.closest<HTMLElement>('tr[data-row-id]')?.getAttribute('data-row-id')
  if (rowId) return rowId
  let action = form.getAttribute('action') ?? ''
  let match =
    /\/(?:admin\/(?:clients|lists|messages)|verwaltung\/(?:offering-configs|offerings|appointments))\/(\d+)/.exec(
      action,
    )
  return match?.[1] ?? ''
}

function noticeTouchesNoticeNode(node: Node | null): boolean {
  if (!(node instanceof Element)) return false
  if (node.matches(NOTICE_SELECTOR)) return true
  return node.querySelector(NOTICE_SELECTOR) != null
}

export const AdminRowDeleteUndo = clientEntry(
  import.meta.url + '#AdminRowDeleteUndo',
  function AdminRowDeleteUndo(handle: Handle<AdminRowDeleteUndoProps>) {
    let notices = new Map<HTMLTableRowElement, NoticeState>()
    let ready = false
    // Last input modality: programmatic focus after a pointer delete must not
    // pause the undo window; keyboard focus (Tab/Enter/Space) pauses it.
    let keyboardFocus = false
    let pendingDeleteId: string | undefined
    let pendingRestoreId: string | undefined
    let scheduledSync = false
    let observer: MutationObserver | undefined
    let undoNavigationTimer: ReturnType<typeof setTimeout> | undefined
    let focusTimer: ReturnType<typeof setTimeout> | undefined
    let initialFocusFrame: number | undefined

    function markUndoNavigation(): void {
      if (typeof document === 'undefined') return
      document.documentElement.setAttribute('data-undo-navigation', '')
      if (undoNavigationTimer !== undefined) clearTimeout(undoNavigationTimer)
      undoNavigationTimer = setTimeout(() => {
        undoNavigationTimer = undefined
        document.documentElement.removeAttribute('data-undo-navigation')
      }, 1500)
    }

    function timeoutFor(notice: HTMLTableRowElement): number {
      let override = handle.props.timeoutMs
      if (override !== undefined) return Math.max(0, override)
      return parseTimeout(notice.getAttribute('data-undo-timeout')) ?? DEFAULT_UNDO_WINDOW_MS
    }

    function stopCountdown(active: NoticeState): void {
      if (active.timer !== undefined) {
        clearTimeout(active.timer)
        active.timer = undefined
      }
      active.animation?.cancel()
      active.animation = undefined
    }

    function startCountdown(active: NoticeState): void {
      if (active.expiring || notices.get(active.notice) !== active) return
      stopCountdown(active)
      if (!prefersReducedMotion() && active.progress && active.timeoutMs > 0) {
        active.animation = active.progress.animate(
          [{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }],
          { duration: active.timeoutMs, easing: 'linear', fill: 'forwards' },
        )
      }
      active.timer = setTimeout(() => expireNotice(active), active.timeoutMs)
    }

    function disposeNotice(active: NoticeState): void {
      if (notices.get(active.notice) === active) notices.delete(active.notice)
      stopCountdown(active)
      active.controller.abort()
    }

    function focusUndo(active: NoticeState): void {
      active.undoButton?.focus({ preventScroll: true })
    }

    function focusGridRegion(notice?: HTMLTableRowElement): void {
      let region =
        notice?.closest<HTMLElement>(FOCUS_REGION_SELECTOR) ??
        document.querySelector<HTMLElement>(FOCUS_REGION_SELECTOR) ??
        document.querySelector<HTMLElement>('[role="region"]')
      region?.focus({ preventScroll: true })
    }

    function focusRowDelete(id: string): boolean {
      for (let row of document.querySelectorAll<HTMLElement>('tr[data-row-id]')) {
        if (row.getAttribute('data-row-id') !== id) continue
        let button = row.querySelector<HTMLButtonElement>(
          `${DELETE_FORM_SELECTOR} button[type="submit"], form[data-delete-form] button[type="submit"]`,
        )
        if (!button) continue
        button.focus({ preventScroll: true })
        return true
      }
      return false
    }

    function focusRestoredRow(consume: boolean): void {
      if (handle.signal.aborted) return
      let marker = document.querySelector<HTMLElement>('[data-undo-restored-row]')
      let id = marker?.getAttribute('data-undo-restored-row')
      if (!id) return
      let focused = focusRowDelete(id)
      if (!focused) focusGridRegion()
      if (consume) marker?.removeAttribute('data-undo-restored-row')
    }

    function expireNotice(active: NoticeState): void {
      if (active.expiring || notices.get(active.notice) !== active) return
      active.expiring = true
      let notice = active.notice
      let hadFocus = notice.contains(document.activeElement)
      disposeNotice(active)
      if (hadFocus) focusGridRegion(notice)
      notice.remove()
    }

    function attachNoticeListeners(active: NoticeState): void {
      let { notice, controller } = active
      let { signal } = controller

      notice.addEventListener(
        'pointerenter',
        (event) => {
          if (event.pointerType === 'touch') return
          active.hovered = true
          stopCountdown(active)
        },
        { signal },
      )
      notice.addEventListener(
        'pointerleave',
        (event) => {
          if (event.pointerType === 'touch') return
          active.hovered = false
          if (!active.focused) startCountdown(active)
        },
        { signal },
      )
      notice.addEventListener(
        'focusin',
        () => {
          if (!keyboardFocus || active.focused) return
          active.focused = true
          stopCountdown(active)
        },
        { signal },
      )
      notice.addEventListener(
        'focusout',
        (event) => {
          if (!active.focused) return
          if (event.relatedTarget instanceof Node && notice.contains(event.relatedTarget)) return
          active.focused = false
          if (!active.hovered) startCountdown(active)
        },
        { signal },
      )
    }

    function createNoticeState(notice: HTMLTableRowElement): NoticeState {
      let timeoutMs = timeoutFor(notice)
      let active: NoticeState = {
        notice,
        undoButton: notice.querySelector<HTMLElement>('[data-undo-action]'),
        progress: notice.querySelector<HTMLElement>('[data-undo-progress]'),
        timeoutMs,
        hovered: false,
        focused: false,
        timer: undefined,
        animation: undefined,
        controller: new AbortController(),
        expiring: false,
      }
      attachNoticeListeners(active)
      return active
    }

    function hasErrorBanner(): boolean {
      return (
        document.querySelector(
          '[data-flash-banner][data-flash-tone="error"], [data-flash-banner][role="alert"]',
        ) != null
      )
    }

    function resolvePendingIntents(mode: SyncMode, added: readonly NoticeState[]): void {
      if (pendingDeleteId !== undefined) {
        let notice = added.find((active) => noticeId(active.notice) === pendingDeleteId)
        if (notice) {
          focusUndo(notice)
          pendingDeleteId = undefined
        } else if (mode === 'reload') {
          let id = pendingDeleteId
          pendingDeleteId = undefined
          if (!focusRowDelete(id) && hasErrorBanner()) focusGridRegion()
        }
      }

      if (pendingRestoreId !== undefined && mode === 'reload') {
        let id = pendingRestoreId
        pendingRestoreId = undefined
        if (!focusRowDelete(id)) focusGridRegion()
      }

      if (mode === 'initial' || (mode === 'mutation' && added.length > 0)) {
        let activeElement = document.activeElement
        if (activeElement == null || activeElement === document.body) {
          let first = added[0] ?? notices.values().next().value
          if (first) focusUndo(first)
        }
      }
    }

    function syncNotices(mode: SyncMode): void {
      if (typeof document === 'undefined') return
      let current = new Set<HTMLTableRowElement>()
      let added: NoticeState[] = []
      for (let notice of document.querySelectorAll<HTMLTableRowElement>(NOTICE_SELECTOR)) {
        current.add(notice)
        if (notices.has(notice)) continue
        let active = createNoticeState(notice)
        notices.set(notice, active)
        startCountdown(active)
        added.push(active)
      }
      for (let [notice, active] of [...notices]) {
        if (current.has(notice) && notice.isConnected) continue
        disposeNotice(active)
      }
      resolvePendingIntents(mode, added)
    }

    function scheduleSync(): void {
      if (scheduledSync) return
      scheduledSync = true
      queueMicrotask(() => {
        scheduledSync = false
        if (handle.signal.aborted) return
        syncNotices('mutation')
      })
    }

    function onNavigation(event: Event): void {
      let navigation = event as NavigationEvent
      let form = navigation.element
      if (!(form instanceof HTMLFormElement)) return
      let deleteId: string | undefined
      let restoreId: string | undefined
      if (form.matches(DELETE_FORM_SELECTOR)) deleteId = rowIdForDeleteForm(form)
      else if (form.matches(RESTORE_FORM_SELECTOR))
        restoreId = form.getAttribute('data-undo-restore') ?? ''

      if (deleteId !== undefined) {
        pendingDeleteId = deleteId
        pendingRestoreId = undefined
        markUndoNavigation()
      } else if (restoreId !== undefined) {
        pendingRestoreId = restoreId
        pendingDeleteId = undefined
        markUndoNavigation()
      } else {
        return
      }

      // A rejected or aborted navigation will never reach reloadComplete.
      function clearPending(): void {
        if (deleteId !== undefined && pendingDeleteId === deleteId) pendingDeleteId = undefined
        if (restoreId !== undefined && pendingRestoreId === restoreId) pendingRestoreId = undefined
      }
      void navigation.finished.then((signal) => {
        if (signal.aborted) clearPending()
      }, clearPending)
    }

    handle.signal.addEventListener(
      'abort',
      () => {
        for (let active of [...notices.values()]) disposeNotice(active)
        notices.clear()
        pendingDeleteId = undefined
        pendingRestoreId = undefined
        if (undoNavigationTimer !== undefined) {
          clearTimeout(undoNavigationTimer)
          undoNavigationTimer = undefined
        }
        if (focusTimer !== undefined) {
          clearTimeout(focusTimer)
          focusTimer = undefined
        }
        if (initialFocusFrame !== undefined) {
          cancelAnimationFrame(initialFocusFrame)
          initialFocusFrame = undefined
        }
        document.documentElement.removeAttribute('data-undo-navigation')
      },
      { once: true },
    )

    handle.queueTask(() => {
      if (handle.signal.aborted || typeof document === 'undefined') return
      document.addEventListener('rmx:navigation', onNavigation, { signal: handle.signal })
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
      handle.frame.addEventListener(
        'reloadComplete',
        () => {
          syncNotices('reload')
          // The frame runtime finishes its commit/focus cleanup after
          // dispatching reloadComplete; focus on the next tick so the
          // restored-row / undo intent is not overwritten by that cleanup.
          if (focusTimer !== undefined) clearTimeout(focusTimer)
          focusTimer = setTimeout(() => {
            focusTimer = undefined
            if (handle.signal.aborted) return
            if (document.querySelector('[data-undo-restored-row]')) {
              focusRestoredRow(true)
              return
            }
            let activeElement = document.activeElement
            if (activeElement != null && activeElement !== document.body) return
            let firstNotice = document.querySelector<HTMLTableRowElement>(NOTICE_SELECTOR)
            if (!firstNotice) return
            let active = notices.get(firstNotice)
            if (active) focusUndo(active)
          }, 0)
        },
        { signal: handle.signal },
      )

      let target = document.querySelector<HTMLElement>('[data-page-scroller]') ?? document.body
      observer = new MutationObserver((mutations) => {
        for (let mutation of mutations) {
          if (mutation.type !== 'childList') continue
          for (let node of mutation.addedNodes) {
            if (noticeTouchesNoticeNode(node)) {
              scheduleSync()
              return
            }
          }
          for (let node of mutation.removedNodes) {
            if (noticeTouchesNoticeNode(node)) {
              scheduleSync()
              return
            }
          }
        }
      })
      observer.observe(target, { childList: true, subtree: true })
      handle.signal.addEventListener('abort', () => observer?.disconnect(), { once: true })

      // Server-rendered notice (for example after a no-JS redirect) is present
      // before this entry hydrates; focus its Undo button and start its timer.
      syncNotices('initial')
      // A restore POST that did a full-document redirect marks the restored
      // row server-side so its delete button regains focus after the reload.
      focusRestoredRow(false)
      // On a full-document POST redirect, hydration can run while the browser
      // is still settling focus to <body>; retry after the load event (or on
      // the next frame if the document is already complete) as long as the
      // user has not focused something else in the meantime.
      let retryInitialFocus = () => {
        if (handle.signal.aborted) return
        if (document.querySelector('[data-undo-restored-row]')) {
          focusRestoredRow(true)
          return
        }
        let activeElement = document.activeElement
        if (activeElement != null && activeElement !== document.body) return
        let firstNotice = document.querySelector<HTMLTableRowElement>(NOTICE_SELECTOR)
        if (!firstNotice) return
        let active = notices.get(firstNotice)
        if (active) focusUndo(active)
      }
      window.addEventListener('load', retryInitialFocus, {
        once: true,
        signal: handle.signal,
      })
      if (document.readyState === 'complete') {
        initialFocusFrame = requestAnimationFrame(() => {
          initialFocusFrame = undefined
          retryInitialFocus()
        })
      }
      ready = true
      void handle.update()
    })

    return () => (
      <div hidden data-row-delete-undo-ready={ready ? 'true' : undefined} mix={hostStyle} />
    )
  },
)

const hostStyle = css({ display: 'none' })
