import * as autocomplete from '@remix-run/ui/autocomplete'
import { clientEntry, ref, type Handle } from 'remix/component'

import {
  autocompleteListStyle,
  autocompleteOptionStyle,
  autocompletePopoverStyle,
} from './autocomplete-popup-styles.ts'
import { table } from './mixins/admin-table.ts'

interface FilterAutocompleteProps {
  /** Server-rendered filter value; the input stays a normal GET-form field. */
  defaultValue?: string | undefined
  placeholder?: string | undefined
  ariaLabel?: string | undefined
  type?: 'text' | 'search' | undefined
  autoComplete?: string | undefined
  enterKeyHint?: 'search' | 'enter' | 'done' | 'go' | 'next' | 'previous' | 'send' | undefined
  suggestions?: string[] | undefined
}

/** Keep the popup compact; the page already caps its server-side suggestion list. */
const SUGGESTION_LIMIT = 20

/**
 * GET filter field with local autocomplete suggestions.
 *
 * This is deliberately not a combobox contract: the input's own value is the
 * submitted `filter` and free text stays valid. Selecting a suggestion only
 * fills that field and submits the surrounding GET form once, so the page's
 * existing frame navigation/filter behavior is unchanged. Without JavaScript
 * the input renders as a plain `name="filter"` field inside the form.
 */
export const FilterAutocomplete = clientEntry(
  import.meta.url + '#FilterAutocomplete',
  function FilterAutocomplete(handle: Handle<FilterAutocompleteProps>) {
    let query = ''
    let inputEl: HTMLInputElement | undefined

    return () => {
      let {
        defaultValue = '',
        placeholder,
        ariaLabel,
        type = 'text',
        autoComplete,
        enterKeyHint,
        suggestions = [],
      } = handle.props
      let normalizedQuery = query.trim().toLocaleLowerCase('de-DE')
      let matches = suggestions
        .filter(
          (suggestion) =>
            normalizedQuery === '' ||
            suggestion.toLocaleLowerCase('de-DE').includes(normalizedQuery),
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
            // Only an explicit option pick submits. Typing keeps the normal
            // form contract (Enter submits whatever is in the field).
            if (reason !== 'option-select') return
            query = ''
            void handle.update()
            inputEl?.form?.requestSubmit()
          }}
        >
          <input
            type={type}
            // The DOM typing requires `list` for a text/search input that may
            // become a combobox; autocomplete.input() supplies the role, not a
            // datalist, so the attribute stays absent at runtime.
            list={undefined}
            name="filter"
            placeholder={placeholder}
            aria-label={ariaLabel}
            autoComplete={autoComplete}
            enterKeyHint={enterKeyHint}
            mix={[
              table.filterInput,
              autocomplete.input(),
              // Keep the element handle for the post-select submit.
              ref((node: HTMLInputElement) => {
                inputEl = node
              }),
            ]}
          />
          <autocomplete.Portal>
            <autocomplete.PopoverContext>
              <div mix={[autocompletePopoverStyle, autocomplete.popover()]}>
                <div
                  aria-label="Filtervorschläge"
                  mix={[autocompleteListStyle, autocomplete.list()]}
                >
                  {matches.map((suggestion) => (
                    <div
                      key={suggestion}
                      mix={[autocompleteOptionStyle, autocomplete.option({ value: suggestion })]}
                    >
                      {suggestion}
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
