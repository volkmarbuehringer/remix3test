import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { render, type RenderResult } from 'remix/component/test'

import { routes } from '../../../../routes.ts'
import { WebhookComposer } from './webhook-composer.tsx'

describe('WebhookComposer accessibility', () => {
  it('labels every row input and remove control with German names', async (t) => {
    let result = render(
      <WebhookComposer csrfToken="csrf-test" initialPayload='{"alpha":"1","beta":"2"}' />,
    )
    t.after(result.cleanup)

    let headers = [...result.container.querySelectorAll('thead th')].map((cell) =>
      (cell.textContent ?? '').trim(),
    )
    assert.deepEqual(headers, ['Schlüssel', 'Wert', ''])

    let inputs = [
      ...result.container.querySelectorAll<HTMLInputElement>('tbody input[type="text"]'),
    ]
    assert.deepEqual(
      inputs.map((input) => input.getAttribute('aria-label')),
      ['Schlüssel 1', 'Wert 1', 'Schlüssel 2', 'Wert 2'],
    )
    assert.deepEqual(
      inputs.map((input) => input.placeholder),
      ['Schlüssel', 'Wert', 'Schlüssel', 'Wert'],
    )

    let removes = [...result.container.querySelectorAll<HTMLButtonElement>('tbody button')]
    assert.deepEqual(
      removes.map((button) => button.getAttribute('aria-label')),
      ['Zeile 1 entfernen', 'Zeile 2 entfernen'],
    )

    let add = result.container.querySelector<HTMLButtonElement>('[data-webhook-add-row]')
    assert.ok(add, 'add-row control renders')
    assert.equal(add!.textContent?.trim(), '+ Zeile hinzufügen')
    assert.ok(result.container.textContent?.includes('Vorschau'), 'preview label uses German')
  })
})

// A webhook composer in the admin webhook-requests grid is a client entry in a
// frame-reconciled region. Opening another row's editor reloads the frame, and
// the runtime reuses this entry in place: setup state (the draft rows) survives
// while `handle.props` switches to the new row (guide 06 §"Client navigation").
// Reading the props from setup stored the previous row's payload and submitted
// it to the new row's id, so both live props and the draft identity are pinned
// here.

function rowValues(result: Pick<RenderResult, 'container'>): string[] {
  return [...result.container.querySelectorAll<HTMLInputElement>('tbody input[type="text"]')].map(
    (input) => input.value,
  )
}

function formAction(result: Pick<RenderResult, 'container'>): string | null | undefined {
  return result.container.querySelector('form')?.getAttribute('action')
}

function csrfValue(result: Pick<RenderResult, 'container'>): string | undefined {
  return result.container.querySelector<HTMLInputElement>('input[name="_csrf"]')?.value
}

function rowElements(result: Pick<RenderResult, 'container'>): HTMLTableRowElement[] {
  return [...result.container.querySelectorAll<HTMLTableRowElement>('tbody tr')]
}

async function waitFor(predicate: () => boolean, timeout = 3000): Promise<boolean> {
  let deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (predicate()) return true
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return predicate()
}

/** Answers only the reduced-motion query; restores the previous implementation. */
function stubReducedMotion(): () => void {
  let original = window.matchMedia
  window.matchMedia = ((query: string) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
  return () => {
    window.matchMedia = original
  }
}

describe('WebhookComposer edit target', () => {
  it('adopts the new row when a frame reload points the entry at another edit target', async (t) => {
    let result = render(
      <WebhookComposer csrfToken="csrf-test" editId="a" initialPayload='{"alpha":"1"}' />,
    )
    t.after(result.cleanup)

    assert.deepEqual(rowValues(result), ['alpha', '1'])
    assert.equal(
      formAction(result),
      routes.admin.webhookRequests.update.href({ id: 'a' }),
      'the form must submit to the row it opens with',
    )

    assert.equal(
      csrfValue(result),
      'csrf-test',
      'the hidden CSRF field must render the server-provided token, not a DOM read',
    )

    result.root.render(
      <WebhookComposer csrfToken="csrf-test" editId="b" initialPayload='{"beta":"2"}' />,
    )
    result.root.flush()

    assert.ok(
      await waitFor(() => rowValues(result).join('|') === 'beta|2'),
      "a reused entry must replace the previous row's payload after the exit settles",
    )
    assert.equal(
      formAction(result),
      routes.admin.webhookRequests.update.href({ id: 'b' }),
      "the previous row's draft must never be submitted to the new row",
    )
  })

  it('keeps the in-progress draft when the same row is re-rendered', async (t) => {
    let result = render(
      <WebhookComposer csrfToken="csrf-test" editId="a" initialPayload='{"alpha":"1"}' />,
    )
    t.after(result.cleanup)

    let input = result.container.querySelector<HTMLInputElement>('tbody input[type="text"]')
    assert.ok(input, 'the payload key field must render')
    await result.act(() => {
      input.value = 'alpha-edited'
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    assert.deepEqual(rowValues(result), ['alpha-edited', '1'])

    // Same edit target: the server render may carry new navigation props, but
    // the visitor's draft stays.
    result.root.render(
      <WebhookComposer csrfToken="csrf-test" editId="a" initialPayload='{"alpha":"server"}' />,
    )
    result.root.flush()

    assert.deepEqual(rowValues(result), ['alpha-edited', '1'])
  })
})

describe('WebhookComposer row presence animation', () => {
  it('animates only client-added rows', async (t) => {
    let result = render(<WebhookComposer csrfToken="csrf-test" initialPayload='{"alpha":"1"}' />)
    t.after(result.cleanup)

    // Server-rendered rows must not flash in on mount.
    for (let row of rowElements(result)) {
      assert.equal(row.getAnimations().length, 0, 'initial rows must not animate')
    }

    let add = result.container.querySelector<HTMLButtonElement>('[data-webhook-add-row]')
    assert.ok(add, 'the add-row control must render')
    await result.act(() => add!.click())

    let rows = rowElements(result)
    let added = rows[rows.length - 1]
    assert.ok(added, 'the new row must render')
    assert.ok(
      added.getAnimations().length > 0,
      'a client-added row must start its entrance animation',
    )
  })

  it('reads reduced motion at insertion, not when the entry module loads', async (t) => {
    // Stub only after the module (and its animation configs) loaded, so a
    // module-scope read would still animate.
    let restore = stubReducedMotion()
    t.after(restore)

    let result = render(<WebhookComposer csrfToken="csrf-test" initialPayload='{"alpha":"1"}' />)
    t.after(result.cleanup)

    let add = result.container.querySelector<HTMLButtonElement>('[data-webhook-add-row]')
    assert.ok(add, 'the add-row control must render')
    await result.act(() => add!.click())

    let rows = rowElements(result)
    let added = rows[rows.length - 1]
    assert.ok(added, 'the new row must render')
    assert.equal(
      added.getAnimations().length,
      0,
      'a reduced-motion preference at insertion must skip the entrance',
    )
  })

  it('retains a removed row for its exit, then focuses the next row', async (t) => {
    let result = render(
      <WebhookComposer csrfToken="csrf-test" initialPayload='{"alpha":"1","beta":"2"}' />,
    )
    t.after(result.cleanup)

    let [first, second] = rowElements(result)
    assert.ok(first && second, 'both payload rows must render')
    let remove = first.querySelector<HTMLButtonElement>('button[type="button"]')
    assert.ok(remove, 'the first row must offer a remove button')

    await result.act(() => remove!.click())

    let exiting = result.container.querySelector<HTMLElement>('[data-webhook-row]')
    assert.ok(exiting, 'the removed row must stay in the DOM while it animates')
    assert.ok(exiting!.getAnimations().length > 0, 'the exit animation must start synchronously')
    assert.equal(
      document.activeElement,
      second.querySelector('button[type="button"]'),
      'focus must move to the surviving row remove button',
    )

    assert.ok(
      await waitFor(() => rowElements(result).length === 1),
      'the exiting row must be removed once the animation settles',
    )
    assert.deepEqual(rowValues(result), ['beta', '2'])
  })

  it('replaces the last row and focuses its key input', async (t) => {
    let result = render(<WebhookComposer csrfToken="csrf-test" />)
    t.after(result.cleanup)

    let only = rowElements(result)[0]
    assert.ok(only, 'the empty starter row must render')
    let remove = only.querySelector<HTMLButtonElement>('button[type="button"]')
    assert.ok(remove)

    await result.act(() => remove!.click())

    let replacement = rowElements(result)[rowElements(result).length - 1]
    assert.ok(replacement, 'removing the last row must add a replacement')
    assert.equal(
      document.activeElement,
      replacement.querySelector('input[type="text"]'),
      'focus must land in the replacement row',
    )
    assert.ok(
      await waitFor(() => rowElements(result).length === 1),
      'the old row must be removed after its exit',
    )
  })
})
