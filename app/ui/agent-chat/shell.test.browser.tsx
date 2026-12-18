import { describe, it, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { render } from 'remix/component/test'

import { ChatComposer } from './shell.tsx'

let cleanup: (() => void) | null = null
let removeMutedToken: (() => void) | null = null

afterEach(() => {
  cleanup?.()
  cleanup = null
  removeMutedToken?.()
  removeMutedToken = null
})

function defineMutedToken(value: string) {
  let root = document.documentElement
  let previous = root.style.getPropertyValue('--rmx-color-text-muted')
  root.style.setProperty('--rmx-color-text-muted', value)
  removeMutedToken = () => {
    if (previous) root.style.setProperty('--rmx-color-text-muted', previous)
    else root.style.removeProperty('--rmx-color-text-muted')
  }
}

describe('ChatComposer', () => {
  it('styles both textarea variants with the muted placeholder token', () => {
    defineMutedToken('rgb(12, 34, 56)')
    let result = render(
      <>
        <ChatComposer
          formId="inline-form"
          textareaId="inline-input"
          textarea={{ placeholder: 'Frage…', ariaLabel: 'Nachricht' }}
          submitId="inline-submit"
          submitLabel="Senden"
        />
        <ChatComposer
          variant="stacked"
          formId="stacked-form"
          textareaId="stacked-input"
          textarea={{ placeholder: 'Frage…' }}
          submitId="stacked-submit"
          submitLabel="Senden"
        />
      </>,
    )
    cleanup = result.cleanup

    for (let id of ['inline-input', 'stacked-input']) {
      let textarea = result.container.querySelector<HTMLTextAreaElement>(`#${id}`)
      assert.ok(textarea, `${id} should render`)
      assert.equal(
        getComputedStyle(textarea, '::placeholder').color,
        'rgb(12, 34, 56)',
        `${id} placeholder must use theme.colors.text.muted`,
      )
    }

    let inline = result.container.querySelector<HTMLTextAreaElement>('#inline-input')
    assert.equal(inline?.getAttribute('aria-label'), 'Nachricht')
  })
})
