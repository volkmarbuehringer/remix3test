import { afterEach, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { render } from 'remix/component/test'

import { AdminRowDeleteUndo } from './admin-row-delete-undo.browser.tsx'

interface RecordedSubmit {
  form: HTMLFormElement
  blocked: boolean
}

let result: ReturnType<typeof render> | null = null
let host: HTMLElement | null = null
let submissions: RecordedSubmit[] = []

const ROWS_HTML = `
  <table>
    <tbody>
      <tr data-row-id="1">
        <td>Row one</td>
        <td>
          <form method="post" action="/delete/1" data-undo-delete data-undo-message="Row one removed.">
            <button type="submit">Löschen</button>
          </form>
        </td>
      </tr>
      <tr data-row-id="2">
        <td>Row two</td>
        <td>
          <form method="post" action="/delete/2" data-undo-delete data-undo-message="Row two removed.">
            <button type="submit">Löschen</button>
          </form>
        </td>
      </tr>
    </tbody>
  </table>
  <button type="button" data-outside>Outside</button>
`

function mountFixture() {
  host = document.createElement('div')
  host.innerHTML = ROWS_HTML
  document.body.append(host)
  for (let form of host.querySelectorAll<HTMLFormElement>('form')) {
    form.addEventListener('submit', (event) => {
      submissions.push({ form, blocked: event.defaultPrevented })
      // Never navigate in the test; the component's own interception runs first.
      event.preventDefault()
    })
  }
}

async function mountEntry(timeoutMs = 200) {
  result = render(<AdminRowDeleteUndo timeoutMs={timeoutMs} />)
  await result.act(() => undefined)
  assert.ok(document.querySelector('[data-row-delete-undo-ready="true"]'), 'entry hydrated')
}

function rowOf(id: number): HTMLTableRowElement {
  let row = host?.querySelector<HTMLTableRowElement>(`tr[data-row-id="${id}"]`)
  assert.ok(row)
  return row
}

function formOf(row: HTMLTableRowElement): HTMLFormElement {
  let form = row.querySelector<HTMLFormElement>('form[data-undo-delete]')
  assert.ok(form)
  return form
}

function deleteButtonOf(row: HTMLTableRowElement): HTMLButtonElement {
  let button = row.querySelector<HTMLButtonElement>('button[type="submit"]')
  assert.ok(button)
  return button
}

function noticeRow(): HTMLTableRowElement | null {
  return document.querySelector<HTMLTableRowElement>('tr[data-undo-notice]')
}

function noticeFor(id: number): HTMLTableRowElement {
  let notice = noticeRow()
  assert.ok(notice)
  let text = notice.textContent ?? ''
  assert.ok(
    text.includes(`Row ${id === 1 ? 'one' : 'two'} removed.`),
    `unexpected notice text: ${text}`,
  )
  return notice
}

function undoButton(notice: HTMLTableRowElement): HTMLButtonElement {
  let button = notice.querySelector<HTMLButtonElement>('[data-undo-action]')
  assert.ok(button)
  return button
}

function commits(): RecordedSubmit[] {
  return submissions.filter((submission) => !submission.blocked)
}

function triggerDelete(id: number): void {
  let row = rowOf(id)
  let button = deleteButtonOf(row)
  let form = formOf(row)
  button.focus()
  form.requestSubmit(button)
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 3000): Promise<void> {
  let started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return
    await wait(10)
  }
  assert.fail(`${label} timed out`)
}

afterEach(() => {
  result?.cleanup()
  result = null
  host?.remove()
  host = null
  submissions = []
})

describe('AdminRowDeleteUndo', () => {
  it('hides the row, shows an undo notice, and moves focus to Undo', async () => {
    mountFixture()
    await mountEntry()

    await result!.act(() => triggerDelete(1))

    let row = rowOf(1)
    assert.equal(row.hidden, true)
    assert.equal(row.style.display, 'none')
    let notice = noticeFor(1)
    assert.equal(document.activeElement, undoButton(notice))
    assert.equal(commits().length, 0, 'the delete must wait for the undo window')
    assert.equal(submissions.length, 1)
    assert.equal(submissions[0]!.blocked, true, 'the user submit was intercepted')
  })

  it('restores the row and focus on Undo without ever submitting', async () => {
    mountFixture()
    await mountEntry(80)

    await result!.act(() => triggerDelete(1))
    let button = deleteButtonOf(rowOf(1))
    let undo = undoButton(noticeFor(1))
    await result!.act(() => undo.click())

    let row = rowOf(1)
    assert.equal(row.hidden, false)
    assert.equal(row.style.display, '')
    assert.equal(noticeRow(), null)
    assert.equal(document.activeElement, button, 'focus returns to the row delete button')

    await wait(160)
    assert.equal(commits().length, 0, 'undo cancels the pending delete')
  })

  it('commits exactly once when the undo window expires', async () => {
    mountFixture()
    await mountEntry(60)

    await result!.act(() => triggerDelete(1))
    await waitFor(() => commits().length === 1, 'delete commit')
    assert.equal(new URL(commits()[0]!.form.action).pathname, '/delete/1')
    assert.equal(rowOf(1).hidden, true, 'the committed row stays hidden until the response swaps')
    assert.equal(noticeRow(), null)

    await wait(120)
    assert.equal(commits().length, 1, 'expiry must not submit twice')
  })

  it('pauses the countdown while hovered and restarts a full window on leave', async () => {
    mountFixture()
    await mountEntry(60)

    await result!.act(() => triggerDelete(1))
    let notice = noticeFor(1)
    await result!.act(() => notice.dispatchEvent(new Event('pointerenter')))

    await wait(140)
    assert.equal(commits().length, 0, 'hover pauses the delete')
    assert.ok(noticeRow(), 'the notice remains while hovered')

    await result!.act(() => notice.dispatchEvent(new Event('pointerleave')))
    await waitFor(() => commits().length === 1, 'commit after pointer leave')
  })

  it('pauses while keyboard focus is inside the notice and resumes on focus out', async () => {
    mountFixture()
    await mountEntry(60)
    await result!.act(() => triggerDelete(1))

    let notice = noticeFor(1)
    let undo = undoButton(notice)
    let outside = host!.querySelector<HTMLButtonElement>('[data-outside]')!
    await result!.act(() => {
      outside.focus()
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
      )
      undo.focus()
    })

    await wait(140)
    assert.equal(commits().length, 0, 'keyboard focus pauses the delete')

    await result!.act(() => outside.focus())
    await waitFor(() => commits().length === 1, 'commit after keyboard focus leaves')
  })

  it('restores the previous row when another delete is staged', async () => {
    mountFixture()
    await mountEntry(60)

    await result!.act(() => triggerDelete(1))
    await result!.act(() => triggerDelete(2))

    assert.equal(rowOf(1).hidden, false)
    assert.ok(noticeFor(2), 'the notice now belongs to the second row')
    assert.equal(rowOf(2).hidden, true)
    assert.equal(document.activeElement, undoButton(noticeRow()!))

    await waitFor(() => commits().length === 1, 'second delete commit')
    assert.equal(new URL(commits()[0]!.form.action).pathname, '/delete/2')
  })

  it('cleans up a staged row on disposal without committing', async () => {
    mountFixture()
    await mountEntry(60)

    await result!.act(() => triggerDelete(1))
    result!.cleanup()
    result = null

    assert.equal(rowOf(1).hidden, false)
    assert.equal(noticeRow(), null)
    await wait(140)
    assert.equal(commits().length, 0)
  })
})
