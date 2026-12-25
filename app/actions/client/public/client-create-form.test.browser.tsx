import { afterEach, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { render } from 'remix/component/test'

import { ClientCreateForm, type ClientCreateFormProps } from './client-create-form.tsx'

let cleanup: (() => void) | null = null
let container: HTMLElement | null = null

function mountClientCreateForm(props: Partial<ClientCreateFormProps> = {}) {
  container = document.createElement('div')
  document.body.append(container)
  let result = render(
    <ClientCreateForm
      offset="0"
      sort="registered"
      order="desc"
      filter=""
      status=""
      action="/admin/clients"
      cancelHref="/admin/clients"
      defaultRegistered="2026-05-01"
      csrfToken="csrf-token"
      frameTarget="admin-content"
      {...props}
    />,
    { container },
  )
  cleanup = () => {
    result.cleanup()
    container?.remove()
  }
  return result
}

function findControl(selector: string): HTMLInputElement | HTMLSelectElement {
  let element = container?.querySelector<HTMLInputElement | HTMLSelectElement>(selector)
  assert.ok(element, `missing control ${selector}`)
  return element
}

function changeValue(field: HTMLInputElement, value: string): void {
  field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
  field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
}

afterEach(() => {
  cleanup?.()
  cleanup = null
  container = null
})

describe('ClientCreateForm — shared schema browser validation', () => {
  it('validates the name and email in the browser with the server schema messages', async () => {
    let result = mountClientCreateForm()
    await result.act(() => undefined)

    let name = findControl('input[name="name"]') as HTMLInputElement
    await result.act(() => changeValue(name, 'Ed'))

    assert.equal(name.getAttribute('aria-invalid'), 'true')
    let nameErrorId = name.getAttribute('aria-describedby')?.split(' ').at(-1)
    assert.ok(nameErrorId, 'control should reference its error element')
    let nameError = document.getElementById(nameErrorId!)
    assert.equal(nameError?.getAttribute('role'), 'alert')
    assert.equal(nameError?.textContent?.trim(), 'Der Name muss mindestens 8 Zeichen enthalten.')

    await result.act(() => changeValue(name, 'Valid Client Name'))
    assert.equal(name.getAttribute('aria-invalid'), null)
    assert.equal(document.getElementById(nameErrorId!), null)

    let email = findControl('input[name="email"]') as HTMLInputElement
    await result.act(() => changeValue(email, 'not-an-email'))
    assert.equal(email.getAttribute('aria-invalid'), 'true')
    let emailErrorId = email.getAttribute('aria-describedby')?.split(' ').at(-1)
    assert.ok(emailErrorId, 'email control should reference its error element')
    assert.equal(
      document.getElementById(emailErrorId!)?.textContent?.trim(),
      'Bitte eine gültige E-Mail-Adresse eingeben.',
    )

    await result.act(() => changeValue(email, 'valid@example.com'))
    assert.equal(email.getAttribute('aria-invalid'), null)
    assert.equal(document.getElementById(emailErrorId!), null)
  })

  it('restores server submission values and errors into the create form', async () => {
    let result = mountClientCreateForm({
      submission: {
        values: {
          name: 'Ed',
          email: 'not-an-email',
          role: 'Admin',
          status: 'Inactive',
          registered: '2025-06-01',
        },
        errors: {
          fields: {
            name: ['Der Name muss mindestens 8 Zeichen enthalten.'],
            email: ['Bitte eine gültige E-Mail-Adresse eingeben.'],
            registered: ['Bitte ein gültiges Datum aus 2026 angeben.'],
          },
        },
      },
    })
    await result.act(() => undefined)

    let name = findControl('input[name="name"]') as HTMLInputElement
    let email = findControl('input[name="email"]') as HTMLInputElement
    let registered = findControl('input[name="registered"]') as HTMLInputElement
    assert.equal(name.value, 'Ed')
    assert.equal(email.value, 'not-an-email')
    assert.equal(registered.value, '2025-06-01')
    assert.equal(name.getAttribute('aria-invalid'), 'true')
    assert.equal(email.getAttribute('aria-invalid'), 'true')
    assert.equal(registered.getAttribute('aria-invalid'), 'true')
    assert.equal(findControl('select[name="role"]').value, 'Admin')
    assert.equal(findControl('select[name="status"]').value, 'Inactive')

    await result.act(() => changeValue(name, 'Valid Client Name'))
    assert.equal(name.getAttribute('aria-invalid'), null, 'editing clears the server error')
  })
})
