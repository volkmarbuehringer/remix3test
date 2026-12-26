import * as autocomplete from '@remix-run/ui/autocomplete'
import { clientEntry, css, type Handle } from 'remix/component'

import {
  autocompleteListStyle,
  autocompleteOptionStyle,
  autocompletePopoverStyle,
} from './autocomplete-popup-styles.ts'
import { input } from './mixins/input.ts'
import { theme } from './theme/theme.ts'
import { media } from './theme/breakpoints.ts'

interface AppointmentTitleAutocompleteProps {
  id: string
  name: string
  suggestions?: string[] | undefined
  defaultValue?: string | undefined
  placeholder?: string | undefined
  required?: boolean | undefined
  maxLength?: number | undefined
  ariaInvalid?: boolean | undefined
  ariaDescribedBy?: string | undefined
  /** Apply the wizard's iOS-safe 16px/44px phone sizing. */
  touch?: boolean | undefined
}

/** Keep the popup short; the data query already returns recent distinct titles. */
const SUGGESTION_LIMIT = 12

// iOS Safari zooms focused text fields whose font size is below 16px. Mirror
// the appointments wizard's phone sizing when the field is used there.
const touchInputStyle = css({
  [media.lower.md]: {
    minHeight: '44px',
    fontSize: theme.fontSize.lg,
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
    let value = ''
    /** Previous server-rendered title; changes across frame reloads. */
    let lastDefaultValue: string | undefined

    return () => {
      let {
        id,
        name,
        suggestions = [],
        defaultValue = '',
        placeholder,
        required,
        maxLength,
        ariaInvalid,
        ariaDescribedBy,
        touch,
      } = handle.props
      // A client entry can survive an in-place frame reload while receiving a
      // new server defaultValue (e.g. a validation re-render preserving the
      // submitted title). Keep the autocomplete controlled and resync it from
      // the fresh props so an uncontrolled Context cannot restore its stale
      // selection over the server-rendered input (guide 07 §"Name and reload
      // frames").
      if (lastDefaultValue === undefined || defaultValue !== lastDefaultValue) {
        value = defaultValue
        query = ''
      }
      lastDefaultValue = defaultValue
      let normalizedQuery = query.trim().toLocaleLowerCase('de-DE')
      let matches = suggestions
        .filter(
          (title) =>
            normalizedQuery === '' || title.toLocaleLowerCase('de-DE').includes(normalizedQuery),
        )
        .slice(0, SUGGESTION_LIMIT)

      return (
        <autocomplete.Context
          value={value}
          announcement={normalizedQuery !== '' && matches.length === 0 ? 'Keine Vorschläge.' : ''}
          autoHighlight
          openOnInputClick
          onQueryChange={(nextQuery) => {
            query = nextQuery
            void handle.update()
          }}
          onValueChange={(nextValue, reason) => {
            value = nextValue
            // A committed option or a clear ends the current filter token; the
            // next open should offer the full list again.
            if (reason === 'option-select' || reason === 'clear') query = ''
            void handle.update()
          }}
        >
          <input
            id={id}
            name={name}
            placeholder={placeholder}
            required={required}
            maxLength={maxLength}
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
              <div mix={[autocompletePopoverStyle, autocomplete.popover()]}>
                <div
                  aria-label="Terminvorschläge"
                  mix={[autocompleteListStyle, autocomplete.list()]}
                >
                  {matches.map((title) => (
                    <div
                      key={title}
                      mix={[autocompleteOptionStyle, autocomplete.option({ value: title })]}
                    >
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
