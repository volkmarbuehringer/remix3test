import * as form from '@remix-run/ui/form'
import type { FormSubmission } from 'remix/data-schema/experimental/form'
import { clientEntry, css, ref, type Handle } from 'remix/component'

import { FormErrorFocus } from '../../../ui/form-error-focus.browser.tsx'
import { GridStateHiddenInputs } from '../../../ui/grid-state-hidden.tsx'
import { table } from '../../../ui/mixins/admin-table.ts'
import { input } from '../../../ui/mixins/input.ts'
import { panelEntrance } from '../../../ui/mixins/panel-entrance.ts'
import { buttonLink } from '../../../ui/theme/button.ts'
import { theme } from '../../../ui/theme/theme.ts'
import { PendingSubmitButton } from '../../../ui/pending-submit.browser.tsx'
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

const requiredStarStyle = css({
  color: theme.colors.action.danger.background,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.bold,
})

const fieldHintStyle = css({
  marginTop: theme.space.xs,
  fontSize: theme.fontSize.xxs,
  color: theme.colors.text.muted,
})

const selectStyle = css({
  cursor: 'pointer',
})

/** `form.control()` owns the live aria-invalid state; style from that. */
const controlErrorStyle = css({
  '&[aria-invalid="true"]': {
    borderColor: theme.colors.action.danger.background,
    '&:focus': {
      borderColor: theme.colors.action.danger.background,
      boxShadow: `0 0 0 3px ${theme.colors.action.danger.background}33`,
    },
  },
})

const fieldErrorStyle = css({
  marginTop: theme.space.xs,
  fontSize: theme.fontSize.xxs,
  color: theme.colors.action.danger.background,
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
                  <div role="alert" data-form-error="" mix={[table.errorBanner, fieldErrorStyle]}>
                    {errors.form.join(' ')}
                  </div>
                ) : null}

                <div mix={table.panel}>
                  <div mix={table.panelHeader}>
                    <span mix={[rowIdBadgeStyle, clientEditItemTransition(row.id)]}>#{row.id}</span>
                    <span mix={table.panelTitle}>Kunde bearbeiten</span>
                  </div>

                  <div mix={table.panelBody}>
                    <div mix={table.fieldGroup}>
                      <label mix={[table.label, form.label(fields.name)]}>
                        Name{' '}
                        <span aria-hidden="true" mix={requiredStarStyle}>
                          *
                        </span>
                      </label>
                      <input
                        type="text"
                        defaultValue={restored('name', row.name)}
                        placeholder="Vollständigen Namen eingeben"
                        required
                        minLength={8}
                        maxLength={100}
                        aria-describedby="ef-name-hint"
                        mix={[
                          input.base,
                          input.focus,
                          controlErrorStyle,
                          form.control(fields.name),
                        ]}
                      />
                      <div id="ef-name-hint" mix={fieldHintStyle}>
                        Mindestens 8 Zeichen.
                      </div>
                      {fields.name.errors.length > 0 ? (
                        <div role="alert" mix={[fieldErrorStyle, form.error(fields.name)]}>
                          {fields.name.errors.join(' ')}
                        </div>
                      ) : null}
                    </div>

                    <div mix={table.fieldGroup}>
                      <label mix={[table.label, form.label(fields.email)]}>
                        E-Mail{' '}
                        <span aria-hidden="true" mix={requiredStarStyle}>
                          *
                        </span>
                      </label>
                      <input
                        type="email"
                        defaultValue={restored('email', row.email)}
                        placeholder="user@example.com"
                        required
                        maxLength={100}
                        mix={[
                          input.base,
                          input.focus,
                          controlErrorStyle,
                          form.control(fields.email),
                        ]}
                      />
                      {fields.email.errors.length > 0 ? (
                        <div role="alert" mix={[fieldErrorStyle, form.error(fields.email)]}>
                          {fields.email.errors.join(' ')}
                        </div>
                      ) : null}
                    </div>

                    <div mix={table.fieldGroup}>
                      <label mix={[table.label, form.label(fields.role)]}>Rolle</label>
                      <select
                        defaultValue={selectedRole}
                        aria-describedby="ef-role-hint"
                        mix={[
                          input.base,
                          input.focus,
                          selectStyle,
                          controlErrorStyle,
                          form.control(fields.role),
                        ]}
                      >
                        <option value="Admin">Admin</option>
                        <option value="Editor">Editor</option>
                        <option value="Viewer">Viewer</option>
                      </select>
                      <div id="ef-role-hint" mix={fieldHintStyle}>
                        Berechtigungsstufe
                      </div>
                      {fields.role.errors.length > 0 ? (
                        <div role="alert" mix={[fieldErrorStyle, form.error(fields.role)]}>
                          {fields.role.errors.join(' ')}
                        </div>
                      ) : null}
                    </div>

                    <div mix={table.fieldGroup}>
                      <label mix={[table.label, form.label(fields.status)]}>Status</label>
                      <select
                        defaultValue={selectedStatus}
                        aria-describedby="ef-status-hint"
                        mix={[
                          input.base,
                          input.focus,
                          selectStyle,
                          controlErrorStyle,
                          form.control(fields.status),
                        ]}
                      >
                        <option value="Active">Active</option>
                        <option value="Inactive">Inactive</option>
                      </select>
                      <div id="ef-status-hint" mix={fieldHintStyle}>
                        Aktivierungsstatus
                      </div>
                      {fields.status.errors.length > 0 ? (
                        <div role="alert" mix={[fieldErrorStyle, form.error(fields.status)]}>
                          {fields.status.errors.join(' ')}
                        </div>
                      ) : null}
                    </div>

                    <div mix={table.fieldGroup}>
                      <label mix={[table.label, form.label(fields.registered)]}>
                        Registriert{' '}
                        <span aria-hidden="true" mix={requiredStarStyle}>
                          *
                        </span>
                      </label>
                      <input
                        type="date"
                        defaultValue={restored('registered', row.registered)}
                        required
                        aria-describedby="ef-registered-hint"
                        mix={[
                          input.base,
                          input.focus,
                          controlErrorStyle,
                          form.control(fields.registered),
                        ]}
                      />
                      <div id="ef-registered-hint" mix={fieldHintStyle}>
                        Datum aus 2026.
                      </div>
                      {fields.registered.errors.length > 0 ? (
                        <div role="alert" mix={[fieldErrorStyle, form.error(fields.registered)]}>
                          {fields.registered.errors.join(' ')}
                        </div>
                      ) : null}
                    </div>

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
