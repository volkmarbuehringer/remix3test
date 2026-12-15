import type { Handle } from 'remix/component'
import { css } from 'remix/component'
import { panelEntrance } from './mixins/panel-entrance.ts'
import { theme } from '../ui/theme/theme.ts'
import { buttonLink } from '../ui/theme/button.ts'
import { input } from './mixins/input.ts'
import { table } from './mixins/admin-table.ts'
import { RestfulForm } from './restful-form.tsx'
import { GridStateHiddenInputs } from './grid-state-hidden.tsx'
import { PendingSubmitButton } from './pending-submit.browser.tsx'
import { FormErrorFocus } from './form-error-focus.browser.tsx'
import { IntervalBounds } from './interval-bounds.browser.tsx'
import { routes } from '../routes.ts'
import { getSelfFrameTarget } from '../utils/frame-target.ts'
import { buildCancelUrl } from './mixins/admin-urls.ts'
import { formatMinOption, generateMinOptions } from '../utils/date-utils.ts'
import type { OfferingsResourceOption } from '../data/offerings-queries.ts'

interface AdminOfferingsCreatePageProps {
  resources: OfferingsResourceOption[]
  offset?: string | undefined
  sort?: string | undefined
  order?: string | undefined
  filter?: string | undefined
  period?: string | undefined
  status?: string | undefined
  formValues?: Record<string, string> | undefined
  fieldErrors?: Record<string, string> | undefined
  formError?: string | undefined
}

// Hourly interval options
const START_MIN_OPTIONS = generateMinOptions(24, 60)
const END_MIN_OPTIONS = generateMinOptions(24, 60, 1)

const inlineErrorStyle = css({
  color: theme.colors.action.danger.background,
  fontSize: theme.fontSize.xs,
  marginTop: theme.space.xs,
})

const formErrorBanner = css({
  padding: `${theme.space.xs} ${theme.space.sm}`,
  marginBottom: theme.space.sm,
  background: `${theme.colors.action.danger.background}15`,
  border: `1px solid ${theme.colors.action.danger.background}`,
  borderRadius: theme.radius.md,
  color: theme.colors.action.danger.background,
  fontSize: theme.fontSize.sm,
})

// ── Component ──

export function AdminOfferingsCreatePage(handle: Handle<AdminOfferingsCreatePageProps>) {
  return () => {
    let {
      resources,
      offset = '',
      sort = '',
      order = '',
      filter = '',
      period = '',
      status = '',
      formValues,
      fieldErrors,
      formError,
    } = handle.props

    let resolvedResourceId = formValues?.resource_id ?? ''
    let resolvedDay = formValues?.day ?? ''
    let resolvedStartMin = formValues?.start_min ? Number(formValues.start_min) : 480
    let resolvedEndMin = formValues?.end_min ? Number(formValues.end_min) : 1020

    return (
      <div mix={panelEntrance}>
        <RestfulForm
          method="POST"
          action={routes.verwaltung.offerings.create.href()}
          novalidate
          data-rmx-target={getSelfFrameTarget()}
        >
          <GridStateHiddenInputs state={{ offset, sort, order, filter, period, status }} />
          <IntervalBounds startId="oc-start" endId="oc-end" />
          <FormErrorFocus />

          <div mix={table.panel}>
            <div mix={table.panelHeader}>
              <span mix={table.panelTitle}>Neues Angebot</span>
            </div>

            <div mix={table.panelBody}>
              {formError ? (
                <div mix={formErrorBanner} role="alert" tabIndex={-1} data-form-error>
                  {formError}
                </div>
              ) : null}

              {/* Resource dropdown */}
              <div mix={table.fieldGroup}>
                <label mix={table.label} htmlFor="oc-resource">
                  Ressource
                </label>
                <select
                  id="oc-resource"
                  name="resource_id"
                  required
                  aria-invalid={fieldErrors?.resource_id ? true : undefined}
                  aria-describedby={fieldErrors?.resource_id ? 'oc-resource-error' : undefined}
                  mix={
                    fieldErrors?.resource_id
                      ? [input.base, input.error, input.focus, table.select]
                      : [input.base, input.focus, table.select]
                  }
                >
                  <option value="" disabled selected={!resolvedResourceId}>
                    Ressource auswählen...
                  </option>
                  {resources.map((res) => (
                    <option
                      key={res.id}
                      value={res.id}
                      selected={String(resolvedResourceId) === String(res.id)}
                    >
                      {res.name}
                    </option>
                  ))}
                </select>
                {fieldErrors?.resource_id ? (
                  <span id="oc-resource-error" role="alert" mix={inlineErrorStyle}>
                    {fieldErrors.resource_id}
                  </span>
                ) : null}
              </div>

              {/* Date input */}
              <div mix={table.fieldGroup}>
                <label mix={table.label} htmlFor="oc-day">
                  Tag
                </label>
                <input
                  id="oc-day"
                  name="day"
                  type="date"
                  required
                  aria-invalid={fieldErrors?.day ? true : undefined}
                  aria-describedby={fieldErrors?.day ? 'oc-day-error' : undefined}
                  mix={
                    fieldErrors?.day
                      ? [input.base, input.error, input.focus]
                      : [input.base, input.focus]
                  }
                  value={resolvedDay}
                />
                {fieldErrors?.day ? (
                  <span id="oc-day-error" role="alert" mix={inlineErrorStyle}>
                    {fieldErrors.day}
                  </span>
                ) : null}
              </div>

              {/* Start time dropdown */}
              <div mix={table.fieldGroup}>
                <label mix={table.label} htmlFor="oc-start">
                  Startzeit
                </label>
                <select
                  id="oc-start"
                  name="start_min"
                  required
                  aria-invalid={fieldErrors?.start_min ? true : undefined}
                  aria-describedby={fieldErrors?.start_min ? 'oc-start-error' : undefined}
                  mix={
                    fieldErrors?.start_min
                      ? [input.base, input.error, input.focus, table.select]
                      : [input.base, input.focus, table.select]
                  }
                >
                  {START_MIN_OPTIONS.map((min) => (
                    <option key={min} value={min} selected={min === resolvedStartMin}>
                      {formatMinOption(min)}
                    </option>
                  ))}
                </select>
                {fieldErrors?.start_min ? (
                  <span id="oc-start-error" role="alert" mix={inlineErrorStyle}>
                    {fieldErrors.start_min}
                  </span>
                ) : null}
              </div>

              {/* End time dropdown */}
              <div mix={table.fieldGroup}>
                <label mix={table.label} htmlFor="oc-end">
                  Endzeit
                </label>
                <select
                  id="oc-end"
                  name="end_min"
                  required
                  aria-invalid={fieldErrors?.end_min ? true : undefined}
                  aria-describedby={fieldErrors?.end_min ? 'oc-end-error' : undefined}
                  mix={
                    fieldErrors?.end_min
                      ? [input.base, input.error, input.focus, table.select]
                      : [input.base, input.focus, table.select]
                  }
                >
                  {END_MIN_OPTIONS.map((min) => (
                    <option key={min} value={min} selected={min === resolvedEndMin}>
                      {formatMinOption(min)}
                    </option>
                  ))}
                </select>
                {fieldErrors?.end_min ? (
                  <span id="oc-end-error" role="alert" mix={inlineErrorStyle}>
                    {fieldErrors.end_min}
                  </span>
                ) : null}
              </div>

              <div mix={table.actions}>
                <PendingSubmitButton>Anlegen</PendingSubmitButton>
                <a
                  href={buildCancelUrl(
                    routes.verwaltung.offerings.index.href(),
                    offset,
                    sort,
                    order,
                    filter,
                    period,
                    status,
                  )}
                  data-rmx-target={getSelfFrameTarget()}
                  mix={[
                    table.spacer,
                    table.linkPlain,
                    buttonLink({ tone: 'secondary' }),
                    css({ justifyContent: 'center', textAlign: 'center' }),
                  ]}
                >
                  Abbrechen
                </a>
              </div>
            </div>
          </div>
        </RestfulForm>
      </div>
    )
  }
}
