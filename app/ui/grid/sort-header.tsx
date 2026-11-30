import type { Handle, MixValue, RemixNode } from 'remix/component'

import { table } from '../mixins/admin-table.ts'
import { sortArrow, sortRule } from '../mixins/admin-urls.ts'

export interface SortHeaderProps {
  /** Sortable column key used by `aria-sort` and the arrow state. */
  field: string
  label: RemixNode
  /** Href that selects this column and resets the offset (page builds it). */
  href: string
  /** The grid's currently active sort column. */
  activeField: string
  direction: 'asc' | 'desc'
  /** Native tooltip, e.g. "Nach Name sortieren". */
  title?: string | undefined
  /** Hide the arrow glyph from assistive tech (aria-sort already conveys it). */
  arrowHidden?: boolean | undefined
  frameTarget?: string | undefined
  /** Extra mix on the `<th>` (alignment, width, header text hiding). */
  mix?: MixValue<HTMLElement> | undefined
}

/**
 * One sortable grid header. Owns the `<th>`, `aria-sort`, the sort link, the
 * arrow, and the frame target so a page cannot forget the accessibility state.
 *
 * The page still builds `href` because the surrounding state differs (status,
 * period, owner filter); the primitive owns only the header contract. This is
 * the deliberately smaller alternative to a config-driven grid: pages keep
 * their columns and cells, while the repeated header markup has one owner.
 */
export function SortHeader(handle: Handle<SortHeaderProps>) {
  return () => {
    let { field, label, href, activeField, direction, title, arrowHidden, frameTarget, mix } =
      handle.props
    let active = field === activeField

    return (
      <th
        scope="col"
        mix={[table.thSortable, mix]}
        aria-sort={sortRule(field, activeField, direction)}
      >
        <a
          href={href}
          data-rmx-target={frameTarget}
          mix={table.sortLink}
          {...(title ? { title } : {})}
        >
          {label}
          <span
            aria-hidden={arrowHidden ? 'true' : undefined}
            mix={active ? table.sortArrowActive : table.sortArrow}
          >
            {sortArrow(field, activeField, direction)}
          </span>
        </a>
      </th>
    )
  }
}
