import { describe, it, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { render, type RenderResult } from 'remix/component/test'

import { FilterAutocomplete } from '../../../ui/filter-autocomplete.browser.tsx'
import { ListsSearch } from './lists-search.tsx'

// ---------------------------------------------------------------------------
// Sidebar search autocomplete integration: FilterAutocomplete + ListsSearch
// share the same GET form. Typing still drives the 400 ms live-search debounce,
// but selecting an option is a single immediate submit and must cancel any
// pending debounce. Escape belongs to the open popup; with the popup closed the
// legacy clear-and-search behavior stays intact.
// ---------------------------------------------------------------------------

const TITLES = ['Alpha Liste', 'Beta Liste', 'Gamma Liste']
const DEBOUNCE_MS = 400

let mounted: RenderResult | null = null
let submits = 0
let submittedValues: string[] = []

function mount(defaultValue = ''): RenderResult {
  submits = 0
  submittedValues = []
  mounted = render(
    <form method="GET" action="/lists">
      <FilterAutocomplete
        id="lists-sidebar-search"
        variant="sidebar"
        type="search"
        defaultValue={defaultValue}
        ariaLabel="Listen und Einträge suchen"
        placeholder="Listen oder Einträge suchen…"
        suggestions={TITLES}
      />
      <ListsSearch />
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
  return document.getElementById('lists-sidebar-search') as HTMLInputElement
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

describe('Lists sidebar autocomplete', () => {
  it('filters list titles and selects with pointer exactly once despite the debounce', async (t) => {
    let timers = t.useFakeTimers()
    let result = mount()
    await result.act(() => {})

    await open(result)
    assert.deepEqual(optionTexts(), TITLES, 'opening the field offers the list titles')
    await type(result, 'al')
    assert.deepEqual(optionTexts(), ['Alpha Liste'], 'typing filters titles locally')

    let alpha = options().find((option) => option.textContent === 'Alpha Liste')
    assert.ok(alpha, 'the matching title option is rendered')
    alpha.click()
    await result.act(() => {})

    assert.equal(input().value, 'Alpha Liste')
    assert.equal(submits, 1, 'pointer selection submits the form immediately')
    assert.deepEqual(submittedValues, ['Alpha Liste'])
    timers.advance(DEBOUNCE_MS)
    assert.equal(submits, 1, 'the live-search debounce must not submit a second time')
  })

  it('selects with Enter exactly once and cancels the pending debounce', async (t) => {
    let timers = t.useFakeTimers()
    let result = mount()
    await result.act(() => {})

    await open(result)
    await type(result, 'gam')
    let enter = await keydown(result, 'Enter')

    assert.ok(enter.defaultPrevented, 'Enter selects the highlighted option instead of raw text')
    assert.equal(input().value, 'Gamma Liste')
    assert.equal(submits, 1)
    assert.deepEqual(submittedValues, ['Gamma Liste'])
    timers.advance(DEBOUNCE_MS)
    assert.equal(submits, 1, 'Enter selection must not leave a second debounced submit')
  })

  it('keeps typed text and does not submit when Escape closes an open popup', async (t) => {
    let timers = t.useFakeTimers()
    let result = mount()
    await result.act(() => {})

    await open(result)
    await type(result, 'al')
    assert.equal(input().getAttribute('aria-expanded'), 'true')

    let escape = await keydown(result, 'Escape')
    assert.ok(escape.defaultPrevented, 'the autocomplete owns Escape while open')
    assert.equal(input().value, 'al', 'closing the popup keeps the typed query')
    assert.equal(input().getAttribute('aria-expanded'), 'false')

    timers.advance(DEBOUNCE_MS)
    assert.equal(submits, 0, 'closing the popup must not clear or submit the sidebar search')
  })

  it('clears and submits when Escape is pressed with the popup closed', async () => {
    let result = mount('Alpha Liste')
    await result.act(() => {})

    let escape = await keydown(result, 'Escape')
    assert.ok(escape.defaultPrevented, 'closed-popup Escape remains the clear gesture')
    assert.equal(input().value, '')
    assert.equal(submits, 1)
    assert.deepEqual(submittedValues, [''])
  })
})
