import { afterEach, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { render } from 'remix/component/test'

import { ClientEditForm, type ClientEditFormProps } from './client-edit-form.tsx'

let cleanup: (() => void) | null = null
let container: HTMLElement | null = null

function mountClientEditForm(props: Partial<ClientEditFormProps> = {}) {
  container = document.createElement('div')
  document.body.append(container)
  let result = render(
    <ClientEditForm
      row={{
        id: 42,
        name: 'Jane Doe',
        email: 'jane@example.com',
        role: 'Editor',
        status: 'Active',
        registered: '2026-03-15',
      }}
      offset="0"
      sort="registered"
      order="desc"
      filter=""
      status=""
      action="/admin/clients/42"
      cancelHref="/admin/clients"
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

describe('ClientEditForm — shared schema browser validation', () => {
  it('validates the name in the browser with the server schema messages after blur', async () => {
    let result = mountClientEditForm()
    await result.act(() => undefined)

    let name = findControl('input[name="name"]') as HTMLInputElement
    await result.act(() => changeValue(name, 'Ed'))

    assert.equal(name.getAttribute('aria-invalid'), 'true')
    let errorId = name.getAttribute('aria-describedby')?.split(' ').at(-1)
    assert.ok(errorId, 'control should reference its error element')
    let error = document.getElementById(errorId!)
    assert.equal(error?.getAttribute('role'), 'alert')
    assert.equal(error?.textContent?.trim(), 'Der Name muss mindestens 8 Zeichen enthalten.')

    await result.act(() => changeValue(name, 'Valid Name'))
    assert.equal(name.getAttribute('aria-invalid'), null)
    assert.equal(document.getElementById(errorId!), null)
  })

  it('restores server submission values and errors into the form', async () => {
    let result = mountClientEditForm({
      submission: {
        values: { name: 'Ed', email: 'ed@example.com', role: 'Admin', status: 'Inactive' },
        errors: {
          fields: { name: ['Der Name muss mindestens 8 Zeichen enthalten.'] },
        },
      },
    })
    await result.act(() => undefined)

    let name = findControl('input[name="name"]') as HTMLInputElement
    let email = findControl('input[name="email"]') as HTMLInputElement
    assert.equal(name.value, 'Ed')
    assert.equal(email.value, 'ed@example.com')
    assert.equal(name.getAttribute('aria-invalid'), 'true')
    assert.equal(findControl('select[name="role"]').value, 'Admin')
    assert.equal(findControl('select[name="status"]').value, 'Inactive')

    await result.act(() => changeValue(name, 'Valid Name'))
    assert.equal(name.getAttribute('aria-invalid'), null, 'editing clears the server error')
  })
})
