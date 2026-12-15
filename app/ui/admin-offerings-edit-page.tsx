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
import { parseDuring as parseDuringRange } from '../utils/during.ts'
import type { OfferingRow, OfferingsResourceOption } from '../data/offerings-queries.ts'

interface AdminOfferingsEditPageProps {
  row: OfferingRow
  resources: OfferingsResourceOption[]
  offset: string
  sort: string
  order: string
  filter?: string | undefined
  period?: string | undefined
  status?: string | undefined
  formValues?: Record<string, string> | undefined
  fieldErrors?: Record<string, string> | undefined
  formError?: string | undefined
}

// ── Helpers ──

function dayToInputDate(day: number): string {
  return new Date(Number(day)).toISOString().split('T')[0]!
}

// Hourly interval options
const START_MIN_OPTIONS = generateMinOptions(24, 60)
const END_MIN_OPTIONS = generateMinOptions(24, 60, 1)

// ── Styles ──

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

export function AdminOfferingsEditPage(handle: Handle<AdminOfferingsEditPageProps>) {
  return () => {
    let {
      row,
      resources,
      offset,
      sort,
      order,
      filter = '',
      period = '',
      status = '',
      formValues,
      fieldErrors,
      formError,
    } = handle.props
    let { startMin: rowStartMin, endMin: rowEndMin } = parseDuringRange(row.during) ?? {
      startMin: 0,
      endMin: 60,
    }
    let dateValue = dayToInputDate(row.day)

    let resolvedResourceId = formValues?.resource_id ?? row.resource_id
    let resolvedDay = formValues?.day ?? dateValue
    let resolvedStartMin = formValues?.start_min ? Number(formValues.start_min) : rowStartMin
    let resolvedEndMin = formValues?.end_min ? Number(formValues.end_min) : rowEndMin

    return (
      <div mix={panelEntrance}>
        <RestfulForm
          method="PUT"
          action={routes.verwaltung.offerings.update.href({ id: row.id })}
          data-rmx-target={getSelfFrameTarget()}
          novalidate
        >
          <GridStateHiddenInputs state={{ offset, sort, order, filter, period, status }} />
          <IntervalBounds startId="oe-start" endId="oe-end" />
          <FormErrorFocus />

          <div mix={table.panel}>
            <div mix={table.panelHeader}>
              <span mix={rowIdBadgeStyle}>#{row.id}</span>
              <span mix={table.panelTitle}>Angebot bearbeiten</span>
            </div>

            <div mix={table.panelBody}>
              {formError ? (
                <div mix={formErrorBanner} role="alert" tabIndex={-1} data-form-error>
                  {formError}
                </div>
              ) : null}

              {/* Resource dropdown */}
              <div mix={table.fieldGroup}>
                <label mix={table.label} htmlFor="oe-resource">
                  Ressource
                </label>
                <select
                  id="oe-resource"
                  name="resource_id"
                  required
                  aria-invalid={fieldErrors?.resource_id ? true : undefined}
                  aria-describedby={fieldErrors?.resource_id ? 'oe-resource-error' : undefined}
                  mix={
                    fieldErrors?.resource_id
                      ? [input.base, input.error, input.focus, table.select]
                      : [input.base, input.focus, table.select]
                  }
                >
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
                  <span id="oe-resource-error" role="alert" mix={inlineErrorStyle}>
                    {fieldErrors.resource_id}
                  </span>
                ) : null}
              </div>

              {/* Date input */}
              <div mix={table.fieldGroup}>
                <label mix={table.label} htmlFor="oe-day">
                  Tag
                </label>
                <input
                  id="oe-day"
                  name="day"
                  type="date"
                  required
                  aria-invalid={fieldErrors?.day ? true : undefined}
                  aria-describedby={fieldErrors?.day ? 'oe-day-error' : undefined}
                  mix={
                    fieldErrors?.day
                      ? [input.base, input.error, input.focus]
                      : [input.base, input.focus]
                  }
                  value={resolvedDay}
                />
                {fieldErrors?.day ? (
                  <span id="oe-day-error" role="alert" mix={inlineErrorStyle}>
                    {fieldErrors.day}
                  </span>
                ) : null}
              </div>

              {/* Start time dropdown */}
              <div mix={table.fieldGroup}>
                <label mix={table.label} htmlFor="oe-start">
                  Startzeit
                </label>
                <select
                  id="oe-start"
                  name="start_min"
                  required
                  aria-invalid={fieldErrors?.start_min ? true : undefined}
                  aria-describedby={fieldErrors?.start_min ? 'oe-start-error' : undefined}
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
                  <span id="oe-start-error" role="alert" mix={inlineErrorStyle}>
                    {fieldErrors.start_min}
                  </span>
                ) : null}
              </div>

              {/* End time dropdown */}
              <div mix={table.fieldGroup}>
                <label mix={table.label} htmlFor="oe-end">
                  Endzeit
                </label>
                <select
                  id="oe-end"
                  name="end_min"
                  required
                  aria-invalid={fieldErrors?.end_min ? true : undefined}
                  aria-describedby={fieldErrors?.end_min ? 'oe-end-error' : undefined}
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
                  <span id="oe-end-error" role="alert" mix={inlineErrorStyle}>
                    {fieldErrors.end_min}
                  </span>
                ) : null}
              </div>

              <div mix={table.actions}>
                <PendingSubmitButton>Speichern</PendingSubmitButton>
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
