import { css } from 'remix/component'
import { theme } from '../../ui/theme/theme.ts'
import { media } from '../theme/breakpoints.ts'

const surface = theme.surface as Record<string, string>

/** Breakpoint where the `floating*` row actions overlay the row. Single source
 *  for every rule in this mixin so the reveal and the fallback cannot drift. */
const floatingActionsMedia = media.hoverHigher.xxl

export const table = {
  page: css({ maxWidth: '1000px' }),
  /**
   * Page wrapper for the two-column edit/create view. Unlike `page` it does not
   * cap the width: with a 380px panel the grid column would otherwise fall below
   * `table`'s fixed min-width and scroll horizontally, hiding the row actions.
   */
  pageWide: css({ maxWidth: 'none' }),
  title: css({
    margin: 0,
    fontSize: theme.fontSize.xl,
    lineHeight: theme.lineHeight.tight,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.text.primary,
  }),

  filterBar: css({
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.space.sm,
    marginBottom: theme.space.sm,
  }),
  filterInput: css({
    flex: '1',
    maxWidth: '300px',
    padding: `${theme.space.xs} ${theme.space.sm}`,
    fontSize: theme.fontSize.sm,
    border: `1px solid ${theme.colors.border.control}`,
    borderRadius: theme.radius.md,
    background: theme.surface.lvl0,
    color: theme.colors.text.primary,
    outline: 'none',
    '&:focus': {
      borderColor: theme.colors.focus.ring,
      boxShadow: `0 0 0 2px ${theme.colors.focus.ring}`,
    },
    '&::placeholder': { color: theme.colors.text.muted },
  }),
  /**
   * Select for the inline filter bar. Unlike `select` — the full-width control
   * used in stacked form panels — this sizes to its content, so year/month/user
   * sit in one wrapped row instead of stacking into one line each.
   */
  filterSelect: css({
    flex: '0 0 auto',
    width: 'auto',
    maxWidth: '220px',
    padding: `${theme.space.xs} ${theme.space.sm}`,
    fontSize: theme.fontSize.sm,
    border: `1px solid ${theme.colors.border.control}`,
    borderRadius: theme.radius.md,
    background: theme.surface.lvl0,
    color: theme.colors.text.primary,
    outline: 'none',
    '&:focus': {
      borderColor: theme.colors.focus.ring,
      boxShadow: `0 0 0 2px ${theme.colors.focus.ring}`,
    },
  }),
  searchBtn: css({
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: theme.control.height.sm,
    padding: `0 ${theme.space.md}`,
    background: theme.colors.action.primary.background,
    color: theme.colors.action.primary.foreground,
    border: 'none',
    borderRadius: theme.radius.md,
    fontSize: theme.fontSize.sm,
    cursor: 'pointer',
    '&:hover': { opacity: 0.9 },
  }),
  clearLink: css({
    fontSize: theme.fontSize.xs,
    color: theme.colors.text.muted,
    textDecoration: 'none',
    '&:hover': { color: theme.colors.text.primary, textDecoration: 'underline' },
  }),
  filterGroup: css({
    display: 'inline-flex',
    gap: '1px',
    background: theme.colors.border.subtle,
    borderRadius: theme.radius.md,
    overflow: 'hidden',
  }),

  /** Segmented filter cluster (Zeitraum/Status chips). Wraps on narrow
   *  viewports so every chip stays reachable instead of clipping off-screen. */
  filterCluster: css({
    display: 'inline-flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    maxWidth: '100%',
  }),
  /** Small uppercase caption that distinguishes adjacent filter clusters. */
  filterClusterLabel: css({
    fontSize: theme.fontSize.xxs,
    fontWeight: theme.fontWeight.semibold,
    letterSpacing: theme.letterSpacing.meta,
    textTransform: 'uppercase',
    color: theme.colors.text.muted,
    marginRight: theme.space.xs,
    whiteSpace: 'nowrap',
  }),
  filterTab: css({
    display: 'inline-flex',
    alignItems: 'center',
    padding: `${theme.space.xs} ${theme.space.sm}`,
    fontSize: theme.fontSize.xs,
    color: theme.colors.text.secondary,
    background: theme.surface.lvl1,
    textDecoration: 'none',
    whiteSpace: 'nowrap',
    '&:hover': { background: theme.surface.lvl3, color: theme.colors.text.primary },
  }),
  filterTabActive: css({
    background: theme.colors.action.primary.background,
    color: theme.colors.action.primary.foreground,
    '&:hover': { background: theme.colors.action.primary.background, opacity: 0.9 },
  }),
  disabledRow: css({
    opacity: 0.5,
  }),
  statusBadge: css({
    display: 'inline-block',
    padding: `2px ${theme.space.sm}`,
    borderRadius: theme.radius.full,
    fontSize: theme.fontSize.xs,
    fontWeight: theme.fontWeight.semibold,
    textTransform: 'capitalize',
  }),
  statusBadgeActive: css({
    background: theme.colors.action.primary.background,
    color: theme.colors.action.primary.foreground,
  }),
  statusBadgeDisabled: css({
    background: theme.colors.action.danger.background,
    color: theme.colors.action.danger.foreground,
  }),

  wrap: css({
    marginBottom: theme.space.sm,
    background: surface.lvl1,
    borderRadius: theme.radius.lg,
    border: `1px solid ${theme.colors.border.default}`,
    overflowX: 'auto',
  }),
  table: css({
    width: '100%',
    // Floor for the fixed layout. table.wrap sets overflowX: auto, but a
    // width:100% fixed table never exceeds the wrap, so on phones and in the
    // 1fr column beside the edit panel every column was shredded to a few
    // characters instead of scrolling full-width columns into view. Keep this in
    // sync with the widest colgroup; pages that switch to a stacked card layout
    // on phones (e.g. appointments-new) must reset it in their override.
    minWidth: '840px',
    tableLayout: 'fixed',
    borderCollapse: 'collapse',
    fontSize: theme.fontSize.sm,
  }),
  th: css({
    textAlign: 'left',
    padding: `${theme.space.sm} ${theme.space.md}`,
    background: surface.lvl2,
    borderBottom: `1px solid ${theme.colors.border.default}`,
    whiteSpace: 'nowrap',
    fontWeight: theme.fontWeight.semibold,
    fontSize: theme.fontSize.xs,
    textTransform: 'uppercase',
    letterSpacing: theme.letterSpacing.meta,
    color: theme.colors.text.secondary,
  }),
  thSortable: css({
    textAlign: 'left',
    padding: `${theme.space.sm} ${theme.space.md}`,
    background: surface.lvl2,
    borderBottom: `1px solid ${theme.colors.border.default}`,
    whiteSpace: 'nowrap',
  }),
  sortLink: css({
    color: theme.colors.text.secondary,
    textDecoration: 'none',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    fontWeight: theme.fontWeight.semibold,
    fontSize: theme.fontSize.xs,
    textTransform: 'uppercase',
    letterSpacing: theme.letterSpacing.meta,
    '&:hover': { color: theme.colors.text.primary },
  }),
  sortArrow: css({
    display: 'inline-block',
    fontSize: theme.fontSize.xxs,
    lineHeight: theme.lineHeight.none,
    color: theme.colors.text.muted,
  }),
  sortArrowActive: css({
    display: 'inline-block',
    fontSize: theme.fontSize.sm,
    lineHeight: theme.lineHeight.none,
    color: theme.colors.brand.accent,
    fontWeight: theme.fontWeight.bold,
  }),
  /** `<abbr>` inside a sort header: browsers underline it by default, but the
   *  header label is already a link and the dotted underline reads as a second
   *  affordance. The `title` tooltip is the actual hint. */
  sortAbbr: css({
    textDecoration: 'none',
  }),
  td: css({
    padding: `${theme.space.sm} ${theme.space.md}`,
    borderBottom: `1px solid ${theme.colors.border.subtle}`,
    color: theme.colors.text.primary,
    verticalAlign: 'middle',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  }),
  actionCell: css({
    padding: `${theme.space.sm} ${theme.space.md}`,
    borderBottom: `1px solid ${theme.colors.border.subtle}`,
    whiteSpace: 'nowrap',
    textAlign: 'right',
  }),
  btnGroup: css({
    display: 'inline-flex',
    alignItems: 'stretch',
  }),
  editBtn: css({
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.space.xs,
    minWidth: '28px',
    minHeight: '28px',
    background: surface.lvl2,
    color: theme.colors.text.secondary,
    borderTop: `1px solid ${theme.colors.border.control}`,
    borderRight: 'none',
    borderBottom: `1px solid ${theme.colors.border.control}`,
    borderLeft: `1px solid ${theme.colors.border.control}`,
    borderRadius: `${theme.radius.md} 0 0 ${theme.radius.md}`,
    fontSize: theme.fontSize.xs,
    textDecoration: 'none',
    cursor: 'pointer',
    '&:hover': { background: surface.lvl3, color: theme.colors.text.primary },
    [media.lower.md]: { minWidth: '44px', minHeight: '44px' },
  }),
  delBtn: css({
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.space.xs,
    minWidth: '28px',
    minHeight: '28px',
    background: theme.colors.action.danger.background,
    color: theme.colors.action.danger.foreground,
    border: 'none',
    borderRadius: `0 ${theme.radius.md} ${theme.radius.md} 0`,
    fontSize: theme.fontSize.xs,
    cursor: 'pointer',
    '&:hover': { opacity: 0.9 },
    [media.lower.md]: { minWidth: '44px', minHeight: '44px' },
  }),

  /**
   * Joined icon-button group for a table row (config / edit / delete). The
   * container owns the outer border, radius and shadow; each segment is a flat
   * square that draws only the divider to its right. This reads as one control
   * instead of three floating buttons and keeps the Aktionen column narrow. The
   * segments intentionally do not carry the shared `button()` mixin, so its pill
   * radius cannot win over the flat group shape (see segmented.ts for the same
   * cascade caveat on the filter chips).
   */
  actionGroup: css({
    display: 'inline-flex',
    alignItems: 'stretch',
    border: `1px solid ${theme.colors.border.control}`,
    borderRadius: theme.radius.md,
    overflow: 'hidden',
    boxShadow: theme.shadow.sm,
  }),
  actionSeg: css({
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '30px',
    height: '28px',
    padding: 0,
    background: surface.lvl2,
    color: theme.colors.text.secondary,
    border: 'none',
    borderRight: `1px solid ${theme.colors.border.control}`,
    fontSize: theme.fontSize.xs,
    cursor: 'pointer',
    textDecoration: 'none',
    '&:hover': { background: surface.lvl3, color: theme.colors.text.primary },
    '&:focus-visible': {
      position: 'relative',
      outline: `2px solid ${theme.colors.focus.ring}`,
      outlineOffset: '-2px',
      zIndex: 1,
    },
    [media.lower.md]: { minWidth: '44px', minHeight: '44px' },
  }),
  actionSegDanger: css({
    color: theme.surface.dangerText,
    borderRight: 'none',
    '&:hover': {
      background: theme.colors.action.danger.background,
      color: theme.colors.action.danger.foreground,
    },
  }),
  /** Last segment in a non-danger action group (e.g. a row menu trigger). */
  actionSegLast: css({
    borderRight: 'none',
  }),

  /**
   * Icon actions are compact in the desktop overlay, but touch devices cannot
   * reveal their `title` tooltips. The mobile card layout shows a text label in
   * each segment instead, hides the glyph, and lets the cell's action group use
   * the full row when the data-label would otherwise crowd it.
   */
  actionLabel: css({
    display: 'none',
    [media.lower.md]: {
      display: 'inline',
      fontSize: theme.fontSize.xxs,
      fontWeight: theme.fontWeight.medium,
      lineHeight: theme.lineHeight.none,
      whiteSpace: 'nowrap',
    },
  }),
  actionGlyph: css({
    [media.lower.md]: {
      display: 'none',
    },
  }),
  actionSegLabeled: css({
    [media.lower.md]: {
      // The actionSeg rule owns width/padding; these mobile overrides need a
      // boost because both rules share the single `rmx` layer and the base
      // class can still win on insertion order.
      width: 'auto !important',
      padding: `0 ${theme.space.sm} !important`,
    },
  }),
  mobileActionsCell: css({
    [media.lower.md]: {
      '&::before': { display: 'none !important' },
      '& [data-row-actions]': { marginLeft: 'auto' },
    },
  }),

  /**
   * Floating row actions — opt-in, not the default row treatment.
   *
   * Above `floatingActionsMedia` the action column shrinks to a 44px kebab
   * gutter and the hover cluster overlays the previous cell to its left.
   * Hovering the kebab reveals the icon cluster immediately beside it;
   * keyboard focus within the row reveals it too, and clicking the kebab pins
   * the same cluster open via `AdminRowActionsOverlay`. Adopt it only when the
   * grid really overflows the admin content column, the row has a handful of
   * icon actions, and everything the overlay hides is either repeated in the
   * edit panel or a disposable timestamp.
   *
   * Contract:
   * - the `<col>` composes `floatingActionsCol` (keep the page base width)
   * - the header `<th>` composes `[table.th, floatingActionsHeader]`, carries an
   *   `aria-label`, and wraps its visible label in `floatingActionsHeaderText`;
   *   a page that drops the label entirely (cards below 1200px, like lists)
   *   omits the text span
   * - every row root composes `floatingRowReveal`
   * - the actions `<td>` composes `[table.actionCell, floatingActionCell]`
   * - the cell renders a `data-row-actions-trigger` kebab with
   *   `aria-expanded="false"` and `aria-controls` pointing at the cluster id
   * - the cluster (composed with `actionGroup` and `floatingActions`) carries
   *   that id and `data-row-actions`
   * - the page mounts one `AdminRowActionsOverlay` client entry
   * - the trailing data `<td>` carries `data-floating-trailing` and the row
   *   composes `floatingTrailingFade`, so a half-covered cell fades out instead
   *   of peeking out beside the buttons
   *
   * Below the breakpoint the same markup renders in flow, so narrow/touch
   * viewports keep the visible column and hide the kebab. The `!important`
   * overrides exist because these rules are composed with `table.th` /
   * `table.actionCell` / the page col width in the single shared `rmx` layer,
   * where specificity decides first and insertion order only breaks ties
   * (same caveat as `mobileCards`).
   */
  floatingActionsCol: css({
    [floatingActionsMedia]: {
      // Reserve a real kebab gutter instead of floating the trigger over the
      // trailing data cell. The kebab-hover actions still overlay the previous
      // cell.
      width: '44px !important',
    },
  }),
  floatingActionsHeader: css({
    [floatingActionsMedia]: {
      width: '44px !important',
      padding: '0 !important',
      border: 'none !important',
      background: 'transparent !important',
    },
  }),
  floatingActionsHeaderText: css({
    [floatingActionsMedia]: {
      display: 'none',
    },
  }),
  floatingActionCell: css({
    [floatingActionsMedia]: {
      width: '44px !important',
      padding: '0 !important',
      position: 'relative',
    },
  }),
  floatingActions: css({
    [floatingActionsMedia]: {
      position: 'absolute',
      top: '50%',
      // Touch the persistent 30px kebab trigger (8px inset + 30px trigger) so
      // the pointer can move from the kebab into the revealed group without
      // crossing a gap where the group would lose :hover and disappear.
      right: 'calc(30px + 8px)',
      transform: 'translateY(-50%)',
      opacity: 0,
      pointerEvents: 'none',
      zIndex: 1,
    },
  }),
  /** Persistent kebab trigger for the hover/focus overlay above the action-column breakpoint. */
  floatingActionsTrigger: css({
    display: 'none',
    [floatingActionsMedia]: {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      position: 'absolute',
      top: '50%',
      right: theme.space.sm,
      transform: 'translateY(-50%)',
      width: '30px',
      height: '28px',
      padding: 0,
      border: `1px solid ${theme.colors.border.control}`,
      borderRadius: theme.radius.md,
      background: surface.lvl2,
      color: theme.colors.text.secondary,
      boxShadow: theme.shadow.sm,
      cursor: 'pointer',
      fontFamily: theme.fontFamily.sans,
      fontSize: theme.fontSize.md,
      lineHeight: theme.lineHeight.none,
      zIndex: 2,
      '&:hover': { background: surface.lvl3, color: theme.colors.text.primary },
      '&[aria-expanded="true"]': {
        background: surface.lvl3,
        color: theme.colors.text.primary,
      },
      '&:focus-visible': {
        outline: `2px solid ${theme.colors.focus.ring}`,
        outlineOffset: '-2px',
      },
    },
  }),
  floatingRowReveal: css({
    // Keyboard focus must reveal the cluster, but `:focus-within` also matches
    // a button a *mouse* click just focused, which pinned a stale cluster open
    // while the next row revealed its own. `:has(:focus-visible)` still
    // matches the row and any descendant focused by keyboard.
    //
    // Pointer reveal is gated on the kebab (or the overlay itself) rather than
    // the whole row. A row-wide reveal makes the overlay appear underneath a
    // cursor that is still moving toward another cell, which steals clicks
    // from the underlying row content. Keep it open while the pointer moves
    // from the kebab into the action group via the second selector.
    '&:has([data-row-actions-trigger]:hover, [data-row-actions]:hover) [data-row-actions]': {
      opacity: '1',
      pointerEvents: 'auto',
    },
    '&:has(:focus-visible) [data-row-actions]': {
      opacity: '1',
      pointerEvents: 'auto',
    },
    '&[data-row-actions-open] [data-row-actions]': {
      opacity: '1',
      pointerEvents: 'auto',
    },
    '&:has(:focus-visible)': {
      outline: '2px solid ' + theme.colors.focus.ring,
      outlineOffset: '-2px',
    },
  }),
  floatingTrailingFade: css({
    [floatingActionsMedia]: {
      '&:has([data-row-actions-trigger]:hover, [data-row-actions]:hover) [data-floating-trailing]':
        {
          opacity: 0,
        },
      '&:has(:focus-visible) [data-floating-trailing]': { opacity: 0 },
      '&[data-row-actions-open] [data-floating-trailing]': { opacity: 0 },
    },
  }),

  /** Two-line table cell: a title with an optional muted meta line below it. */
  cellStack: css({
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    minWidth: 0,
  }),
  cellTitle: css({
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    color: theme.colors.text.primary,
  }),
  cellMeta: css({
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontSize: theme.fontSize.xs,
    color: theme.colors.text.muted,
  }),
  empty: css({
    textAlign: 'center',
    padding: theme.space.xxl,
    color: theme.colors.text.muted,
  }),
  pagination: css({
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.space.sm,
    padding: `${theme.space.xs} ${theme.space.sm}`,
    background: surface.lvl0,
    borderRadius: theme.radius.md,
    border: `1px solid ${theme.colors.border.default}`,
  }),
  paginationInfo: css({
    fontSize: theme.fontSize.xs,
    color: theme.colors.text.muted,
  }),
  // Inline-flex so an optional leading/trailing glyph stays on the same line as
  // its label. The global rmx-reset sets `:where(img, svg) { display: block }`, so a
  // plain inline link wraps the icon above the text (visible on Vor/Weiter buttons).
  pageLink: css({
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    padding: `${theme.space.xs} ${theme.space.sm}`,
    background: surface.lvl2,
    color: theme.colors.text.secondary,
    borderRadius: theme.radius.md,
    fontSize: theme.fontSize.xs,
    textDecoration: 'none',
    '&:hover': { background: surface.lvl3, color: theme.colors.text.primary },
  }),
  pageLinkDisabled: css({
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    padding: `${theme.space.xs} ${theme.space.sm}`,
    borderRadius: theme.radius.md,
    fontSize: theme.fontSize.xs,
    opacity: 0.4,
    cursor: 'not-allowed',
    pointerEvents: 'none',
  }),
  row: css({
    '&:nth-child(even)': { background: surface.lvl0 },
    '&:hover': { background: surface.lvl3 },
  }),

  /**
   * Stacked-card layout for narrow viewports. Apply it to the `table.wrap`
   * container: below 768px the header is hidden and every row becomes a card,
   * each cell prefixed by its `data-label` — so the row actions stay on screen
   * instead of scrolling off the right edge of the 840px grid.
   *
   * The card layout's cell rules out-specify the single-class cell mixins in
   * the shared `rmx` layer, so they need no boost. The remaining `!important`s
   * are load-bearing: row background beats `table.row`'s more specific
   * `&:nth-child(even)` zebra, and `min-width: 0` beats the page's important
   * floors (and keeps the unclipped cell's automatic minimum size from
   * widening the grid track). See learned
   * `remix3-css-and-layout/css-overrides-and-resets.md`.
   */
  mobileCards: css({
    [media.lower.md]: {
      // Each row becomes its own bordered card below this breakpoint, so the
      // outer table frame would draw a second border around the card stack.
      border: 'none',
      background: 'transparent',
      borderRadius: theme.radius.none,
      '& table': { display: 'block', tableLayout: 'auto', minWidth: '0 !important' },
      '& thead': { display: 'none' },
      '& tbody': { display: 'block' },
      '& tbody tr': {
        display: 'grid',
        gridTemplateColumns: '1fr',
        gap: theme.space.xs,
        padding: theme.space.sm,
        marginBottom: theme.space.sm,
        border: `1px solid ${theme.colors.border.default}`,
        borderRadius: theme.radius.md,
        background: `${theme.surface.lvl1} !important`,
      },
      // Keep the row's hover feedback even though the card background above is
      // boosted: same layer, higher specificity.
      '& tbody tr:hover': { background: `${surface.lvl3} !important` },
      '& tbody td': {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: theme.space.sm,
        // Without `min-width: 0` the cell's automatic minimum size is its
        // min-content width (the card rules no longer clip), so one long
        // unbreakable value widened the grid track past the viewport.
        minWidth: 0,
        padding: `${theme.space.xs} 0`,
        borderBottom: 'none',
        overflow: 'visible',
        textOverflow: 'clip',
        whiteSpace: 'normal',
        overflowWrap: 'anywhere',
        '&::before': {
          content: 'attr(data-label)',
          flexShrink: 0,
          fontWeight: theme.fontWeight.semibold,
          fontSize: theme.fontSize.xs,
          color: theme.colors.text.secondary,
        },
      },
    },
  }),
  twoColumn: css({
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) 340px',
    gap: '20px',
    alignItems: 'start',
    // Below the wide breakpoint the grid and panel cannot both fit without the
    // table scrolling, so stack the panel under the grid instead of clipping
    // its columns.
    [media.lower.xxl]: {
      gridTemplateColumns: '1fr',
      gap: theme.space.md,
    },
  }),
  /**
   * Lowers the grid's fixed min-width while the edit/create panel shares the
   * row. `!important` because this rule and `table`'s min-width share the
   * single `rmx` layer, where specificity decides first and insertion order
   * only breaks ties (same cascade caveat as `mobileCards`). Scoped to
   * >=1201px so it cannot fight the mobile card layout's
   * `min-width: 0 !important`.
   */
  twoColumnGrid: css({
    [media.higher.xxl]: {
      '& table': { minWidth: '640px !important' },
    },
  }),

  panel: css({
    background: surface.lvl1,
    border: `1px solid ${theme.colors.border.default}`,
    borderRadius: theme.radius.lg,
    overflow: 'hidden',
  }),
  panelHeader: css({
    display: 'flex',
    alignItems: 'center',
    gap: theme.space.sm,
    padding: `${theme.space.md} ${theme.space.lg}`,
    borderBottom: `1px solid ${theme.colors.border.default}`,
    background: surface.lvl2,
  }),
  panelTitle: css({
    fontSize: theme.fontSize.md,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.text.primary,
  }),
  panelBody: css({
    padding: theme.space.lg,
  }),
  /** Header close affordance shared by every inline editor panel. */
  panelClose: css({
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '1.75rem',
    height: '1.75rem',
    marginLeft: 'auto',
    borderRadius: theme.radius.sm,
    color: theme.colors.text.muted,
    textDecoration: 'none',
    '&:hover': { background: theme.surface.lvl3, color: theme.colors.text.primary },
    '&:focus-visible': {
      outline: `2px solid ${theme.colors.focus.ring}`,
      outlineOffset: '1px',
    },
  }),
  fieldGroup: css({
    marginBottom: theme.space.md,
  }),
  label: css({
    display: 'flex',
    alignItems: 'center',
    gap: '3px',
    marginBottom: theme.space.xs,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.text.secondary,
  }),
  select: css({
    width: '100%',
    padding: `${theme.space.xs} ${theme.space.sm}`,
    fontSize: theme.fontSize.sm,
    border: `1px solid ${theme.colors.border.control}`,
    borderRadius: theme.radius.md,
    background: theme.surface.lvl0,
    color: theme.colors.text.primary,
    outline: 'none',
    '&:focus': {
      borderColor: theme.colors.focus.ring,
      boxShadow: `0 0 0 2px ${theme.colors.focus.ring}`,
    },
  }),
  actions: css({
    display: 'flex',
    gap: theme.space.sm,
    marginTop: theme.space.lg,
    paddingTop: theme.space.md,
    borderTop: `1px solid ${theme.colors.border.default}`,
    [media.lower.md]: {
      flexDirection: 'column',
      alignItems: 'stretch',
    },
  }),

  // ── Repeated inline pattern mixins ──

  /** Visually hidden caption/helper text (kept in the accessibility tree). */
  srOnly: css({
    position: 'absolute',
    width: '1px',
    height: '1px',
    padding: 0,
    margin: '-1px',
    overflow: 'hidden',
    clip: 'rect(0, 0, 0, 0)',
    clipPath: 'inset(50%)',
    whiteSpace: 'nowrap',
    border: 0,
  }),
  /**
   * Named widths for the trailing Aktionen column. Pages used to pick their own
   * 80/96/112/120px values, which drifted between grids; use `actionsCol` for a
   * compact icon set and `actionsColWide` when the row also carries a labelled
   * action.
   */
  actionsCol: css({ width: '96px' }),
  actionsColWide: css({ width: '112px' }),

  /** Pushes elements apart in a flex row */
  spacer: css({ flex: 1 }),
  /** Lays out pagination nav buttons (and an optional page-size control). */
  flexGapSm: css({ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }),
  /** Underlines are harmful inside table links wrapping buttons */
  linkPlain: css({ textDecoration: 'none' }),
  /** Hides content while keeping it in the DOM for JS access */
  displayNone: css({ display: 'none' }),
  /** Wraps the edit/create panel so it scrolls with the user */
  stickyPanel: css({
    position: 'sticky',
    top: '1.5rem',
    // When the two-column panel layout stacks (<=1200px), show the panel the
    // user just opened first. A frame navigation resets the page scroller to
    // the top, so leaving the editor below a full grid puts it out of view.
    [media.lower.xxl]: { order: -1 },
    [media.lower.md]: { position: 'static' },
  }),
  /** Prevents grid section from blowing out the two-column layout */
  minWidth0: css({ minWidth: 0 }),
  /** Highlights the currently-edited row in the table */
  editingRow: css({
    outline: `2px solid ${theme.colors.brand.accent}`,
    outlineOffset: '-2px',
    backgroundColor: theme.surface.lvl0,
  }),
  /** Error banner shown above the table */
  errorBanner: css({
    padding: theme.space.sm,
    marginBottom: theme.space.md,
    background: theme.colors.action.danger.background,
    color: theme.colors.action.danger.foreground,
    borderRadius: theme.radius.md,
    fontSize: theme.fontSize.sm,
  }),
}
