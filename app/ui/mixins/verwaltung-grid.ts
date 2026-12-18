import { css } from 'remix/component'
import { theme } from '../theme/theme.ts'

import { dataGridFill, dataGridWrap } from './data-grid.ts'
import { media } from '../theme/breakpoints.ts'

/**
 * The Verwaltung data grids (Termine/Angebote/Ressourcen/
 * Angebotskonfigurationen) share the generic bounded-grid fill chain: the shell
 * is height-constrained and only the row region scrolls, so the toolbar and
 * pagination stay pinned. The definitions live in `data-grid.ts`; these aliases
 * keep the Verwaltung-specific names and add the desktop density override.
 */
export { dataGridFill as verwaltungGridFill, dataGridWrap as verwaltungGridWrap }

/**
 * Tighter row/header padding so 15 rows fit. Desktop only: below 769px the
 * grids switch to the stacked-card layout and keep their own spacing.
 *
 * `!important` is deliberate — the nested `& thead th`/`& tbody td` rules
 * out-specify the single-class cell mixins in the shared `rmx` layer, and the
 * boost is the deterministic guard against future vendor rule changes (the
 * same escape hatch as `table.mobileCards`). See learned
 * `remix3-css-and-layout/css-overrides-and-resets.md`.
 */
export const verwaltungGridDensity = css({
  [media.higher.md]: {
    '& thead th': {
      position: 'sticky',
      top: 0,
      zIndex: 1,
      padding: `${theme.space.xs} ${theme.space.md} !important`,
    },
    '& tbody td': { padding: `${theme.space.xs} ${theme.space.md} !important` },
  },
})
