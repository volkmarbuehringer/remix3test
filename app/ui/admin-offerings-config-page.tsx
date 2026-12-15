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
import { routes } from '../routes.ts'
import { getSelfFrameTarget } from '../utils/frame-target.ts'
import type { OfferingsResourceOption } from '../data/offerings-queries.ts'
import type { OfferingConfig } from '../data/offering-configs.ts'

interface AdminOfferingsConfigPageProps {
  resources: OfferingsResourceOption[]
  config: OfferingConfig | undefined
  resourceId: number
  offset: string
  sort: string
  order: string
  filter: string
  period?: string
  status?: string
  formValues?: Record<string, string> | undefined
  fieldErrors?: Record<string, string> | undefined
  formError?: string | undefined
}

const DAYS = [
  { key: 'monday', label: 'Montag' },
  { key: 'tuesday', label: 'Dienstag' },
  { key: 'wednesday', label: 'Mittwoch' },
  { key: 'thursday', label: 'Donnerstag' },
  { key: 'friday', label: 'Freitag' },
  { key: 'saturday', label: 'Samstag' },
  { key: 'sunday', label: 'Sonntag' },
] as const

const TIME_OPTIONS = Array.from({ length: 24 }, (_, i) => i * 60)
const TIME_END_OPTIONS = Array.from({ length: 24 }, (_, i) => (i + 1) * 60)

function fmt(minutes: number): string {
  let h = String(Math.floor(minutes / 60)).padStart(2, '0')
  let m = String(minutes % 60).padStart(2, '0')
  return `${h}:${m}`
}

// ── Styles (unique to this config panel) ──

const dayRowStyle = css({
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: theme.space.sm,
  padding: `${theme.space.xs} 0`,
})

const inlineErrorStyle = css({
  flexBasis: '100%',
  fontSize: theme.fontSize.xs,
  color: theme.colors.action.danger.background,
})

const timeSelectStyle = css({
  width: '90px',
  padding: `${theme.space.xs} ${theme.space.sm}`,
  fontSize: theme.fontSize.sm,
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.md,
  background: theme.surface.lvl0,
  color: theme.colors.text.primary,
  outline: 'none',
  '&:focus': {
    borderColor: theme.colors.action.primary.background,
    boxShadow: `0 0 0 2px ${theme.colors.focus.ring}`,
  },
})

const dayCheckboxStyle = css({
  width: '18px',
  height: '18px',
  cursor: 'pointer',
})

export function AdminOfferingsConfigPage(handle: Handle<AdminOfferingsConfigPageProps>) {
  return () => {
    let {
      resources,
      config,
      resourceId,
      offset,
      sort,
      order,
      filter,
      period,
      status,
      formValues,
      fieldErrors,
      formError,
    } = handle.props
    let rules: Record<string, [number, number]> = (config?.rules ?? {}) as Record<
      string,
      [number, number]
    >

    return (
      <div mix={panelEntrance}>
        <RestfulForm
          method="POST"
          action={routes.verwaltung.offerings.configSave.href()}
          data-rmx-target={getSelfFrameTarget()}
        >
          <input type="hidden" name="resource_id" value={String(resourceId)} />
          <GridStateHiddenInputs state={{ offset, sort, order, filter, period, status }} />
          <FormErrorFocus />

          <div mix={table.panel}>
            <div mix={table.panelHeader}>
              <span mix={table.panelTitle}>Konfiguration</span>
            </div>

            <div mix={table.panelBody}>
              {formError ? (
                <p role="alert" tabIndex={-1} data-form-error mix={table.errorBanner}>
                  {formError}
                </p>
              ) : null}
              <div mix={table.fieldGroup}>
                <label mix={table.label}>Ressource</label>
                <select
                  name="_resource_display"
                  disabled
                  mix={[input.base, input.focus, table.select]}
                >
                  {resources
                    .filter((r) => Number(r.id) === resourceId)
                    .map((r) => (
                      <option key={r.id} value={r.id} selected>
                        {r.name}
                      </option>
                    ))}
                </select>
              </div>

              {DAYS.map((day) => {
                // After a validation failure, the submitted values win over
                // the stored config (guide 09: preserve the user's input).
                let submittedEnabled = formValues?.[`${day.key}_enabled`] === '1'
                let rule = formValues ? undefined : rules[day.key]
                let hasRule = formValues ? submittedEnabled : !!rule
                let startMin = formValues
                  ? Number(formValues[`${day.key}_start`])
                  : rule
                    ? rule[0]
                    : 480
                let endMin = formValues
                  ? Number(formValues[`${day.key}_end`])
                  : rule
                    ? rule[1]
                    : 1020
                if (!Number.isFinite(startMin)) startMin = 480
                if (!Number.isFinite(endMin)) endMin = 1020
                let startError = fieldErrors?.[`${day.key}_start`]
                let endError = fieldErrors?.[`${day.key}_end`]
                let rowError = startError ?? endError
                let errorId = `cfg-${day.key}-error`
                return (
                  <div key={day.key} mix={dayRowStyle}>
                    <input
                      type="checkbox"
                      id={`cfg-${day.key}`}
                      name={`${day.key}_enabled`}
                      value="1"
                      checked={hasRule}
                      mix={dayCheckboxStyle}
                    />
                    <label
                      for={`cfg-${day.key}`}
                      mix={css({ width: '100px', fontSize: theme.fontSize.sm, cursor: 'pointer' })}
                    >
                      {day.label}
                    </label>
                    <select
                      id={`cfg-${day.key}-start`}
                      name={`${day.key}_start`}
                      aria-invalid={rowError ? true : undefined}
                      aria-describedby={rowError ? errorId : undefined}
                      mix={timeSelectStyle}
                    >
                      {TIME_OPTIONS.map((min) => (
                        <option key={min} value={min} selected={min === startMin}>
                          {fmt(min)}
                        </option>
                      ))}
                    </select>
                    <span
                      mix={css({ fontSize: theme.fontSize.sm, color: theme.colors.text.muted })}
                    >
                      –
                    </span>
                    <select
                      id={`cfg-${day.key}-end`}
                      name={`${day.key}_end`}
                      aria-invalid={rowError ? true : undefined}
                      aria-describedby={rowError ? errorId : undefined}
                      mix={timeSelectStyle}
                    >
                      {TIME_END_OPTIONS.map((min) => (
                        <option key={min} value={min} selected={min === endMin}>
                          {fmt(min)}
                        </option>
                      ))}
                    </select>
                    {rowError ? (
                      <span id={errorId} role="alert" mix={inlineErrorStyle}>
                        {rowError}
                      </span>
                    ) : null}
                  </div>
                )
              })}

              <div mix={table.actions}>
                <PendingSubmitButton>Speichern</PendingSubmitButton>
                <a
                  href={routes.verwaltung.offerings.index.href()}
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
