import type { Handle, RemixNode } from 'remix/component'

import { FilterAutocomplete } from '../filter-autocomplete.browser.tsx'
import { table } from '../mixins/admin-table.ts'
import { Glyph } from '../theme/glyph/glyph.tsx'

interface GridFilterBarProps {
  action: string
  /** Accessible name for the `<form role="search">`. */
  ariaLabel: string
  frameTarget?: string | undefined
  history?: 'replace' | undefined
  /** Additional form attributes such as `data-resources-filter`. */
  formAttrs?: Record<string, string | boolean | undefined> | undefined
  /** Hidden state inputs (sort/order/status/period). Empty values are omitted. */
  hidden?: Record<string, string | undefined> | undefined
  /** Defaults to `filter`; set false for a bar without a text search. */
  showFilter?: boolean | undefined
  filterValue?: string | undefined
  filterType?: 'text' | 'search' | undefined
  filterPlaceholder?: string | undefined
  filterAriaLabel?: string | undefined
  filterAutoComplete?: string | undefined
  filterEnterKeyHint?: 'search' | 'enter' | 'done' | 'go' | 'next' | 'previous' | 'send' | undefined
  /** When present, the filter field offers these local suggestions. */
  filterSuggestions?: string[] | undefined
  /** When set, render the "Zurücksetzen" link. */
  resetHref?: string | undefined
  resetLabel?: string | undefined
  /** Chips/selects rendered before the search input. */
  leading?: RemixNode
  /** Actions after the clear link (usually spacer + create link). */
  trailing?: RemixNode
}

/**
 * The shared GET filter bar: form/ARIA wiring, hidden state, search input,
 * Suchen button and the clear link. Pages keep their own chips/selects
 * (`leading`) and primary action (`trailing`), which is where the grids really
 * differ.
 */
export function GridFilterBar(handle: Handle<GridFilterBarProps>) {
  return () => {
    let {
      action,
      ariaLabel,
      frameTarget,
      history,
      formAttrs,
      hidden = {},
      showFilter = true,
      filterValue = '',
      filterType = 'text',
      filterPlaceholder,
      filterAriaLabel,
      filterAutoComplete,
      filterEnterKeyHint,
      filterSuggestions,
      resetHref,
      resetLabel = 'Zurücksetzen',
      leading,
      trailing,
    } = handle.props

    return (
      <form
        method="GET"
        action={action}
        role="search"
        aria-label={ariaLabel}
        data-rmx-target={frameTarget}
        data-rmx-history={history}
        mix={table.filterBar}
        {...formAttrs}
      >
        {leading}
        {Object.entries(hidden).map(([name, value]) =>
          value ? <input key={name} type="hidden" name={name} value={value} /> : null,
        )}
        {showFilter ? (
          <>
            {filterSuggestions !== undefined ? (
              <FilterAutocomplete
                defaultValue={filterValue}
                placeholder={filterPlaceholder}
                ariaLabel={filterAriaLabel}
                type={filterType}
                autoComplete={filterAutoComplete}
                enterKeyHint={filterEnterKeyHint}
                suggestions={filterSuggestions}
              />
            ) : filterType === 'search' ? (
              <input
                type="search"
                name="filter"
                placeholder={filterPlaceholder}
                defaultValue={filterValue}
                aria-label={filterAriaLabel}
                autoComplete={filterAutoComplete}
                enterKeyHint={filterEnterKeyHint}
                mix={table.filterInput}
              />
            ) : (
              <input
                type="text"
                name="filter"
                placeholder={filterPlaceholder}
                defaultValue={filterValue}
                aria-label={filterAriaLabel}
                autoComplete={filterAutoComplete}
                enterKeyHint={filterEnterKeyHint}
                mix={table.filterInput}
              />
            )}
            <button type="submit" mix={table.searchBtn}>
              <Glyph name="search" width={14} height={14} /> Suchen
            </button>
            {resetHref ? (
              <a href={resetHref} data-rmx-target={frameTarget} mix={table.clearLink}>
                {resetLabel}
              </a>
            ) : null}
          </>
        ) : null}
        {trailing}
      </form>
    )
  }
}
