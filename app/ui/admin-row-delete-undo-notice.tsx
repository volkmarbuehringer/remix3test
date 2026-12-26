import type { Handle } from 'remix/component'
import { css } from 'remix/component'

import { theme } from './theme/theme.ts'
import { RestfulForm } from './restful-form.tsx'
import { GridStateHiddenInputs } from './grid-state-hidden.tsx'
import { getSelfFrameTarget, inPlaceFrameFormAttrs } from '../utils/frame-target.ts'
import type { GridState } from '../utils/grid-state.ts'

interface AdminRowDeleteUndoNoticeProps {
  id: number
  message: string
  restoreHref: string
  timeoutMs: number
  gridState: GridState
  columnCount: number
}

/**
 * Server-rendered inline undo notice row shared by the admin/verwaltung grids.
 * The client entry only owns its countdown/focus behavior; the restore form is
 * already in the HTML, so undo also works without JavaScript until the next
 * navigation.
 */
export function AdminRowDeleteUndoNotice(handle: Handle<AdminRowDeleteUndoNoticeProps>) {
  return () => {
    let { id, message, restoreHref, timeoutMs, gridState, columnCount } = handle.props
    return (
      <tr data-undo-notice="" data-undo-id={String(id)} data-undo-timeout={String(timeoutMs)}>
        <td colSpan={columnCount} mix={undoNoticeCellStyle}>
          <div mix={undoNoticeContentStyle}>
            <span role="status" mix={undoNoticeTextStyle}>
              {message}
            </span>
            <RestfulForm
              method="POST"
              action={restoreHref}
              data-undo-restore={String(id)}
              data-rmx-target={getSelfFrameTarget()}
              {...inPlaceFrameFormAttrs}
              mix={undoNoticeFormStyle}
            >
              <GridStateHiddenInputs state={gridState} />
              <button type="submit" data-undo-action="" mix={undoNoticeButtonStyle}>
                Rückgängig
              </button>
            </RestfulForm>
          </div>
          <span aria-hidden="true" data-undo-progress="" mix={undoProgressStyle} />
        </td>
      </tr>
    )
  }
}

const undoNoticeCellStyle = css({
  padding: `${theme.space.sm} ${theme.space.md}`,
  backgroundColor: theme.surface.lvl1,
  borderBottom: `1px solid ${theme.colors.border.subtle}`,
  color: theme.colors.text.secondary,
  fontSize: theme.fontSize.sm,
  lineHeight: theme.lineHeight.normal,
  whiteSpace: 'normal',
  textAlign: 'left',
})

const undoNoticeContentStyle = css({
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: theme.space.sm,
})

const undoNoticeTextStyle = css({
  color: theme.colors.text.secondary,
})

const undoNoticeFormStyle = css({
  display: 'inline-flex',
  margin: 0,
  padding: 0,
})

const undoNoticeButtonStyle = css({
  font: 'inherit',
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.link,
  background: 'none',
  border: 'none',
  padding: `${theme.space.xs} ${theme.space.sm}`,
  cursor: 'pointer',
  textDecoration: 'underline',
  '&:focus-visible': {
    outline: `2px solid ${theme.colors.focus.ring}`,
    outlineOffset: '2px',
  },
})

const undoProgressStyle = css({
  display: 'block',
  height: '2px',
  marginTop: theme.space.xs,
  backgroundColor: theme.colors.focus.ring,
  transformOrigin: 'left center',
})
