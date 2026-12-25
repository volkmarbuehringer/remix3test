import type { FieldBindings } from '@remix-run/ui/form'
import type { FormSubmission } from 'remix/data-schema/experimental/form'
import { css, type Handle } from 'remix/component'

import { ADMIN_USER_ROLES, type AdminUserFormSchema } from '../actions/admin/users/public/schema.ts'
import { PASSWORD_MIN_LENGTH } from '../utils/input-limits.ts'
import { CheckboxField, SelectField, TextField } from './form-field.tsx'
import { PasswordComplexityChecklist } from './password-complexity.browser.tsx'
import { PasswordReveal } from './password-reveal.browser.tsx'

type AdminUserFieldsBindings = FieldBindings<typeof AdminUserFormSchema.entries>

interface UserAccountFieldsProps {
  fields: AdminUserFieldsBindings
  /** Failed submission values consumed for restoration. */
  values?: FormSubmission['values'] | undefined
  defaultName: string
  defaultEmail: string
  defaultRole: string
  defaultDisabled?: boolean | undefined
  /** Show the disabled-account toggle in edit mode. */
  showDisabled?: boolean | undefined
  isSelf?: boolean | undefined
  /** Optional helper under the email field (the create panel explains the login). */
  emailHint?: string | undefined
  passwordRequired?: boolean | undefined
  passwordPlaceholder?: string | undefined
  passwordHint: string
}

/**
 * The account fields shared by the users edit and create panels, bound to the
 * shared `AdminUserFormSchema` through `form.Context` field bindings.
 *
 * Keeping one field set means a new field or an accessibility fix cannot land
 * in one panel and drift from the other. The panels own only their header,
 * identity/meta block and actions.
 */
export function UserAccountFields(handle: Handle<UserAccountFieldsProps>) {
  return () => {
    let {
      fields,
      values,
      defaultName,
      defaultEmail,
      defaultRole,
      defaultDisabled = false,
      showDisabled = false,
      isSelf = false,
      emailHint,
      passwordRequired = false,
      passwordPlaceholder,
      passwordHint,
    } = handle.props

    let restored = (key: string, fallback: string): string => {
      let value = values?.[key]
      return typeof value === 'string' ? value : fallback
    }
    let fallbackRole = ADMIN_USER_ROLES.some((role) => role === defaultRole)
      ? defaultRole
      : 'customer'
    let restoredRole = restored('role', fallbackRole)
    let selectedRole = ADMIN_USER_ROLES.some((role) => role === restoredRole)
      ? restoredRole
      : fallbackRole
    let restoredDisabled = values?.disabled
    let disabledChecked = typeof restoredDisabled === 'boolean' ? restoredDisabled : defaultDisabled

    return (
      <>
        <TextField
          field={fields.name}
          label="Name"
          required
          type="text"
          autoComplete="name"
          defaultValue={restored('name', defaultName)}
          editorAutofocus
        />
        <TextField
          field={fields.email}
          label="E-Mail"
          required
          type="email"
          autoComplete="email"
          hint={emailHint}
          defaultValue={restored('email', defaultEmail)}
        />
        <SelectField
          field={fields.role}
          label="Rolle"
          hint="Admins erhalten Zugriff auf Verwaltung und Administration."
          defaultValue={selectedRole}
        >
          <option value="customer">Kunde</option>
          <option value="admin">Admin</option>
        </SelectField>

        {showDisabled ? (
          <CheckboxField
            field={fields.disabled}
            label="Konto deaktiviert"
            toggle
            disabled={isSelf}
            defaultChecked={disabledChecked}
            hint={
              isSelf
                ? 'Das eigene Konto kann nicht deaktiviert werden.'
                : 'Deaktivierte Konten können sich nicht anmelden. Bestehende Sitzungen und API-Tokens werden ungültig.'
            }
          />
        ) : null}

        <TextField
          field={fields.password}
          label={passwordRequired ? 'Passwort' : 'Neues Passwort'}
          hint={passwordHint}
          required={passwordRequired}
          type="password"
          placeholder={passwordPlaceholder}
          autoComplete="new-password"
          minLength={PASSWORD_MIN_LENGTH}
          controlWrapMix={passwordWrapStyle}
          controlSuffix={<PasswordReveal fieldName={fields.password.name} />}
          inputMix={passwordInputStyle}
          footer={<PasswordComplexityChecklist fieldName={fields.password.name} />}
        />
      </>
    )
  }
}

const passwordWrapStyle = css({
  position: 'relative',
})

const passwordInputStyle = css({
  paddingRight: '2.4rem',
})
