import { clientEntry, type Handle, type NavigationEvent } from 'remix/component'

/**
 * Quiet period after the last keystroke before the grid reloads. Long enough
 * that typing a word does not fire one request per character, short enough that
 * the results feel tied to the input.
 */
const SEARCH_DEBOUNCE_MS = 350

interface FilterAutoSubmitProps {
  /** CSS selector for the GET form that owns the `filter` input. */
  formSelector: string
}

/**
 * Live search for an admin grid filter bar.
 *
 * The filter bar is a plain GET form (so it works without JavaScript and the
 * Suchen button remains the explicit path). With this entry, typing in the
 * search field re-submits that form after a short pause, which navigates the
 * enclosing frame and re-renders the grid with the new filter.
 *
 * Three details keep the interaction usable:
 *
 * - Only a changed value is submitted, so the frame reload that follows cannot
 *   loop.
 * - A frame reload replaces the search input and drops its focus. When the
 *   submit came from the focused input, the caret is put back at the end of the
 *   new input so the user can keep typing instead of having to click again.
 * - Text typed while a reload is already in flight is preserved and submitted
 *   after the swap. Without that, the replacement input silently dropped the
 *   keystrokes and the pending debounce compared equal against the new value.
 *
 * Listeners are delegated from `document` because the form is replaced on every
 * frame navigation; `handle.signal` removes them when the entry disconnects.
 * The navigation itself is observed through `rmx:navigation`, which bubbles
 * from the submitter and carries the owning form; it is dispatched only for
 * accepted enhanced navigations, while `reloadStart` is used only when no
 * link/form initiated the reload.
 */
export const FilterAutoSubmit = clientEntry(
  import.meta.url + '#FilterAutoSubmit',
  function FilterAutoSubmit(handle: Handle<FilterAutoSubmitProps>) {
    let timer: ReturnType<typeof setTimeout> | undefined
    /** Filter the grid is currently rendered for (the last submitted value). */
    let lastSubmitted = ''
    /** Latest field value, including text typed but not submitted yet. */
    let latestValue = ''
    let restoreFocus = false
    let focusedBeforeReload = false

    function currentForm(): HTMLFormElement | null {
      let { formSelector } = handle.props
      return document.querySelector<HTMLFormElement>(formSelector)
    }

    function currentInput(): HTMLInputElement | null {
      return currentForm()?.querySelector<HTMLInputElement>('input[name="filter"]') ?? null
    }

    /**
     * The filter the frame URL now renders, or undefined when the source has
     * not hydrated (unit render) and the live DOM value is the only signal.
     *
     * The DOM input is reconciled in place, so its live `.value` can keep the
     * previous filter even when the server rendered a different `defaultValue`
     * (frame diff preserves live input values). Read the destination URL
     * instead, which is the server's source of truth.
     */
    function destinationFilter(): string | undefined {
      let src = (handle.frame as { src?: unknown } | undefined)?.src
      if (typeof src !== 'string' || src === '') return undefined
      try {
        return new URL(src, window.location.href).searchParams.get('filter') ?? ''
      } catch {
        return undefined
      }
    }

    function ownsFilterInput(target: EventTarget | null): target is HTMLInputElement {
      if (!(target instanceof HTMLInputElement)) return false
      return target.name === 'filter' && target.closest(handle.props.formSelector) !== null
    }

    function focusAtEnd(input: HTMLInputElement): void {
      input.focus({ preventScroll: true })
      let end = input.value.length
      input.setSelectionRange(end, end)
    }

    /**
     * Marks the hydrated form so e2e tests can wait for the entry before typing
     * instead of racing the client entry and typing into a dead field.
     */
    function markReady(): void {
      currentForm()?.setAttribute('data-filter-autosubmit-ready', 'true')
    }

    function submitFrom(input: HTMLInputElement) {
      let form = input.closest(handle.props.formSelector) as HTMLFormElement | null
      if (!form) return
      lastSubmitted = input.value
      latestValue = input.value
      restoreFocus = document.activeElement === input
      // An emptied search returns to the plain grid URL instead of leaving an
      // empty `filter=` parameter behind. Disabling excludes the control from
      // the submission without renaming it, so the submit listener can still
      // find the field; the flag is restored right after requestSubmit().
      let stripEmpty = input.value.trim() === ''
      if (stripEmpty) input.disabled = true
      form.requestSubmit()
      if (stripEmpty) input.disabled = false
    }

    function scheduleSubmit() {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        let input = currentInput()
        if (!input) return
        if (input.value.trim() === lastSubmitted.trim()) return
        submitFrom(input)
      }, SEARCH_DEBOUNCE_MS)
    }

    handle.queueTask(() => {
      if (handle.signal.aborted || typeof document === 'undefined') return

      // Seed the comparison with the filter currently rendered into the field.
      // Starting at '' made the first clear-to-empty (Backspace, the native
      // search ×) compare equal and silently skip the reload on a page opened
      // with ?filter=…
      let initial = currentInput()
      latestValue = initial?.value ?? ''
      lastSubmitted = latestValue

      document.addEventListener(
        'input',
        (event) => {
          if (!ownsFilterInput(event.target)) return
          latestValue = event.target.value
          scheduleSubmit()
        },
        { signal: handle.signal },
      )

      // A submission intercepted by the frame runtime fires `rmx:navigation`
      // on the actual submitter, bubbling through the owning form. Use it to
      // remember the field state for the reload this form starts; an unrelated
      // frame reload must not touch it.
      document.addEventListener(
        'rmx:navigation',
        (event) => {
          let navigation = event as NavigationEvent
          let source = navigation.element
          if (!(source instanceof HTMLFormElement) || !source.matches(handle.props.formSelector)) {
            return
          }
          let input = currentInput()
          if (!input) return
          lastSubmitted = input.value
          latestValue = input.value
          restoreFocus = restoreFocus || document.activeElement === input
        },
        { signal: handle.signal },
      )

      // Escape clears the search immediately — a familiar "reset this field"
      // gesture, and it does not have to wait for the debounce.
      document.addEventListener(
        'keydown',
        (event) => {
          if (event.key !== 'Escape') return
          let target = event.target
          if (!ownsFilterInput(target)) return
          // An open autocomplete popup owns Escape: the primitive closes the
          // popup and prevents the event. Do not clear the field, submit, or
          // let an earlier typing debounce fire after the popup closed.
          if (event.defaultPrevented || target.getAttribute('aria-expanded') === 'true') {
            if (timer) {
              clearTimeout(timer)
              timer = undefined
            }
            return
          }
          if (target.value === '') return
          if (timer) clearTimeout(timer)
          target.value = ''
          latestValue = ''
          submitFrom(target)
        },
        { signal: handle.signal },
      )

      // A programmatic reload has no initiating link or form. Remember whether
      // the field was focused so a background refresh does not drop the caret;
      // link and form reloads carry their origin and are handled above.
      handle.frame.addEventListener(
        'reloadStart',
        (event) => {
          if (event.element || event.submitter) return
          let input = currentInput()
          focusedBeforeReload = input !== null && document.activeElement === input
        },
        { signal: handle.signal },
      )

      // The form is marked data-rmx-reset-focus="manual", so the frame runtime
      // does not move focus to the document after the reload. Re-read the
      // server-rendered filter value after the swap: a reused input keeps its
      // live value even when the response's defaultValue changed (for example a
      // "Zurücksetzen" link or Back/Forward), so the destination URL is the
      // source of truth. If the server filter differs from what we submitted, a
      // link changed the filter and that navigation wins over text typed after
      // the last submit. Otherwise any unsent text is restored and submitted.
      handle.frame.addEventListener(
        'reloadComplete',
        () => {
          markReady()
          let input = currentInput()
          let serverValue = destinationFilter() ?? input?.value ?? lastSubmitted
          let unsent = latestValue.trim() !== lastSubmitted.trim()
          let filterChanged = serverValue.trim() !== lastSubmitted.trim()

          if (input && unsent && !filterChanged) {
            input.value = latestValue
            if (restoreFocus || focusedBeforeReload) focusAtEnd(input)
            restoreFocus = false
            focusedBeforeReload = false
            scheduleSubmit()
            return
          }

          if (input && input.value !== serverValue) input.value = serverValue
          lastSubmitted = serverValue
          latestValue = serverValue
          let shouldRestoreFocus = restoreFocus
          restoreFocus = false
          focusedBeforeReload = false
          if (shouldRestoreFocus && input) focusAtEnd(input)
        },
        { signal: handle.signal },
      )

      markReady()
    })

    handle.signal.addEventListener('abort', () => {
      if (timer) clearTimeout(timer)
    })

    return () => null
  },
)
