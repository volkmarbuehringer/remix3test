import type { Handle } from 'remix/component'
import { css } from 'remix/component'
import { panelEntrance } from './mixins/panel-entrance.ts'
import { theme } from '../ui/theme/theme.ts'
import button, { buttonLink } from '../ui/theme/button.ts'
import { routes } from '../routes.ts'
import { getSelfFrameTarget } from '../utils/frame-target.ts'
import { input } from './mixins/input.ts'
import { table } from './mixins/admin-table.ts'
import { RestfulForm } from './restful-form.tsx'
import { FormErrorFocus } from './form-error-focus.browser.tsx'
import { GridStateHiddenInputs } from './grid-state-hidden.tsx'
import { mondayOfWeek } from '../data/offering-configs.ts'
import { isoWeeksInYear } from '../utils/date-utils.ts'

interface AdminOfferingsWeekPageProps {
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

function weekDateRange(year: number, week: number): string {
  let monday = new Date(mondayOfWeek(year, week))
  let sunday = new Date(monday.getTime() + 6 * 86_400_000)
  let opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }
  return `${monday.toLocaleDateString('de-DE', opts)} – ${sunday.toLocaleDateString('de-DE', opts)}`
}

// ── Styles (unique to this week-add panel) ──

const noteStyle = css({
  fontSize: theme.fontSize.sm,
  color: theme.colors.text.secondary,
  marginBottom: theme.space.md,
  lineHeight: '1.4',
})

const inlineErrorStyle = css({
  fontSize: theme.fontSize.xs,
  color: theme.colors.action.danger.background,
})

export function AdminOfferingsWeekPage(handle: Handle<AdminOfferingsWeekPageProps>) {
  return () => {
    let { offset, sort, order, filter, period, status, formValues, fieldErrors, formError } =
      handle.props
    let years = Array.from({ length: 5 }, (_, i) => 2026 + i)
    let selectedYear = Number(formValues?.year ?? years[0])
    let selectedWeek = Number(formValues?.week ?? 0)
    let yearError = fieldErrors?.year
    let weekError = fieldErrors?.week

    return (
      <div mix={panelEntrance}>
        <RestfulForm
          method="POST"
          action={routes.verwaltung.offerings.weekGenerate.href()}
          data-rmx-target={getSelfFrameTarget()}
        >
          <GridStateHiddenInputs state={{ offset, sort, order, filter, period, status }} />
          <FormErrorFocus />
          <div mix={table.panel}>
            <div mix={table.panelHeader}>
              <span mix={table.panelTitle}>Woche hinzufügen</span>
            </div>

            <div mix={table.panelBody}>
              {formError ? (
                <p role="alert" tabIndex={-1} data-form-error mix={table.errorBanner}>
                  {formError}
                </p>
              ) : null}
              <div mix={noteStyle}>
                Erzeugt Angebote für alle Ressourcen mit Konfiguration. Feiertage werden automatisch
                übersprungen. Ohne Konfigurationen?{' '}
                <a
                  href={routes.verwaltung.offeringConfigs.index.href()}
                  data-rmx-target={getSelfFrameTarget()}
                  mix={css({
                    color: theme.colors.action.primary.background,
                    textDecoration: 'underline',
                    '&:hover': { color: theme.colors.text.primary },
                  })}
                >
                  Konfigurationen einrichten
                </a>
                .
              </div>

              {/* Year */}
              <div mix={table.fieldGroup}>
                <label mix={table.label} for="aw-year">
                  Jahr
                </label>
                <select
                  id="aw-year"
                  name="year"
                  required
                  aria-invalid={yearError ? true : undefined}
                  aria-describedby={yearError ? 'aw-year-error' : undefined}
                  mix={[input.base, input.focus, table.select]}
                >
                  {years.map((y) => (
                    <option key={y} value={y} selected={y === selectedYear}>
                      {y}
                    </option>
                  ))}
                </select>
                {yearError ? (
                  <span id="aw-year-error" role="alert" mix={inlineErrorStyle}>
                    {yearError}
                  </span>
                ) : null}
              </div>

              {/* Week */}
              <div mix={table.fieldGroup}>
                <label mix={table.label} for="aw-week">
                  Woche
                </label>
                <select
                  id="aw-week"
                  name="week"
                  required
                  aria-invalid={weekError ? true : undefined}
                  aria-describedby={weekError ? 'aw-week-error' : undefined}
                  mix={[input.base, input.focus, table.select]}
                >
                  <option value="" disabled selected={!selectedWeek}>
                    Woche auswählen...
                  </option>
                  {years.map((y) => {
                    let max = isoWeeksInYear(y)
                    return Array.from({ length: max }, (_, i) => {
                      let w = i + 1
                      return (
                        <option
                          key={`${y}-${w}`}
                          value={w}
                          data-year={y}
                          selected={w === selectedWeek && y === selectedYear}
                        >
                          KW {w} — {weekDateRange(y, w)}
                        </option>
                      )
                    })
                  })}
                </select>
                {weekError ? (
                  <span id="aw-week-error" role="alert" mix={inlineErrorStyle}>
                    {weekError}
                  </span>
                ) : null}
              </div>

              <div mix={table.actions}>
                <button type="submit" mix={[button({ tone: 'primary' }), table.spacer]}>
                  Erstellen
                </button>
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
