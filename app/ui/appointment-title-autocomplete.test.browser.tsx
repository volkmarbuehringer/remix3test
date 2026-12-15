import { describe, it, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { render, type RenderResult } from 'remix/component/test'

import { AppointmentTitleAutocomplete } from './appointment-title-autocomplete.browser.tsx'

// ---------------------------------------------------------------------------
// AppointmentTitleAutocomplete — the admin appointment form's title field.
//
// The autocomplete primitive owns the popup and keyboard model; this suite
// pins the app wiring: server-rendered value, filtering from the provided
// suggestion list, keyboard/pointer selection that writes the input, and the
// free-text contract (unmatched text still submits).
// ---------------------------------------------------------------------------

const SUGGESTIONS = ['Beratung', 'Workshop', 'Nachsorge']

let mounted: RenderResult | null = null

function mount(defaultValue = ''): RenderResult {
  mounted = render(
    <form>
      <label for="title">Titel</label>
      <AppointmentTitleAutocomplete
        id="title"
        name="title"
        suggestions={SUGGESTIONS}
        defaultValue={defaultValue}
        placeholder="Titel eingeben..."
        required
      />
      <button type="submit">Speichern</button>
    </form>,
  )
  return mounted
}

function input(): HTMLInputElement {
  return mounted!.$('#title') as HTMLInputElement
}

function form(): HTMLFormElement {
  return mounted!.$('form') as HTMLFormElement
}

function options(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
}

function optionTexts(): string[] {
  return options().map((option) => option.textContent ?? '')
}

async function open(result: RenderResult): Promise<void> {
  input().focus()
  input().click()
  await result.act(() => {})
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

afterEach(() => {
  mounted?.cleanup()
  mounted = null
  document.querySelectorAll('[role="listbox"]').forEach((node) => node.remove())
})

describe('AppointmentTitleAutocomplete', () => {
  it('renders the server value with combobox wiring', async () => {
    let result = mount('Bestehender Termin')
    await result.act(() => {})

    assert.equal(input().value, 'Bestehender Termin')
    assert.equal(input().getAttribute('role'), 'combobox')
    assert.equal(input().getAttribute('aria-autocomplete'), 'list')
    assert.equal(input().getAttribute('aria-expanded'), 'false')
    assert.equal(input().readOnly, false)
  })

  it('adopts a new server defaultValue when a frame reload refreshes props', async () => {
    let result = mount('Erster Titel')
    await result.act(() => {})

    // A frame reload keeps the clientEntry instance alive and passes fresh
    // server props. An uncontrolled autocomplete.Context ignores the new
    // defaultValue and overwrites the fresh input with its stale value
    // (guide 06 §"Name and reload frames").
    result.root.render(
      <form>
        <label for="title">Titel</label>
        <AppointmentTitleAutocomplete
          id="title"
          name="title"
          suggestions={SUGGESTIONS}
          defaultValue="Zweiter Titel"
          placeholder="Titel eingeben..."
          required
        />
        <button type="submit">Speichern</button>
      </form>,
    )
    await result.act(() => {})

    assert.equal(input().value, 'Zweiter Titel')
  })

  it('opens on click and filters the provided suggestions as the user types', async () => {
    let result = mount()
    await result.act(() => {})

    await open(result)
    assert.deepEqual(optionTexts(), SUGGESTIONS, 'click shows every suggestion')

    await type(result, 'be')
    assert.deepEqual(optionTexts(), ['Beratung'], 'typing filters case-insensitively')

    await type(result, 'workshop')
    assert.deepEqual(optionTexts(), ['Workshop'])
  })

  it('selects a highlighted option with the keyboard without submitting', async () => {
    let result = mount()
    await result.act(() => {})

    await open(result)
    await type(result, 'be')
    let enter = await keydown(result, 'Enter')

    assert.equal(input().value, 'Beratung')
    assert.ok(enter.defaultPrevented, 'selecting a suggestion must not submit the form')
    assert.equal(input().getAttribute('aria-expanded'), 'false')
    assert.equal(document.activeElement, input(), 'focus stays in the field')
  })

  it('selects a clicked option and keeps focus in the input', async () => {
    let result = mount()
    await result.act(() => {})

    await open(result)
    let workshop = options().find((option) => option.textContent === 'Workshop')
    assert.ok(workshop, 'Workshop suggestion is rendered')
    workshop.click()
    await result.act(() => {})

    assert.equal(input().value, 'Workshop')
    assert.equal(input().getAttribute('aria-expanded'), 'false')
    assert.equal(document.activeElement, input())
  })

  it('keeps unmatched free text as the submitted form value', async () => {
    let result = mount()
    await result.act(() => {})

    await type(result, 'Sondertermin')
    await result.act(() => {})

    assert.equal(input().value, 'Sondertermin')
    assert.equal(new FormData(form()).get('title'), 'Sondertermin')
  })

  it('keeps typed text on Escape and blur', async () => {
    let result = mount()
    await result.act(() => {})

    await open(result)
    await type(result, 'Individuell')
    await keydown(result, 'Escape')
    assert.equal(input().value, 'Individuell')

    input().dispatchEvent(new FocusEvent('blur'))
    await result.act(() => {})
    assert.equal(input().value, 'Individuell', 'blur must not discard free text')
    assert.equal(input().getAttribute('aria-expanded'), 'false')
  })
})
