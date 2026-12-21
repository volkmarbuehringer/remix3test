import { describe, it, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { render } from 'remix/component/test'

import { ListsClient } from './lists-client.tsx'

// ---------------------------------------------------------------------------
// /lists editor layout guards (browser suite).
//
// Static render + computed-style assertions moved out of
// lists-client-ops.test.e2e.ts: the toolbar surface, the visible item label
// (a regression collapsed it to ~0px), the two-line label clamp (see
// lists-styles.ts), the
// distinct size/colour of the two checkbox columns, and their tooltips.
// Nothing here needs a server or a frame: ListsClient renders the full
// editor from `initialState`, and the css() mixins are real browser styles.
// The mutation behaviour of these controls stays in the e2e + controller
// tests.
// ---------------------------------------------------------------------------

let cleanup: (() => void) | null = null
let removeThemeVars: (() => void) | null = null

// The accent colours come from theme tokens (`--rmx-color-focus-ring` and
// `--rmx-color-success-foreground`), which the document shell populates but an
// isolated render() does not. Without them both accent-colors compute to the
// same default and the distinctness guard passes vacuously — define two
// concrete values on the root, as the real themed document would.
function defineAccentTokens() {
  let root = document.documentElement
  let previousRing = root.style.getPropertyValue('--rmx-color-focus-ring')
  let previousSuccess = root.style.getPropertyValue('--rmx-color-success-foreground')
  let previousMuted = root.style.getPropertyValue('--rmx-color-text-muted')
  root.style.setProperty('--rmx-color-focus-ring', '#2563eb')
  root.style.setProperty('--rmx-color-success-foreground', '#16a34a')
  root.style.setProperty('--rmx-color-text-muted', 'rgb(12, 34, 56)')
  removeThemeVars = () => {
    root.style.setProperty('--rmx-color-focus-ring', previousRing)
    root.style.setProperty('--rmx-color-success-foreground', previousSuccess)
    root.style.setProperty('--rmx-color-text-muted', previousMuted)
  }
}

function renderEditorResult() {
  defineAccentTokens()
  let result = render(
    <ListsClient
      initialState={{
        id: 7,
        title: 'Layout Guards',
        description: 'seeded for the browser layout suite',
        items: [
          { id: 'op-done', label: 'Erledigte Aufgabe', done: true },
          { id: 'op-open', label: 'Offene Aufgabe' },
        ],
        updated_at: 111,
      }}
    />,
  )
  cleanup = result.cleanup
  return result
}

function renderEditor() {
  return renderEditorResult().container
}

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement | null {
  return (
    [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes(text),
    ) ?? null
  )
}

afterEach(() => {
  cleanup?.()
  cleanup = null
  removeThemeVars?.()
  removeThemeVars = null
})

describe('lists editor layout', () => {
  it('renders the list-level toolbar and shows item label text', () => {
    let container = renderEditor()

    // The toolbar surface: the sort control, the overflow menu trigger, the
    // duplicate action; plus the seeded completed item row.
    assert.ok(
      container.querySelector('select[aria-label="Sortieren"]'),
      'the sort control must render',
    )
    assert.ok(
      container.querySelector('[data-lists-more-trigger]'),
      'the overflow menu trigger must render',
    )
    assert.ok(buttonByText(container, 'Duplizieren'), 'duplicate must render')
    assert.ok(container.querySelector('[data-item-id="op-done"]'), 'the done row must render')

    // The label must have a real height, not the collapsed ~0px regression.
    let label = container.querySelector('[data-item-id="op-open"] > div > span') as HTMLElement
    assert.ok(label, 'the open item label must render')
    assert.ok(label.offsetHeight > 10, `label should be visible, got ${label.offsetHeight}px`)
  })

  it('keeps the description editor collapsed by default and opens it on demand', async () => {
    let result = renderEditorResult()
    let container = result.container

    assert.equal(
      container.querySelector('#lists-description'),
      null,
      'a list with a description must start with the description editor collapsed',
    )
    let toggle = container.querySelector<HTMLButtonElement>('[data-lists-description-toggle]')
    assert.ok(toggle, 'the collapsed description editor must offer an expand control')
    assert.ok(
      toggle!.textContent?.includes('Beschreibung'),
      'the expand control must label the description editor',
    )

    await result.act(() => toggle!.click())
    let textarea = container.querySelector<HTMLTextAreaElement>('#lists-description')
    assert.ok(textarea, 'clicking the expand control must show the description editor')
    assert.equal(
      textarea!.value,
      'seeded for the browser layout suite',
      'the opened editor must keep the existing description',
    )

    let collapse = container.querySelector<HTMLButtonElement>(
      '[aria-label="Beschreibung ausblenden"]',
    )
    assert.ok(collapse, 'the open description editor must offer a collapse control')
    await result.act(() => collapse!.click())
    assert.equal(
      container.querySelector('#lists-description'),
      null,
      'the collapse control must minimize the description editor again',
    )
  })

  it('styles the new-item placeholder with the muted token and labels the field', () => {
    let container = renderEditor()
    let field = container.querySelector<HTMLTextAreaElement>(
      'textarea[placeholder="Neues Element eingeben…"]',
    )
    assert.ok(field, 'the new-item field must render')
    assert.equal(field.getAttribute('aria-label'), 'Neues Element')
    assert.equal(
      getComputedStyle(field, '::placeholder').color,
      'rgb(12, 34, 56)',
      'the new-item placeholder must use the muted theme token',
    )
  })

  it('clamps item labels to two lines', () => {
    let container = renderEditor()
    let label = container.querySelector('[data-item-id="op-open"] > div > span') as HTMLElement
    let lineClamp = getComputedStyle(label).getPropertyValue('-webkit-line-clamp').trim()
    assert.equal(lineClamp, '2', 'item labels must be clamped to two lines')
  })

  it('keeps the two checkbox columns visually distinct', () => {
    let container = renderEditor()
    let selection = container.querySelector('[data-select-item="op-open"]') as HTMLElement
    let done = container.querySelector('[data-done-item="op-open"]') as HTMLElement
    assert.ok(selection && done, 'both checkbox columns must render')

    let selectionStyle = getComputedStyle(selection)
    let doneStyle = getComputedStyle(done)
    assert.ok(
      parseFloat(doneStyle.width) > parseFloat(selectionStyle.width),
      'the completion toggle must be visibly larger than the row-selection box',
    )
    assert.notEqual(
      doneStyle.accentColor,
      selectionStyle.accentColor,
      'the two checkbox columns must use different accent colours',
    )
  })

  it('tooltips both completion toggles', () => {
    let container = renderEditor()
    assert.equal(
      container.querySelector('[data-done-item="op-open"]')?.getAttribute('title'),
      'Als erledigt markieren',
      'the open completion toggle must carry a tooltip',
    )
    assert.equal(
      container.querySelector('[data-done-item="op-done"]')?.getAttribute('title'),
      'Als offen markieren',
      'the completed toggle must offer the reverse tooltip',
    )
  })

  it('marks the select-all checkbox indeterminate for a partial selection', async () => {
    let result = renderEditorResult()
    let selectAllOf = () =>
      result.container.querySelector<HTMLInputElement>(
        'input[aria-label="Alle sichtbaren Elemente auswählen"]',
      )!
    let rowOf = () =>
      result.container.querySelector<HTMLInputElement>('[data-select-item="op-open"]')!

    assert.ok(selectAllOf(), 'the select-all checkbox must render')
    assert.ok(rowOf(), 'the row selection checkbox must render')

    await result.act(() => rowOf().click())
    assert.equal(selectAllOf().indeterminate, true, 'a partial selection must be indeterminate')
    assert.equal(selectAllOf().checked, false, 'a partial selection must not read as fully checked')

    await result.act(() => rowOf().click())
    assert.equal(
      selectAllOf().indeterminate,
      false,
      'clearing the selection must clear the mixed state',
    )
  })

  it('opens the touch action menu and starts editing', async () => {
    let result = renderEditorResult()
    let kebabOf = () =>
      result.container.querySelector<HTMLButtonElement>('[data-item-menu-button="op-open"]')!

    assert.ok(kebabOf(), 'the row menu trigger must render')

    await result.act(() => kebabOf().click())
    let menu = result.container.querySelector<HTMLElement>('[data-item-menu="op-open"]')
    assert.ok(menu, 'the row menu must open')
    assert.equal(kebabOf().getAttribute('aria-expanded'), 'true')

    let edit = [...menu!.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Bearbeiten'),
    )
    assert.ok(edit, 'the menu must offer editing')

    await result.act(() => edit.click())
    assert.ok(
      result.container.querySelector('[data-item-id="op-open"] textarea'),
      "editing must open for the menu's row",
    )
    assert.equal(
      result.container.querySelector('[data-item-menu="op-open"]'),
      null,
      'the menu must close when an action is chosen',
    )
  })
})
