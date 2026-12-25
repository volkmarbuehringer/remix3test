import { afterEach, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { render } from 'remix/component/test'

import {
  AdminUserCreateForm,
  AdminUserEditForm,
  type AdminUserCreateFormProps,
  type AdminUserEditFormProps,
} from './admin-user-form.tsx'

let cleanup: (() => void) | null = null
let container: HTMLElement | null = null

const sampleRow: AdminUserEditFormProps['row'] = {
  id: 42,
  name: 'Jane Doe',
  email: 'jane@example.com',
  role: 'Editor',
  email_verified: 1,
  disabled_at: null,
  created_at: Date.UTC(2026, 2, 15),
  updated_at: Date.UTC(2026, 2, 16),
}

function mountForm(
  mode: 'edit' | 'create',
  props: Partial<AdminUserEditFormProps> & Partial<AdminUserCreateFormProps> = {},
) {
  container = document.createElement('div')
  document.body.append(container)
  let common = {
    offset: '0',
    sort: 'name',
    order: 'asc',
    filter: '',
    status: '',
    action: mode === 'edit' ? '/admin/users/42' : '/admin/users',
    cancelHref: '/admin/users',
    csrfToken: 'csrf-token',
    frameTarget: 'admin-content',
    ...props,
  }
  let result =
    mode === 'edit'
      ? render(
          <AdminUserEditForm
            row={props.row ?? sampleRow}
            isSelf={props.isSelf ?? false}
            {...common}
            {...(props.submission !== undefined ? { submission: props.submission } : {})}
          />,
          { container },
        )
      : render(
          <AdminUserCreateForm
            {...common}
            {...(props.submission !== undefined ? { submission: props.submission } : {})}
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

function changeValue(field: HTMLInputElement | HTMLSelectElement, value: string): void {
  field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
  field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
}

function errorElementFor(control: HTMLElement): HTMLElement | null {
  for (let id of control.getAttribute('aria-describedby')?.split(' ') ?? []) {
    let element = document.getElementById(id)
    if (element?.getAttribute('role') === 'alert') return element
  }
  return null
}

afterEach(() => {
  cleanup?.()
  cleanup = null
  container = null
})

describe('Admin user form — shared schema browser validation', () => {
  it('validates email and name in the browser with the localized schema messages', async () => {
    let result = mountForm('edit')
    await result.act(() => undefined)

    let email = findControl('input[name="email"]') as HTMLInputElement
    await result.act(() => changeValue(email, 'not-an-email'))
    assert.equal(email.getAttribute('aria-invalid'), 'true')
    let emailError = errorElementFor(email)
    assert.equal(emailError?.getAttribute('role'), 'alert')
    assert.equal(emailError?.textContent?.trim(), 'Bitte eine gültige E-Mail-Adresse eingeben.')

    await result.act(() => changeValue(email, 'valid@example.com'))
    assert.equal(email.getAttribute('aria-invalid'), null)
    assert.equal(errorElementFor(email), null)

    let name = findControl('input[name="name"]') as HTMLInputElement
    await result.act(() => changeValue(name, ''))
    assert.equal(name.getAttribute('aria-invalid'), 'true')
    let nameError = errorElementFor(name)
    assert.equal(nameError?.getAttribute('role'), 'alert')
    assert.equal(nameError?.textContent?.trim(), 'Name ist erforderlich.')

    await result.act(() => changeValue(name, 'Valid User Name'))
    assert.equal(name.getAttribute('aria-invalid'), null)
    assert.equal(errorElementFor(name), null)
  })

  it('validates the required password in the create form', async () => {
    let result = mountForm('create')
    await result.act(() => undefined)

    let password = findControl('input[name="password"]') as HTMLInputElement
    assert.equal(password.required, true)
    await result.act(() => changeValue(password, ''))
    assert.equal(password.getAttribute('aria-invalid'), 'true')
    assert.equal(errorElementFor(password)?.textContent?.trim(), 'Passwort ist erforderlich.')

    await result.act(() => changeValue(password, 'valid-password-1!'))
    assert.equal(password.getAttribute('aria-invalid'), null)
    assert.equal(errorElementFor(password), null)
  })

  it('restores server submission values/errors, keeps passwords empty, and clears errors on edit', async () => {
    let result = mountForm('edit', {
      submission: {
        values: {
          name: 'Ed',
          email: 'bad-email',
          role: 'admin',
          disabled: true,
          password: 'should-never-be-rendered',
        },
        errors: {
          fields: {
            name: ['Name ist erforderlich.'],
            email: ['Bitte eine gültige E-Mail-Adresse eingeben.'],
            password: ['Das Passwort muss mindestens 10 Zeichen lang sein.'],
          },
          form: ['Das letzte Admin-Konto kann nicht deaktiviert werden.'],
        },
      },
    })
    await result.act(() => undefined)

    let name = findControl('input[name="name"]') as HTMLInputElement
    let email = findControl('input[name="email"]') as HTMLInputElement
    let password = findControl('input[name="password"]') as HTMLInputElement
    let role = findControl('select[name="role"]') as HTMLSelectElement
    let disabled = findControl('input[name="disabled"]') as HTMLInputElement

    assert.equal(name.value, 'Ed')
    assert.equal(email.value, 'bad-email')
    assert.equal(role.value, 'admin')
    assert.equal(disabled.checked, true)
    assert.equal(password.value, '', 'passwords must never be restored')
    assert.ok(!container!.innerHTML.includes('should-never-be-rendered'))

    assert.equal(name.getAttribute('aria-invalid'), 'true')
    assert.equal(email.getAttribute('aria-invalid'), 'true')
    assert.equal(password.getAttribute('aria-invalid'), 'true')
    assert.equal(errorElementFor(name)?.textContent?.trim(), 'Name ist erforderlich.')
    assert.equal(
      errorElementFor(email)?.textContent?.trim(),
      'Bitte eine gültige E-Mail-Adresse eingeben.',
    )
    assert.equal(
      errorElementFor(password)?.textContent?.trim(),
      'Das Passwort muss mindestens 10 Zeichen lang sein.',
    )

    let banner = container!.querySelector<HTMLElement>('[data-form-error]')
    assert.equal(banner?.getAttribute('role'), 'alert')
    assert.equal(banner?.getAttribute('tabindex'), '-1')
    assert.equal(
      banner?.textContent?.trim(),
      'Das letzte Admin-Konto kann nicht deaktiviert werden.',
    )

    await result.act(() => changeValue(name, 'Valid User Name'))
    assert.equal(name.getAttribute('aria-invalid'), null, 'editing clears the server error')
    assert.equal(errorElementFor(name), null)
    assert.equal(email.getAttribute('aria-invalid'), 'true', 'untouched errors stay visible')
  })

  it('focuses the form-level error when no field is invalid', async () => {
    let result = mountForm('edit', {
      submission: {
        values: { name: 'Jane Doe', email: 'jane@example.com', role: 'customer' },
        errors: {
          fields: {},
          form: ['Das eigene Konto kann nicht deaktiviert werden.'],
        },
      },
    })
    await result.act(() => undefined)

    let banner = container!.querySelector<HTMLElement>('[data-form-error]')
    assert.ok(banner, 'form-level error banner should render')
    assert.equal(
      document.activeElement,
      banner,
      'FormErrorFocus should focus the form-level error banner',
    )
  })
})
