import { describe, it, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { render, type RenderResult } from 'remix/component/test'

import { FilterAutocomplete } from './filter-autocomplete.browser.tsx'

// ---------------------------------------------------------------------------
// FilterAutocomplete — the reusable GET filter field with suggestions.
//
// This is not a combobox: the input's own value is the submitted `filter`, free
// text stays valid, and picking a suggestion only fills the field and submits
// the surrounding form once. The popup is portaled to document.body.
// ---------------------------------------------------------------------------

const SUGGESTIONS = ['Alpha', 'Beta', 'Gamma']

let mounted: RenderResult | null = null
let submits = 0
let submittedValues: string[] = []

function mount(defaultValue = ''): RenderResult {
  submits = 0
  submittedValues = []
  mounted = render(
    <form>
      <FilterAutocomplete
        defaultValue={defaultValue}
        ariaLabel="Filter"
        placeholder="Suchen…"
        suggestions={SUGGESTIONS}
      />
      <button type="submit">Suchen</button>
    </form>,
  )
  let form = formElement()
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    submits += 1
    submittedValues.push(String(new FormData(form).get('filter') ?? ''))
  })
  return mounted
}

function formElement(): HTMLFormElement {
  return mounted!.$('form') as HTMLFormElement
}

function input(): HTMLInputElement {
  return mounted!.$('input[name="filter"]') as HTMLInputElement
}

function options(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
}

function optionTexts(): string[] {
  return options().map((option) => option.textContent ?? '')
}

async function type(result: RenderResult, value: string): Promise<void> {
  let field = input()
  field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await result.act(() => {})
}

async function keydown(result: RenderResult, key: string): Promise<KeyboardEvent> {
  let event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  input().dispatchEvent(event)
  await result.act(() => {})
  return event
}

async function open(result: RenderResult): Promise<void> {
  input().focus()
  input().click()
  await result.act(() => {})
}

afterEach(() => {
  mounted?.cleanup()
  mounted = null
  document.querySelectorAll('[role="listbox"]').forEach((node) => node.remove())
})

describe('FilterAutocomplete', () => {
  it('renders combobox wiring and filters the provided suggestions locally', async () => {
    let result = mount()
    await result.act(() => {})

    assert.equal(input().getAttribute('role'), 'combobox')
    assert.equal(input().getAttribute('aria-autocomplete'), 'list')
    assert.equal(input().getAttribute('aria-expanded'), 'false')
    assert.equal(input().name, 'filter', 'the field keeps the GET form contract')

    await open(result)
    assert.deepEqual(optionTexts(), SUGGESTIONS, 'click shows every suggestion')

    await type(result, 'be')
    assert.deepEqual(optionTexts(), ['Beta'], 'typing filters case-insensitively')
  })

  it('selects a suggestion with Enter and submits exactly once', async () => {
    let result = mount()
    await result.act(() => {})

    await open(result)
    await type(result, 'be')
    let enter = await keydown(result, 'Enter')

    assert.ok(enter.defaultPrevented, 'selecting must not submit the raw typed value')
    assert.equal(input().value, 'Beta')
    assert.equal(submits, 1, 'selection submits the form once')
    assert.deepEqual(submittedValues, ['Beta'], 'the chosen suggestion is the submitted filter')
    assert.equal(input().getAttribute('aria-expanded'), 'false')
    assert.equal(document.activeElement, input(), 'focus stays in the field')
  })

  it('selects a clicked suggestion and submits exactly once', async () => {
    let result = mount()
    await result.act(() => {})

    await open(result)
    await type(result, 'gam')
    let gamma = options().find((option) => option.textContent === 'Gamma')
    assert.ok(gamma, 'Gamma suggestion is rendered')
    gamma.click()
    await result.act(() => {})

    assert.equal(input().value, 'Gamma')
    assert.equal(submits, 1)
    assert.deepEqual(submittedValues, ['Gamma'])
    assert.equal(document.activeElement, input())
  })

  it('submits free text unchanged when no suggestion is highlighted', async () => {
    let result = mount()
    await result.act(() => {})

    await type(result, 'Sonderfall')
    let enter = await keydown(result, 'Enter')

    assert.equal(enter.defaultPrevented, false, 'plain Enter must keep the native form submit')
    assert.equal(input().value, 'Sonderfall')
    // Synthetic keydown events do not run the browser's implicit-submit default
    // action; the form itself must still submit the free text unchanged.
    formElement().requestSubmit()
    assert.equal(submits, 1)
    assert.deepEqual(submittedValues, ['Sonderfall'])
  })

  it('keeps typed text on Escape and blur without submitting', async () => {
    let result = mount()
    await result.act(() => {})

    await open(result)
    await type(result, 'Al')
    await keydown(result, 'Escape')
    assert.equal(input().value, 'Al', 'Escape keeps the typed text')
    assert.equal(input().getAttribute('aria-expanded'), 'false')

    input().dispatchEvent(new FocusEvent('blur'))
    await result.act(() => {})
    assert.equal(input().value, 'Al', 'blur keeps free text')
    assert.equal(submits, 0)
  })
})
