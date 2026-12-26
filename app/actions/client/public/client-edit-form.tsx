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
import { theme } from '../../../ui/theme/theme.ts'
import { CLIENT_ROLES, CLIENT_STATUSES, ClientFormSchema } from './client-form-schema.ts'
import { clientEditItemTransition } from './client-edit-transition.ts'

export interface ClientEditFormRow {
  id: number
  name: string
  email: string
  role: string
  status: string
  /** ISO `YYYY-MM-DD` day shown in the date input. */
  registered: string
}

export interface ClientEditFormProps {
  row: ClientEditFormRow
  offset: string
  sort: string
  order: string
  filter: string
  status: string
  action: string
  cancelHref: string
  csrfToken?: string | undefined
  frameTarget?: string | undefined
  submission?: FormSubmission | undefined
}

const rowIdBadgeStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  padding: `${theme.space.xs} ${theme.space.sm}`,
  background: theme.surface.lvl3,
  borderRadius: theme.radius.md,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.secondary,
  fontFamily: theme.fontFamily.mono,
})

/**
 * Client-edit panel enhanced with the shared form schema.
 *
 * The schema drives server decoding (`fd.parseSafe`) and browser feedback
 * (`form.Context` + `form.control`), while the native form still submits
 * without JavaScript through the same PUT-with-`_method` route.
 */
export const ClientEditForm = clientEntry(
  import.meta.url + '#ClientEditForm',
  function ClientEditForm(handle: Handle<ClientEditFormProps>) {
    return () => {
      let {
        row,
        offset,
        sort,
        order,
        filter,
        status,
        action,
        cancelHref,
        csrfToken,
        frameTarget,
        submission,
      } = handle.props

      let submitted = submission?.values
      let restored = (key: string, fallback: string): string => {
        let value = submitted?.[key]
        return typeof value === 'string' ? value : fallback
      }
      let restoredRole = restored('role', row.role)
      let selectedRole = CLIENT_ROLES.some((role) => role === restoredRole)
        ? restoredRole
        : row.role
      let restoredStatus = restored('status', row.status)
      let selectedStatus = CLIENT_STATUSES.some((candidate) => candidate === restoredStatus)
        ? restoredStatus
        : row.status

      return (
        <div
          mix={[
            panelEntrance,
            ref((node: HTMLElement) => {
              node.setAttribute('data-client-edit-form-ready', 'true')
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
                <input type="hidden" name="_method" value="PUT" />
                {csrfToken ? <input type="hidden" name="_csrf" value={csrfToken} /> : null}
                <GridStateHiddenInputs state={{ offset, sort, order, filter, status }} />

                {errors.form ? (
                  <div role="alert" tabIndex={-1} data-form-error="" mix={table.errorBanner}>
                    {errors.form.join(' ')}
                  </div>
                ) : null}

                <div mix={table.panel}>
                  <div mix={table.panelHeader}>
                    <span mix={[rowIdBadgeStyle, clientEditItemTransition(row.id)]}>#{row.id}</span>
                    <span mix={table.panelTitle}>Kunde bearbeiten</span>
                  </div>

                  <div mix={table.panelBody}>
                    <TextField
                      field={fields.name}
                      label="Name"
                      hint="Mindestens 8 Zeichen."
                      required
                      type="text"
                      defaultValue={restored('name', row.name)}
                      placeholder="Vollständigen Namen eingeben"
                      minLength={8}
                      maxLength={100}
                    />
                    <TextField
                      field={fields.email}
                      label="E-Mail"
                      required
                      type="email"
                      defaultValue={restored('email', row.email)}
                      placeholder="user@example.com"
                      maxLength={100}
                    />
                    <SelectField
                      field={fields.role}
                      label="Rolle"
                      hint="Berechtigungsstufe"
                      defaultValue={selectedRole}
                    >
                      <option value="Admin">Admin</option>
                      <option value="Editor">Editor</option>
                      <option value="Viewer">Viewer</option>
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
                      defaultValue={restored('registered', row.registered)}
                    />

                    <div mix={table.actions}>
                      <PendingSubmitButton>Speichern</PendingSubmitButton>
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
