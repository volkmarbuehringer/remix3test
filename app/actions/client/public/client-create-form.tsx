import * as form from '@remix-run/ui/form'
import type { FormSubmission } from 'remix/data-schema/experimental/form'
import { clientEntry, css, ref, type Handle } from 'remix/component'

import { FormErrorFocus } from '../../../ui/form-error-focus.browser.tsx'
import { SelectField, TextField } from '../../../ui/form-field.tsx'
import { GridStateHiddenInputs } from '../../../ui/grid-state-hidden.tsx'
import { table } from '../../../ui/mixins/admin-table.ts'
import { panelEntrance } from '../../../ui/mixins/panel-entrance.ts'
import { buttonLink } from '../../../ui/theme/button.ts'
import { PendingSubmitButton } from '../../../ui/pending-submit.browser.tsx'
import { CLIENT_ROLES, CLIENT_STATUSES, ClientFormSchema } from './client-form-schema.ts'

export interface ClientCreateFormProps {
  offset: string
  sort: string
  order: string
  filter: string
  status: string
  action: string
  cancelHref: string
  /** ISO `YYYY-MM-DD` default for the registration date input. */
  defaultRegistered: string
  csrfToken?: string | undefined
  frameTarget?: string | undefined
  submission?: FormSubmission | undefined
}

/**
 * Create panel enhanced with the shared form schema.
 *
 * The same `ClientFormSchema` validates on the server (`fd.parseSafe`) and in
 * the browser (`form.Context` + `form.control`), while the native POST form
 * still submits without JavaScript. Keeping this panel a `clientEntry` makes
 * the create flow benefit from the schema exactly like the edit panel.
 */
export const ClientCreateForm = clientEntry(
  import.meta.url + '#ClientCreateForm',
  function ClientCreateForm(handle: Handle<ClientCreateFormProps>) {
    return () => {
      let {
        offset,
        sort,
        order,
        filter,
        status,
        action,
        cancelHref,
        defaultRegistered,
        csrfToken,
        frameTarget,
        submission,
      } = handle.props

      let submitted = submission?.values
      let restored = (key: string, fallback: string): string => {
        let value = submitted?.[key]
        return typeof value === 'string' ? value : fallback
      }
      let restoredRole = restored('role', 'Viewer')
      let selectedRole = CLIENT_ROLES.some((role) => role === restoredRole)
        ? restoredRole
        : 'Viewer'
      let restoredStatus = restored('status', 'Active')
      let selectedStatus = CLIENT_STATUSES.some((candidate) => candidate === restoredStatus)
        ? restoredStatus
        : 'Active'

      return (
        <div
          mix={[
            panelEntrance,
            ref((node: HTMLElement) => {
              node.setAttribute('data-client-create-form-ready', 'true')
            }),
          ]}
        >
          <form.Context
            id={handle.id}
            schema={ClientFormSchema}
            {...(submission !== undefined ? { submission } : {})}
          >
            {({ fields, errors }) => (
              <form method="POST" action={action} data-rmx-target={frameTarget} mix={form.root()}>
                {csrfToken ? <input type="hidden" name="_csrf" value={csrfToken} /> : null}
                <GridStateHiddenInputs state={{ offset, sort, order, filter, status }} />

                {errors.form ? (
                  <div role="alert" tabIndex={-1} data-form-error="" mix={table.errorBanner}>
                    {errors.form.join(' ')}
                  </div>
                ) : null}

                <div mix={table.panel}>
                  <div mix={table.panelHeader}>
                    <span mix={table.panelTitle}>Neuer Kunde</span>
                  </div>

                  <div mix={table.panelBody}>
                    <TextField
                      field={fields.name}
                      label="Name"
                      hint="Mindestens 8 Zeichen."
                      required
                      type="text"
                      defaultValue={restored('name', '')}
                      placeholder="Vollständigen Namen eingeben"
                      minLength={8}
                      maxLength={100}
                    />
                    <TextField
                      field={fields.email}
                      label="E-Mail"
                      required
                      type="email"
                      defaultValue={restored('email', '')}
                      placeholder="user@example.com"
                      maxLength={100}
                    />
                    <SelectField
                      field={fields.role}
                      label="Rolle"
                      hint="Berechtigungsstufe"
                      defaultValue={selectedRole}
                    >
                      <option value="Viewer">Viewer</option>
                      <option value="Editor">Editor</option>
                      <option value="Admin">Admin</option>
                    </SelectField>
                    <SelectField
                      field={fields.status}
                      label="Status"
                      hint="Aktivierungsstatus"
                      defaultValue={selectedStatus}
                    >
                      <option value="Active">Aktiv</option>
                      <option value="Inactive">Inaktiv</option>
                    </SelectField>
                    <TextField
                      field={fields.registered}
                      label="Registriert"
                      hint="Datum aus 2026."
                      required
                      type="date"
                      defaultValue={restored('registered', defaultRegistered)}
                    />

                    <div mix={table.actions}>
                      <PendingSubmitButton>Anlegen</PendingSubmitButton>
                      <a
                        href={cancelHref}
                        data-rmx-target={frameTarget}
                        mix={[
                          buttonLink({ tone: 'secondary' }),
                          table.spacer,
                          css({ width: '100%' }),
                        ]}
                      >
                        Abbrechen
                      </a>
                    </div>
                  </div>
                </div>
                <FormErrorFocus />
              </form>
            )}
          </form.Context>
        </div>
      )
    }
  },
)
