import type { Handle, MixValue, RemixNode } from 'remix/component'

import { table } from '../mixins/admin-table.ts'

interface GridColumn {
  /** Width and any col-specific mix (e.g. `table.floatingActionsCol`). */
  mix?: MixValue<HTMLTableColElement> | undefined
  /** Drop this column while an edit/create panel is open. */
  hiddenWhenPanel?: boolean | undefined
}

export interface GridTableProps {
  /** Screen-reader caption; rendered visually hidden. */
  caption: string
  columns: GridColumn[]
  /** Contents of the single header row (usually `SortHeader`s and `<th>`s). */
  head: RemixNode
  /** Body rows. */
  children: RemixNode
  hasPanel?: boolean | undefined
  /** Extra mix on the table (e.g. the focused-panel min-width). */
  mix?: MixValue<HTMLTableElement> | undefined
}

/**
 * The shared table skeleton: `<caption>`, `<colgroup>`, `<thead><tr>` and
 * `<tbody>`. Pages pass their finished header cells and body rows, so column
 * sets, cell renderers and row actions stay page-owned.
 *
 * `hiddenWhenPanel` is the only structural rule here: the focused grid drops
 * columns the open panel already repeats (ID, timestamps). Keeping it in one
 * place stops a page from hiding a `<th>` without hiding its `<col>` (which
 * shifted the remaining widths).
 */
export function GridTable(handle: Handle<GridTableProps>) {
  return () => {
    let { caption, columns, head, children, hasPanel = false, mix } = handle.props

    return (
      <table mix={[table.table, mix]}>
        <caption mix={table.srOnly}>{caption}</caption>
        <colgroup>
          {columns.map((column, index) =>
            column.hiddenWhenPanel && hasPanel ? null : <col key={index} mix={column.mix} />,
          )}
        </colgroup>
        <thead>
          <tr>{head}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    )
  }
}
