import { describe, it, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { render } from 'remix/component/test'

import { ConfirmDelete, requestConfirm } from './confirm-delete.browser.tsx'

// ---------------------------------------------------------------------------
// ConfirmDelete — the arm-the-confirm interception on destructive submits.
//
// The entry registers a capture-phase click listener on document (scoped to
// handle.signal, so per-test renders are safe) and opens an in-app dialog.
// Nothing submits until the dialog's confirm button is clicked; cancelling must
// leave the form untouched. Every page that links a row-delete form to this
// entry relies on it.
// ---------------------------------------------------------------------------

let fixture: HTMLElement | null = null
let result: ReturnType<typeof render> | null = null
let submitted: string[] = []

function mountForm(attrs: string): { form: HTMLFormElement; btn: HTMLButtonElement } {
  let host = document.createElement('div')
  host.innerHTML =
    '<form ' +
    attrs +
    ' action="#" method="post">' +
    '<button type="submit" data-del>Löschen</button>' +
    '<button type="button" data-plain>Nur UI</button>' +
    '<input type="hidden" name="id" value="7" />' +
    '</form>'
  document.body.appendChild(host)
  fixture = host
  let form = host.querySelector('form') as HTMLFormElement
  form.addEventListener('submit', (event) => {
    event.preventDefault() // never actually navigate
    submitted.push(form.getAttribute('data-confirm') ?? '<no-confirm>')
  })
  return {
    form,
    btn: host.querySelector<HTMLButtonElement>('[data-del]')!,
  }
}

function mountEntry() {
  result = render(<ConfirmDelete />)
}

function dialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-confirm-dialog]')
}

/**
 * The dialog keeps its surface mounted through the finite CSS exit transition,
 * then the runtime removes the portal node.
 */
async function waitDialogGone() {
  for (let i = 0; i < 200; i++) {
    if (!dialog()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.fail('dialog did not close (exit animation never finished)')
}

/** The vendor dialog's CSS transitions are finite; wait for getAnimations() to drain. */
async function waitForEntranceAnimations() {
  for (let i = 0; i < 200; i++) {
    if ((dialog()?.getAnimations({ subtree: true }).length ?? 0) === 0) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.fail('entrance animations did not finish')
}

/** The dialog restores focus after its exit transition and portal teardown. */
async function waitForFocusReturn(trigger: HTMLElement) {
  for (let i = 0; i < 200; i++) {
    if (document.activeElement === trigger) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.fail('focus did not return to the trigger')
}

/** The vendor lock is an adopted stylesheet; wait for it before mutating the root. */
async function waitForScrollLock() {
  for (let i = 0; i < 200; i++) {
    if (getComputedStyle(document.documentElement).overflow === 'hidden') return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.fail('dialog did not lock page scrolling')
}

/** A frame reload can strip shielding; wait for the observer to reapply it. */
async function waitForShield(host: HTMLElement) {
  for (let i = 0; i < 200; i++) {
    if (host.hasAttribute('inert') && host.getAttribute('aria-hidden') === 'true') return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.fail('dialog did not reapply background shielding')
}

afterEach(() => {
  result?.cleanup()
  result = null
  fixture?.remove()
  fixture = null
  submitted = []
  document.documentElement.removeAttribute('style')
})

describe('ConfirmDelete', () => {
  it('opens a styled dialog instead of submitting immediately', async () => {
    let { btn } = mountForm('data-confirm="Wirklich löschen?"')
    mountEntry()

    await result!.act(() => btn.click())

    assert.ok(dialog(), 'a dialog should be rendered')
    assert.ok(
      dialog()!.textContent?.includes('Wirklich löschen?'),
      'the dialog shows the form-specific message',
    )
    assert.deepEqual(submitted, [], 'nothing submits while the dialog is open')
  })

  it('submits once when the dialog is confirmed', async () => {
    let { btn } = mountForm('data-confirm="Wirklich löschen?"')
    mountEntry()
    await result!.act(() => btn.click())

    let accept = dialog()!.querySelector<HTMLButtonElement>('[data-confirm-accept]')!
    await result!.act(() => accept.click())
    await waitDialogGone()

    assert.equal(dialog(), null, 'the dialog closes on confirm')
    assert.deepEqual(submitted, ['Wirklich löschen?'], 'the form submits exactly once')
  })

  it('does not submit when the dialog is cancelled', async () => {
    let { btn } = mountForm('data-confirm="Wirklich löschen?"')
    mountEntry()
    await result!.act(() => btn.click())

    let cancel = dialog()!.querySelector<HTMLButtonElement>('[data-confirm-cancel]')!
    await result!.act(() => cancel.click())
    await waitDialogGone()

    assert.equal(dialog(), null, 'the dialog closes on cancel')
    assert.deepEqual(submitted, [], 'a cancelled confirm must not submit the form')
  })

  it('starts the exit animations synchronously when closing', async () => {
    let { btn } = mountForm('data-confirm="Wirklich löschen?"')
    mountEntry()
    await result!.act(() => btn.click())
    await waitForEntranceAnimations()

    let cancel = dialog()!.querySelector<HTMLButtonElement>('[data-confirm-cancel]')!
    await result!.act(() => cancel.click())

    // The surface keeps data-open while its finite CSS transition runs.
    assert.ok((dialog()?.getAnimations({ subtree: true }).length ?? 0) > 0, 'exit animations run')
    assert.ok(dialog(), 'the node is retained while the exit animation runs')

    await waitDialogGone()
  })

  it('traps focus in the modal and restores it to the trigger on close', async () => {
    let { btn } = mountForm('data-confirm="Wirklich löschen?"')
    mountEntry()
    btn.focus()
    await result!.act(() => btn.click())

    let accept = dialog()!.querySelector<HTMLButtonElement>('[data-confirm-accept]')!
    assert.equal(document.activeElement, accept, 'focus starts on the confirm button')

    // The vendor modal traps focus/makes the rest of the document inert, so a
    // background focus attempt must not move focus out of the dialog.
    btn.focus()
    assert.equal(document.activeElement, accept, 'the background is inert while the dialog is open')

    let cancel = dialog()!.querySelector<HTMLButtonElement>('[data-confirm-cancel]')!
    await result!.act(() => cancel.click())
    await waitDialogGone()
    // The vendor dialog tears down its portal after the exit transition and
    // restores focus on a later task.
    await waitForFocusReturn(btn)

    assert.equal(document.activeElement, btn, 'focus returns to the trigger')
  })

  it('keeps the modal locked and shielded when a reload replaces root/background attributes', async () => {
    let { btn } = mountForm('data-confirm="Wirklich löschen?"')
    mountEntry()
    await result!.act(() => btn.click())
    await waitForScrollLock()

    let host = fixture!.querySelector('form')!.parentElement!
    assert.ok(host.hasAttribute('inert'), 'the background host is inert while the modal is open')

    // A top-frame reload can replace <html> attributes; the adopted sheet must win.
    document.documentElement.setAttribute('style', 'overflow: auto;')
    assert.equal(
      getComputedStyle(document.documentElement).overflow,
      'hidden',
      'the scroll lock survives a replaced <html> style attribute',
    )

    // A named-frame reload can strip the shielding; the observer must reapply it.
    host.removeAttribute('inert')
    host.removeAttribute('aria-hidden')
    await waitForShield(host)

    let accept = dialog()!.querySelector<HTMLButtonElement>('[data-confirm-accept]')
    assert.equal(document.activeElement, accept, 'focus stays inside the modal')
  })

  it('closes on Escape without submitting', async () => {
    let { btn } = mountForm('data-confirm="Wirklich löschen?"')
    mountEntry()
    await result!.act(() => btn.click())
    await waitForEntranceAnimations()

    await result!.act(() => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      )
    })
    await waitDialogGone()

    assert.equal(dialog(), null, 'Escape closes the dialog')
    assert.deepEqual(submitted, [], 'a cancelled confirm must not submit the form')
  })

  it('closes when the backdrop is clicked without submitting', async () => {
    let { btn } = mountForm('data-confirm="Wirklich löschen?"')
    mountEntry()
    await result!.act(() => btn.click())
    await waitForEntranceAnimations()

    let backdrop = document.querySelector<HTMLElement>('[data-confirm-overlay]')
    assert.ok(backdrop, 'the backdrop should be rendered')
    await result!.act(() => backdrop!.click())
    await waitDialogGone()

    assert.equal(dialog(), null, 'the backdrop click closes the dialog')
    assert.deepEqual(submitted, [], 'a backdrop cancel must not submit the form')
  })

  it('falls back to the default message for an empty data-confirm', async () => {
    let { btn } = mountForm('data-confirm=""')
    mountEntry()

    await result!.act(() => btn.click())

    assert.ok(dialog()!.textContent?.includes('Wirklich löschen?'))
    assert.deepEqual(submitted, [])
  })

  it('does not intercept forms without data-confirm', () => {
    let { btn } = mountForm('')
    mountEntry()

    btn.click()

    assert.equal(dialog(), null, 'no dialog for plain forms')
    assert.deepEqual(submitted, ['<no-confirm>'], 'plain form submits unimpeded')
  })

  it('ignores non-submit buttons', () => {
    let host = document.createElement('div')
    host.innerHTML =
      '<form data-confirm="Nein" action="#" method="post">' +
      '<button type="button" data-x>UI</button>' +
      '</form>'
    document.body.appendChild(host)
    fixture = host
    mountEntry()

    host.querySelector<HTMLButtonElement>('[data-x]')!.click()

    assert.equal(dialog(), null, 'type=button never asks')
  })

  it('handles an imperative requestConfirm and runs the callback on accept', async () => {
    mountEntry()
    let ran = 0
    let handled = requestConfirm({
      message: 'Aus dem Menü löschen?',
      onConfirm: () => {
        ran++
      },
    })
    assert.equal(handled, true, 'a mounted dialog takes over the request')

    await result!.act(() => undefined)
    assert.ok(dialog()!.textContent?.includes('Aus dem Menü löschen?'))

    let accept = dialog()!.querySelector<HTMLButtonElement>('[data-confirm-accept]')!
    await result!.act(() => accept.click())
    assert.equal(ran, 1, 'the callback runs once on accept')
  })

  it('does not run an imperative requestConfirm callback on cancel', async () => {
    mountEntry()
    let ran = 0
    requestConfirm({
      message: 'Nicht ausführen?',
      onConfirm: () => {
        ran++
      },
    })
    await result!.act(() => undefined)

    let cancel = dialog()!.querySelector<HTMLButtonElement>('[data-confirm-cancel]')!
    await result!.act(() => cancel.click())
    assert.equal(ran, 0, 'the callback must not run when cancelled')
  })

  it('lets a form override the dialog title and confirm label', async () => {
    let { btn } = mountForm(
      'data-confirm="Konversation übernehmen?" ' +
        'data-confirm-title="Konversation übernehmen" ' +
        'data-confirm-label="Übernehmen" ' +
        'data-confirm-tone="primary"',
    )
    mountEntry()

    await result!.act(() => btn.click())

    assert.ok(
      dialog()!.textContent?.includes('Konversation übernehmen'),
      'the form-specific title replaces the delete default',
    )
    let accept = dialog()!.querySelector<HTMLButtonElement>('[data-confirm-accept]')!
    assert.equal(accept.textContent?.trim(), 'Übernehmen', 'the confirm label is form-specific')
    assert.deepEqual(submitted, [], 'nothing submits while the dialog is open')
  })
})
