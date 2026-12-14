import * as autocomplete from '@remix-run/ui/autocomplete'
import { clientEntry, css, type Handle } from 'remix/component'

import { input } from './mixins/input.ts'
import { theme } from './theme/theme.ts'

interface AppointmentTitleAutocompleteProps {
  id: string
  name: string
  suggestions?: string[] | undefined
  defaultValue?: string | undefined
  placeholder?: string | undefined
  required?: boolean | undefined
  ariaInvalid?: boolean | undefined
  ariaDescribedBy?: string | undefined
  /** Apply the wizard's iOS-safe 16px/44px phone sizing. */
  touch?: boolean | undefined
}

/** Keep the popup short; the data query already returns recent distinct titles. */
const SUGGESTION_LIMIT = 12

const popoverStyle = css({
  minWidth: '240px',
  maxWidth: '420px',
  maxHeight: '260px',
  overflowY: 'auto',
  padding: theme.space.xs,
  background: theme.surface.lvl1,
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.md,
  boxShadow: theme.shadow.md,
  zIndex: 30,
})

const listStyle = css({
  margin: 0,
  padding: 0,
})

const optionStyle = css({
  padding: `${theme.space.xs} ${theme.space.sm}`,
  borderRadius: theme.radius.sm,
  fontSize: theme.fontSize.sm,
  color: theme.colors.text.primary,
  cursor: 'pointer',
  '&[data-highlighted="true"]': {
    background: theme.colors.action.primary.background,
    color: theme.colors.action.primary.foreground,
  },
})

// iOS Safari zooms focused text fields whose font size is below 16px. Mirror
// the appointments wizard's phone sizing when the field is used there.
const touchInputStyle = css({
  '@media (max-width: 768px)': {
    minHeight: '44px',
    fontSize: '16px',
  },
})

/**
 * Title field for the admin appointment form and the `/appointments/new`
 * wizard. The vendor autocomplete owns the combobox/popup protocol; this entry
 * supplies the app's input styles and filters the server-provided distinct
 * titles. Free text stays valid: the input's own value is what the form
 * submits.
 */
export const AppointmentTitleAutocomplete = clientEntry(
  import.meta.url + '#AppointmentTitleAutocomplete',
  function AppointmentTitleAutocomplete(handle: Handle<AppointmentTitleAutocompleteProps>) {
    let query = ''

    return () => {
      let {
        id,
        name,
        suggestions = [],
        defaultValue = '',
        placeholder,
        required,
        ariaInvalid,
        ariaDescribedBy,
        touch,
      } = handle.props
      let normalizedQuery = query.trim().toLocaleLowerCase('de-DE')
      let matches = suggestions
        .filter(
          (title) =>
            normalizedQuery === '' || title.toLocaleLowerCase('de-DE').includes(normalizedQuery),
        )
        .slice(0, SUGGESTION_LIMIT)

      return (
        <autocomplete.Context
          defaultValue={defaultValue}
          announcement={normalizedQuery !== '' && matches.length === 0 ? 'Keine Vorschläge.' : ''}
          autoHighlight
          openOnInputClick
          onQueryChange={(nextQuery) => {
            query = nextQuery
            void handle.update()
          }}
          onValueChange={(_value, reason) => {
            // A committed option or a clear ends the current filter token; the
            // next open should offer the full list again.
            if (reason !== 'option-select' && reason !== 'clear') return
            query = ''
            void handle.update()
          }}
        >
          <input
            id={id}
            name={name}
            placeholder={placeholder}
            required={required}
            aria-invalid={ariaInvalid ? 'true' : undefined}
            aria-describedby={ariaDescribedBy}
            mix={[
              input.base,
              input.focus,
              ...(touch ? [touchInputStyle] : []),
              ...(ariaInvalid ? [input.error] : []),
              autocomplete.input(),
            ]}
          />
          <autocomplete.Portal>
            <autocomplete.PopoverContext>
              <div mix={[popoverStyle, autocomplete.popover()]}>
                <div aria-label="Terminvorschläge" mix={[listStyle, autocomplete.list()]}>
                  {matches.map((title) => (
                    <div key={title} mix={[optionStyle, autocomplete.option({ value: title })]}>
                      {title}
                    </div>
                  ))}
                </div>
              </div>
            </autocomplete.PopoverContext>
          </autocomplete.Portal>
        </autocomplete.Context>
      )
    }
  },
)
