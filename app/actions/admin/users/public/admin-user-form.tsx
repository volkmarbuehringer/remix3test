import * as form from '@remix-run/ui/form'
import type { FormSubmission } from 'remix/data-schema/experimental/form'
import { clientEntry, css, ref, type Handle } from 'remix/component'

import { PASSWORD_MIN_LENGTH } from '../../../../utils/input-limits.ts'
import { UserAccountFields } from '../../../../ui/admin-users-fields.tsx'
import {
  avatarAdminStyle,
  avatarLargeStyle,
  avatarStyle,
  emailLineStyle,
  panelIdStyle,
  panelIdentityEmailStyle,
  panelIdentityNameStyle,
  panelIdentityStyle,
  panelIdentityTextStyle,
  panelMetaItemStyle,
  panelMetaLabelStyle,
  panelMetaStyle,
  panelMetaValueStyle,
  pendingChipStyle,
  roleBadgeAdminStyle,
  roleBadgeStyle,
  roleLabel,
  userInitials,
  verifiedIconStyle,
} from '../../../../ui/admin-users-shared.ts'
import { DirtyFormGuard } from '../../../../ui/dirty-form-guard.browser.tsx'
import { EditorAutofocus } from '../../../../ui/editor-autofocus.browser.tsx'
import { FormErrorFocus } from '../../../../ui/form-error-focus.browser.tsx'
import { GridStateHiddenInputs } from '../../../../ui/grid-state-hidden.tsx'
import { table } from '../../../../ui/mixins/admin-table.ts'
import { formatTimestamp } from '../../../../ui/mixins/admin-urls.ts'
import { panelEntrance } from '../../../../ui/mixins/panel-entrance.ts'
import { PendingSubmitButton } from '../../../../ui/pending-submit.browser.tsx'
import { buttonLink } from '../../../../ui/theme/button.ts'
import { Glyph } from '../../../../ui/theme/glyph/glyph.tsx'
import { AdminUserFormSchema } from './schema.ts'

export interface AdminUserFormRow {
  id: number
  name: string
  email: string
  role: string
  email_verified: number | null
  disabled_at: number | null
  created_at: number | null
  updated_at: number | null
}

interface AdminUserFormBaseProps {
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

export interface AdminUserEditFormProps extends AdminUserFormBaseProps {
  row: AdminUserFormRow
  isSelf: boolean
}

export interface AdminUserCreateFormProps extends AdminUserFormBaseProps {}

const actionCancelStyle = css({ flex: 1 })

function renderAdminUserForm(
  formId: string,
  mode: 'create' | 'edit',
  props: AdminUserEditFormProps | AdminUserCreateFormProps,
) {
  let {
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
  } = props
  let editProps = mode === 'edit' ? (props as AdminUserEditFormProps) : null
  let row = editProps?.row ?? null
  let isSelf = editProps?.isSelf ?? false
  let values = submission?.values
  let submittedName = values?.name
  let submittedEmail = values?.email
  let displayName =
    typeof submittedName === 'string' && submittedName ? submittedName : (row?.name ?? '')
  let displayEmail =
    typeof submittedEmail === 'string' && submittedEmail ? submittedEmail : (row?.email ?? '')

  return (
    <div
      mix={[
        panelEntrance,
        ref((node: HTMLElement) => {
          node.setAttribute('data-admin-user-form-ready', 'true')
        }),
      ]}
    >
      <form.Context
        id={formId}
        schema={AdminUserFormSchema}
        {...(submission !== undefined ? { submission } : {})}
      >
        {({ fields, errors }) => (
          <form method="POST" action={action} data-rmx-target={frameTarget} mix={form.root()}>
            {mode === 'edit' ? <input type="hidden" name="_method" value="PUT" /> : null}
            {csrfToken ? <input type="hidden" name="_csrf" value={csrfToken} /> : null}
            <GridStateHiddenInputs state={{ offset, sort, order, filter, status }} />
            <EditorAutofocus />
            <DirtyFormGuard />
            <FormErrorFocus />

            {errors.form ? (
              <div role="alert" tabIndex={-1} data-form-error="" mix={table.errorBanner}>
                {errors.form.join(' ')}
              </div>
            ) : null}

            <div mix={table.panel}>
              <div mix={table.panelHeader}>
                <span mix={table.panelTitle}>
                  {mode === 'edit' ? 'Benutzer bearbeiten' : 'Neuer Benutzer'}
                </span>
                {mode === 'edit' && row ? <span mix={panelIdStyle}>#{row.id}</span> : null}
                <a
                  href={cancelHref}
                  data-rmx-target={frameTarget}
                  aria-label="Panel schließen"
                  mix={table.panelClose}
                >
                  <Glyph name="close" width={15} height={15} />
                </a>
              </div>

              {mode === 'edit' && row ? (
                <>
                  <div mix={panelIdentityStyle}>
                    <span
                      mix={[
                        avatarStyle,
                        avatarLargeStyle,
                        row.role === 'admin' ? avatarAdminStyle : undefined,
                      ]}
                      aria-hidden="true"
                    >
                      {userInitials(displayName, displayEmail)}
                    </span>
                    <span mix={panelIdentityTextStyle}>
                      <span mix={panelIdentityNameStyle}>{displayName}</span>
                      <span mix={emailLineStyle}>
                        <span mix={panelIdentityEmailStyle}>{displayEmail}</span>
                        {row.email_verified ? (
                          <span
                            mix={verifiedIconStyle}
                            role="img"
                            title="E-Mail-Adresse bestätigt"
                            aria-label="E-Mail-Adresse bestätigt"
                          >
                            <Glyph name="check" width={11} height={11} />
                          </span>
                        ) : (
                          <span mix={pendingChipStyle} title="E-Mail-Adresse noch nicht bestätigt">
                            unbestätigt
                          </span>
                        )}
                      </span>
                    </span>
                    <span
                      mix={[roleBadgeStyle, row.role === 'admin' ? roleBadgeAdminStyle : undefined]}
                    >
                      {roleLabel(row.role)}
                    </span>
                  </div>

                  <div mix={panelMetaStyle}>
                    <span mix={panelMetaItemStyle}>
                      <span mix={panelMetaLabelStyle}>Erstellt</span>
                      <span mix={panelMetaValueStyle}>
                        {row.created_at ? formatTimestamp(row.created_at) : '—'}
                      </span>
                    </span>
                    <span mix={panelMetaItemStyle}>
                      <span mix={panelMetaLabelStyle}>Aktualisiert</span>
                      <span mix={panelMetaValueStyle}>
                        {row.updated_at ? formatTimestamp(row.updated_at) : '—'}
                      </span>
                    </span>
                  </div>
                </>
              ) : null}

              <div mix={table.panelBody}>
                <UserAccountFields
                  fields={fields}
                  values={values}
                  defaultName={row?.name ?? ''}
                  defaultEmail={row?.email ?? ''}
                  defaultRole={mode === 'edit' && row ? row.role : 'customer'}
                  defaultDisabled={row?.disabled_at != null}
                  showDisabled={mode === 'edit'}
                  isSelf={isSelf}
                  emailHint={
                    mode === 'create'
                      ? 'Wird als Login verwendet und muss eindeutig sein.'
                      : undefined
                  }
                  passwordRequired={mode === 'create'}
                  passwordPlaceholder={mode === 'edit' ? 'Unverändert lassen' : undefined}
                  passwordHint={
                    mode === 'edit'
                      ? `Leer lassen, um das aktuelle Passwort beizubehalten. Mindestens ${PASSWORD_MIN_LENGTH} Zeichen, eine Zahl und ein Sonderzeichen.`
                      : `Mindestens ${PASSWORD_MIN_LENGTH} Zeichen, eine Zahl und ein Sonderzeichen.`
                  }
                />

                <div mix={table.actions}>
                  <PendingSubmitButton>
                    {mode === 'edit' ? 'Speichern' : 'Anlegen'}
                  </PendingSubmitButton>
                  <a
                    href={cancelHref}
                    data-rmx-target={frameTarget}
                    mix={[
                      table.spacer,
                      table.linkPlain,
                      buttonLink({ tone: 'secondary' }),
                      actionCancelStyle,
                    ]}
                  >
                    Abbrechen
                  </a>
                </div>
              </div>
            </div>
          </form>
        )}
      </form.Context>
    </div>
  )
}

/**
 * User edit panel enhanced with the shared schema.
 *
 * The schema drives server decoding (`fd.parseSafe`) and browser feedback
 * (`form.Context` + `form.control`), while the native form still submits
 * without JavaScript through the same PUT-with-`_method` route.
 */
export const AdminUserEditForm = clientEntry(
  import.meta.url + '#AdminUserEditForm',
  function AdminUserEditForm(handle: Handle<AdminUserEditFormProps>) {
    return () => renderAdminUserForm(handle.id, 'edit', handle.props)
  },
)

/**
 * User create panel enhanced with the shared schema, rendered as a clientEntry
 * so the browser gets the same live validation/error clearing as edit while a
 * native POST works without JavaScript.
 */
export const AdminUserCreateForm = clientEntry(
  import.meta.url + '#AdminUserCreateForm',
  function AdminUserCreateForm(handle: Handle<AdminUserCreateFormProps>) {
    return () => renderAdminUserForm(handle.id, 'create', handle.props)
  },
)
