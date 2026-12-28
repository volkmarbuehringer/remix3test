import { css } from 'remix/component'

import { theme } from '../../../ui/theme/theme.ts'
import type { ItemPriority } from './lists-state.ts'
import { media } from '../../../ui/theme/breakpoints.ts'
import { motion } from '../../../ui/theme/motion.ts'

/** Desktop layout where the kebab reveals the floating action cluster. */
const desktopOverlayMedia = media.hoverHigher.lg

export const multilineDisplayStyle = css({
  // The label is a child of the column `itemMainStyle` now, so it must not
  // flex-grow: with flex-basis: 0% and overflow: hidden it collapses to 0px
  // and hides the text. It sizes to its content, clamped to two lines so one
  // long item can't eat three rows of height, and fills the column width via
  // the default align-self: stretch.
  fontSize: theme.fontSize.lg,
  color: theme.colors.text.primary,
  display: '-webkit-box',
  // Numeric values for vendor-prefixed properties serialize unitless, so
  // `-webkit-line-clamp` keeps its line count.
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
  wordBreak: 'break-word',
  whiteSpace: 'pre-wrap',
})

export const gripStyle = css({
  cursor: 'grab',
  padding: '0 6px',
  userSelect: 'none',
  color: theme.colors.text.secondary,
  fontSize: theme.fontSize.lg,
  lineHeight: theme.lineHeight.none,
  '&:active': {
    cursor: 'grabbing',
  },
  '&:hover': {
    color: theme.colors.text.primary,
  },
  // HTML5 drag-and-drop does not start from touch input, so the grip is a
  // false affordance on a phone — and it is one of five controls competing
  // with the label for a 250px row. Keep reordering on the row menu instead.
  '@media (hover: none)': {
    display: 'none',
  },
})

// Per-item metadata layout. The label + metadata line live in a flex column
// so the badges wrap under the label instead of squeezing it sideways.
export const itemMainStyle = css({
  flex: 1,
  minWidth: 0,
  display: 'flex',
  flexDirection: 'column',
})

/**
 * On touch the edit form spans the full row width below the row controls.
 * Leaving it in the 100–150px column next to the two checkboxes made the
 * textarea and the metadata fields unusably narrow.
 */
export const itemEditMainStyle = css({
  [media.hoverNoneOrLower.lg]: {
    flexBasis: '100%',
    marginTop: theme.space.xs,
  },
})

export const metaRowStyle = css({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.space.xs,
  marginTop: '0.25rem',
})

export const metaBadgeStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  padding: '1px 7px',
  borderRadius: theme.radius.full,
  border: '1px solid transparent',
  fontSize: theme.fontSize.xs,
  lineHeight: theme.lineHeight.normal,
  whiteSpace: 'nowrap',
})

export const dueBadgeStyle = css({
  color: theme.colors.text.secondary,
  borderColor: theme.colors.border.default,
  backgroundColor: theme.surface.lvl2,
})

// Overdue due-dates read as a warning tint on the badge itself.
export const overdueBadgeStyle = css({
  color: theme.surface.dangerText,
  borderColor: theme.colors.action.danger.border,
  backgroundColor: theme.colors.action.danger.background + '0f',
})

export const tagChipStyle = css({
  color: theme.colors.text.primary,
  borderColor: theme.colors.border.default,
  backgroundColor: theme.surface.lvl2,
})

// Tag chips double as filter shortcuts, so they render as buttons; reset the
// UA button defaults that would fight the chip look (metaBadgeStyle).
export const tagChipButtonStyle = css({
  cursor: 'pointer',
  font: 'inherit',
  '&:hover': {
    backgroundColor: theme.surface.lvl3,
  },
  '&:focus-visible': {
    outline: `2px solid ${theme.colors.focus.ring}`,
    outlineOffset: '1px',
  },
})

// Editing surface: the label textarea plus a metadata editor row
// (priority / due date / tags), all inside the column that takes flex: 1.
export const editTextareaStyle = css({
  padding: `${theme.space.sm} ${theme.space.md}`,
  borderRadius: theme.radius.md,
  border: `1px solid ${theme.colors.border.control}`,
  width: '100%',
  boxSizing: 'border-box',
  fontSize: theme.fontSize.lg,
  outline: 'none',
  fontFamily: theme.fontFamily.sans,
  minHeight: '60px',
  resize: 'vertical',
  backgroundColor: theme.surface.lvl0,
  color: theme.colors.text.primary,
  '&:focus': {
    borderColor: theme.colors.focus.ring,
  },
})

export const metaEditorStyle = css({
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.space.sm,
  marginTop: theme.space.sm,
})

export const metaFieldStyle = css({
  padding: `${theme.space.xs} ${theme.space.sm}`,
  borderRadius: theme.radius.sm,
  border: `1px solid ${theme.colors.border.control}`,
  fontSize: theme.fontSize.xs,
  fontFamily: theme.fontFamily.sans,
  backgroundColor: theme.surface.lvl1,
  color: theme.colors.text.primary,
  outline: 'none',
  '&:focus': {
    borderColor: theme.colors.focus.ring,
    boxShadow: `0 0 0 3px ${theme.colors.focus.ring}33`,
  },
})

// Priority badges repeat on every list row, so keep the three flat descriptors
// module-scoped instead of minting a fresh css() descriptor per item.
const priorityBadgeHigh = css({
  color: theme.surface.dangerText,
  borderColor: theme.colors.action.danger.border,
  backgroundColor: theme.colors.action.danger.background + '0f',
})

const priorityBadgeMedium = css({
  color: theme.colors.warning.foreground,
  borderColor: theme.colors.warning.border,
  backgroundColor: theme.colors.warning.background,
})

const priorityBadgeDefault = css({
  color: theme.colors.text.secondary,
  borderColor: theme.colors.border.strong,
  backgroundColor: theme.surface.lvl0,
})

export const priorityBadge = (p: ItemPriority) => {
  if (p === 'high') return priorityBadgeHigh
  if (p === 'medium') return priorityBadgeMedium
  return priorityBadgeDefault
}

// Item rows render in a loop. Keep the large nested selector/media tree in one
// module-scoped descriptor and separate the per-row parity/divider tone into
// flat two-property descriptors below: #12595's css() fast path only handles
// flat plain objects, while nested rules fall back to JSON.stringify + caching.
export const listItemRowStyle = css({
  position: 'relative',
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.space.md,
  alignItems: 'center',
  // Dense rows: the comfortable `md` padding cost 49px per row, so more of the
  // card's height goes to rows instead of whitespace.
  padding: `${theme.space.sm} ${theme.space.md}`,
  // Keep a right gutter for the overlay action cluster (edit, move, delete, up,
  // down); the cluster itself is absolute and takes no layout space.
  paddingRight: '12.5rem',
  // Pointer reveal is gated on the row kebab (or the action cluster itself),
  // not on the whole row. As soon as the cluster appears under a moving pointer
  // it would otherwise steal clicks from the row content.
  //
  // Keyboard focus must still reveal the cluster, but `:focus-within` also
  // matches a button a *mouse* click just focused. Moving a row down leaves the
  // clicked row's DOM node in place, so its cluster stayed pinned open while
  // the row that slid under the stationary cursor revealed its own — two
  // toolbars visible at once. `:focus-visible` keeps pointer focus from pinning
  // a cluster; it still matches the row and any descendant focused by keyboard.
  '&:has([data-item-menu-button]:hover, [data-item-actions]:hover) [data-item-actions]': {
    opacity: '1',
    pointerEvents: 'auto',
  },
  '&:focus-visible [data-item-actions]': {
    opacity: '1',
    pointerEvents: 'auto',
  },
  '&:has(:focus-visible) [data-item-actions]': {
    opacity: '1',
    pointerEvents: 'auto',
  },
  '&[data-item-actions-open] [data-item-actions]': {
    opacity: '1',
    pointerEvents: 'auto',
  },
  '&[data-tooltip-open] [data-item-actions]': {
    opacity: '1',
    pointerEvents: 'auto',
  },
  '&:focus-visible': {
    outline: `2px solid ${theme.colors.focus.ring}`,
    outlineOffset: '-2px',
  },
  // On touch the hover cluster is replaced by the kebab + inline menu, so the
  // right gutter is no longer needed and the menu can wrap below the row.
  //
  // The same release applies below 900px: a mouse user on a narrow window now
  // gets the kebab too (see itemActionsStyle), and keeping the 12.5rem gutter
  // would leave the label with 2px at 390px (measured).
  [media.hoverNoneOrLower.lg]: {
    paddingRight: theme.space.md,
    rowGap: theme.space.xs,
  },
  '&[data-grabbed]': {
    boxShadow: `inset 0 0 0 2px ${theme.colors.focus.ring}`,
  },
})

// Flat per-row tones keep the dynamic half of the row style on the #12595
// flat-object fast path.
const listItemRowEven = css({
  borderBottom: `1px solid ${theme.colors.border.subtle}`,
  backgroundColor: theme.surface.lvl0,
})

const listItemRowOdd = css({
  borderBottom: `1px solid ${theme.colors.border.subtle}`,
  backgroundColor: theme.surface.lvl1,
})

const listItemRowEvenLast = css({
  borderBottom: 'none',
  backgroundColor: theme.surface.lvl0,
})

const listItemRowOddLast = css({
  borderBottom: 'none',
  backgroundColor: theme.surface.lvl1,
})

export const listItemRowToneStyle = (index: number, total: number) => {
  let last = index >= total - 1
  if (index % 2 === 0) return last ? listItemRowEvenLast : listItemRowEven
  return last ? listItemRowOddLast : listItemRowOdd
}

// Completed labels and the forced-open edit actions are also per-row; reuse
// one flat descriptor for each instead of allocating per item.
export const listItemDoneStyle = css({
  textDecoration: 'line-through',
  color: theme.colors.text.muted,
})

// ── Nested list snapshots ──────────────────────────────────────────────
// A copied list appears as one top-level element; its inner text items can
// toggle their done state, while the element title/container stays read-only.
//
// Layout rule: a nested list is a tall row, so its top-level controls
// (selection checkbox, drag grip, title marker, overflow menu, action overlay)
// align with the title line instead of floating in the vertical middle of the
// embedded panel.
export const nestedListRowStyle = css({
  alignItems: 'flex-start',
  '& > input[type="checkbox"]': {
    marginTop: theme.space.xs,
  },
  '& > [data-grip]': {
    marginTop: theme.space.xs,
  },
  [desktopOverlayMedia]: {
    // The panel starts below the header line, so the hover action cluster only
    // floats over the (mostly empty) top-right header; the nested list can use
    // the width that ordinary rows reserve for the cluster's gutter.
    paddingRight: '3.5rem',
    '& [data-item-menu-button]': {
      top: theme.space.sm,
      transform: 'none',
    },
    '& [data-item-actions]': {
      top: theme.space.sm,
      transform: 'none',
    },
  },
  [media.hoverNoneOrLower.lg]: {
    gap: theme.space.sm,
    '& [data-item-menu-button]': {
      alignSelf: 'flex-start',
    },
  },
})

// The panel is a flex child after the header controls; a full-width basis wraps
// it onto its own line under the header so the checklist is not squeezed into
// the narrow column between the host row's checkbox/marker/kebab.
export const nestedTopLevelBlockStyle = css({
  flexBasis: '100%',
  width: '100%',
})

export const nestedListMarkerStyle = css({
  width: '24px',
  height: '24px',
  flexShrink: 0,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: theme.radius.md,
  border: `1px solid ${theme.colors.border.default}`,
  backgroundColor: theme.colors.brand.subtle,
  color: theme.colors.brand.accent,
  fontSize: theme.fontSize.sm,
  lineHeight: theme.lineHeight.none,
  userSelect: 'none',
  '@media (hover: none)': {
    width: '32px',
    height: '32px',
  },
})

// Deeper containers (a list inside a list) get a quieter marker: the outer
// brand-tinted badge marks the inserted list, inner ones read as structure.
export const nestedListGroupMarkerStyle = css({
  width: '20px',
  height: '20px',
  marginTop: '1px',
  flexShrink: 0,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: theme.radius.sm,
  border: `1px solid ${theme.colors.border.subtle}`,
  backgroundColor: theme.surface.lvl2,
  color: theme.colors.text.secondary,
  fontSize: theme.fontSize.xs,
  lineHeight: theme.lineHeight.none,
  userSelect: 'none',
  '@media (hover: none)': {
    width: '28px',
    height: '28px',
  },
})

export const nestedListTitleStyle = css({
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.primary,
})

export const nestedListBlockStyle = css({
  marginTop: theme.space.sm,
  padding: theme.space.sm,
  borderRadius: theme.radius.lg,
  border: `1px solid ${theme.colors.border.default}`,
  borderLeft: `3px solid ${theme.colors.brand.border}`,
  backgroundColor: theme.surface.lvl0,
  boxShadow: theme.shadow.xs,
  minWidth: 0,
})

// Sublists sit inside the outer panel: a guide line keeps the depth readable
// without stacking another card inside a card.
export const nestedSubListBlockStyle = css({
  marginTop: theme.space.xs,
  marginLeft: '2px',
  paddingLeft: theme.space.md,
  borderLeft: `2px solid ${theme.colors.border.default}`,
  minWidth: 0,
})

export const nestedListMetaBadgeStyle = css({
  backgroundColor: theme.surface.lvl2,
  borderColor: theme.colors.border.default,
  color: theme.colors.text.secondary,
  fontWeight: theme.fontWeight.medium,
})

export const nestedListTypeBadgeStyle = css({
  backgroundColor: theme.colors.brand.subtle,
  borderColor: theme.colors.border.subtle,
  color: theme.colors.brand.accent,
})

export const nestedListDoneBadgeStyle = css({
  backgroundColor: theme.colors.success.background,
  borderColor: theme.colors.success.border,
  color: theme.colors.success.foreground,
})

export const nestedListItemsStyle = css({
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: '2px',
})

export const nestedListItemRowStyle = css({
  display: 'flex',
  alignItems: 'flex-start',
  flexWrap: 'wrap',
  gap: theme.space.xs,
  minWidth: 0,
  padding: '5px 6px',
  borderRadius: theme.radius.md,
  transition: `background-color ${motion.duration.fast} ease`,
  '&:hover': {
    backgroundColor: theme.surface.lvl2,
  },
  '&:focus-within': {
    backgroundColor: theme.surface.lvl2,
  },
})

export const nestedListGroupRowStyle = css({
  display: 'flex',
  alignItems: 'flex-start',
  flexWrap: 'wrap',
  gap: theme.space.xs,
  minWidth: 0,
  padding: '3px 6px 2px',
})

export const nestedListItemMenuButtonStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '26px',
  height: '26px',
  padding: 0,
  flexShrink: 0,
  alignSelf: 'flex-start',
  border: '1px solid transparent',
  borderRadius: theme.radius.sm,
  background: 'transparent',
  color: theme.colors.text.muted,
  cursor: 'pointer',
  fontSize: theme.fontSize.md,
  lineHeight: theme.lineHeight.none,
  '&:hover': {
    background: theme.surface.lvl3,
    color: theme.colors.text.primary,
  },
  '&:focus-visible': {
    outline: `2px solid ${theme.colors.focus.ring}`,
    outlineOffset: '1px',
  },
  '&[aria-expanded="true"]': {
    background: theme.surface.lvl3,
    color: theme.colors.text.primary,
  },
  '@media (hover: none)': {
    width: '40px',
    height: '40px',
  },
})

// Mirrors the saved-lists sidebar inline menu: a single-column card of quiet
// rows with a left-aligned label, hover highlight, and a danger-toned delete.
export const nestedListItemMenuStyle = css({
  flexBasis: '100%',
  display: 'grid',
  gridTemplateColumns: '1fr',
  gap: '2px',
  marginTop: '2px',
  padding: '2px',
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.md,
  backgroundColor: theme.surface.lvl1,
  boxShadow: theme.shadow.xs,
})

export const nestedListItemMenuItemStyle = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.sm,
  width: '100%',
  minHeight: '44px',
  padding: `0 ${theme.space.sm}`,
  border: 'none',
  borderRadius: theme.radius.sm,
  background: 'transparent',
  color: theme.colors.text.secondary,
  fontFamily: theme.fontFamily.sans,
  fontSize: theme.fontSize.sm,
  textAlign: 'left',
  cursor: 'pointer',
  '&:not(:disabled):not([aria-disabled="true"]):hover': {
    backgroundColor: theme.surface.lvl2,
    color: theme.colors.text.primary,
  },
  '&:focus-visible': {
    outline: `2px solid ${theme.colors.focus.ring}`,
    outlineOffset: '-2px',
  },
  '&:disabled, &[aria-disabled="true"]': {
    opacity: 0.45,
    cursor: 'not-allowed',
  },
})

export const nestedListItemMenuItemDangerStyle = css({
  color: theme.surface.dangerText,
  '&:not(:disabled):not([aria-disabled="true"]):hover': {
    backgroundColor: theme.colors.action.danger.background,
    color: theme.colors.action.danger.foreground,
  },
})

export const nestedListItemMenuGlyphStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
})

export const nestedListItemEditStyle = css({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.space.xs,
  width: '100%',
})

export const nestedListItemEditTextareaStyle = css({
  padding: `6px ${theme.space.sm}`,
  borderRadius: theme.radius.md,
  border: `1px solid ${theme.colors.border.control}`,
  width: '100%',
  boxSizing: 'border-box',
  fontSize: theme.fontSize.sm,
  lineHeight: theme.lineHeight.normal,
  fontFamily: theme.fontFamily.sans,
  outline: 'none',
  minHeight: '40px',
  resize: 'vertical',
  backgroundColor: theme.surface.lvl1,
  color: theme.colors.text.primary,
  '&:focus': {
    borderColor: theme.colors.focus.ring,
    boxShadow: `0 0 0 3px ${theme.colors.focus.ring}33`,
  },
})

export const nestedListItemEditActionsStyle = css({
  display: 'flex',
  justifyContent: 'flex-end',
  gap: theme.space.xs,
})

export const nestedListItemEditButtonStyle = css({
  minHeight: '32px',
  padding: `0 ${theme.space.sm}`,
  fontSize: theme.fontSize.xs,
  '@media (hover: none)': {
    minHeight: '44px',
  },
})

export const nestedListComposerStyle = css({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.space.xs,
  marginTop: theme.space.sm,
  paddingTop: theme.space.sm,
  borderTop: `1px dashed ${theme.colors.border.default}`,
})

// A sublist composer sits directly under its own rows; the dashed rule belongs
// to the outer panel footer only, so nested composers stay quiet.
export const nestedSubListComposerStyle = css({
  marginTop: theme.space.xs,
  paddingTop: 0,
  borderTop: 'none',
})

export const nestedListComposerInputStyle = css({
  flex: '1 1 180px',
  minWidth: 0,
  minHeight: '34px',
  padding: `6px ${theme.space.sm}`,
  borderRadius: theme.radius.md,
  border: `1px solid ${theme.colors.border.control}`,
  fontSize: theme.fontSize.sm,
  lineHeight: theme.lineHeight.normal,
  fontFamily: theme.fontFamily.sans,
  outline: 'none',
  resize: 'vertical',
  backgroundColor: theme.surface.lvl1,
  color: theme.colors.text.primary,
  '&::placeholder': {
    color: theme.colors.text.muted,
  },
  '&:focus': {
    borderColor: theme.colors.focus.ring,
    boxShadow: `0 0 0 3px ${theme.colors.focus.ring}33`,
  },
  '@media (hover: none)': {
    minHeight: '44px',
  },
})

export const nestedListComposerButtonStyle = css({
  flexShrink: 0,
  minHeight: '34px',
  padding: `0 ${theme.space.sm}`,
  borderRadius: theme.radius.md,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  whiteSpace: 'nowrap',
  '@media (hover: none)': {
    minHeight: '44px',
  },
})

export const nestedListItemMainStyle = css({
  flex: 1,
  minWidth: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: '0.125rem',
})

export const nestedListItemLabelStyle = css({
  color: theme.colors.text.primary,
  fontSize: theme.fontSize.sm,
  lineHeight: theme.lineHeight.relaxed,
  wordBreak: 'break-word',
  overflowWrap: 'anywhere',
  whiteSpace: 'pre-wrap',
})

// Kept after nestedListItemLabelStyle so the done tone wins over its primary
// text colour when both descriptors are applied.
export const nestedListItemDoneStyle = css({
  textDecoration: 'line-through',
  color: theme.colors.text.muted,
})

export const nestedListItemCheckboxStyle = css({
  alignSelf: 'flex-start',
  marginTop: '0px',
})

export const nestedListEmptyStyle = css({
  margin: 0,
  padding: `${theme.space.sm} ${theme.space.xs}`,
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.muted,
  fontStyle: 'italic',
})

export const rowActionsForcedStyle = css({
  opacity: 1,
  pointerEvents: 'auto',
})

// ── Editor surface: a single centered card with a header + body ──────────
export const cardStyle = css({
  fontFamily: theme.fontFamily.sans,
  // Fill the content column (up to a cap) so the card uses the available
  // width instead of leaving a large gap on either side. `margin: 0 auto`
  // still centers it; the `calc(100% - 2rem)` keeps a small 1rem gutter on
  // each edge while the card never exceeds the cap.
  maxWidth: 'min(1000px, calc(100% - 2rem))',
  width: '100%',
  // Content-sized card: it hugs the editor's actual content so a short list
  // shows no dead space. `maxHeight: 100%` + the `lg` bottom margin caps it
  // at the sidebar's height (the flex column shrinks the card to fit), and
  // the `min-height: 0` chain below lets a long element list scroll
  // internally instead of overflowing the card.
  maxHeight: '100%',
  margin: `0 auto ${theme.space.lg}`,
  backgroundColor: theme.surface.lvl1,
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.xl,
  boxShadow: theme.shadow.sm,
  overflow: 'hidden',
  display: 'flex',
  flexDirection: 'column',
  minHeight: 0,
})

export const cardHeaderStyle = css({
  display: 'flex',
  alignItems: 'flex-end',
  gap: theme.space.md,
  flexWrap: 'wrap',
  // Tighter vertical padding: the header's own 16px bottom padding stacked
  // on the body's 16px top padding left a flat ~33px band between the title
  // and the first body row.
  padding: `${theme.space.sm} ${theme.space.lg}`,
  borderBottom: `1px solid ${theme.colors.border.subtle}`,
  backgroundColor: theme.surface.lvl2,
  // On a phone the action cluster (`flexShrink: 0`) used to compete with the
  // title for the single header line. The title wrap then collapsed to a few
  // pixels (the new-list title input measured 8px at 390px). Stack the two
  // groups so the title always gets the full width and the actions wrap below.
  //
  // The 900px step (not only the 768px phone step) matters because the card
  // keeps a ~220px sidebar column until 768px: at 820px the title input was
  // only ~157px wide and every save status wrapped to a third line.
  [media.lower.lg]: {
    alignItems: 'stretch',
    flexDirection: 'column',
    gap: theme.space.sm,
  },
})

export const cardTitleWrapStyle = css({ flex: 1, minWidth: 0 })

// Small eyebrow above the title so the editor always states which list is
// open — the title field itself may be empty, and the sidebar selection is
// easy to miss.
export const listContextStyle = css({
  display: 'block',
  marginBottom: theme.space.xs,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  letterSpacing: theme.letterSpacing.meta,
  textTransform: 'uppercase',
  color: theme.colors.text.muted,
})

export const titleHeadingStyle = css({ margin: 0, lineHeight: theme.lineHeight.tight })

export const titleInputStyle = css({
  width: '100%',
  padding: `0 0 ${theme.space.xs} 0`,
  border: 'none',
  borderBottom: '2px solid transparent',
  borderRadius: theme.radius.sm,
  fontSize: theme.fontSize.xl,
  fontWeight: theme.fontWeight.bold,
  outline: 'none',
  fontFamily: theme.fontFamily.sans,
  boxSizing: 'border-box',
  backgroundColor: 'transparent',
  color: theme.colors.text.primary,
  transition: `border-color ${motion.duration.fast} ease`,
  '&:focus': {
    borderBottomColor: theme.colors.focus.ring,
  },
  '&::placeholder': {
    color: theme.colors.text.muted,
    fontWeight: theme.fontWeight.semibold,
  },
  // The xl title overflowed its 292px field at 390px. A step down keeps the
  // full title readable without changing the desktop hierarchy.
  [media.lower.md]: {
    fontSize: theme.fontSize.lg,
  },
})

export const visuallyHiddenStyle = css({
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
})

export const cardHeaderActionsStyle = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.sm,
  flexShrink: 0,
  // Below the title on phones; let the secondary actions wrap instead of
  // pushing the save-status pill off-screen.
  [media.lower.lg]: {
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
    // A 4px gutter instead of 8px lets "Duplizieren / Speichern /
    // Gespeichert" share one line at 390px; at 360px the status pill wraps
    // and its marginLeft:auto keeps it right-aligned.
    gap: theme.space.xs,
  },
})

export const cardBodyStyle = css({
  display: 'flex',
  flexDirection: 'column',
  minHeight: 0,
  // Auto basis (not `flex: 1` = basis 0) so the body's content contributes
  // to the card's natural height (keeping the card content-sized), while it
  // still shrinks when tall so the element list can scroll internally.
  flexGrow: 1,
  flexShrink: 1,
  flexBasis: 'auto',
  // Tighter top padding so the first body row (the description or the
  // add-element field) sits close under the header instead of leaving a
  // band of empty card between the title and "Beschreibung".
  padding: theme.space.md,
  paddingTop: theme.space.sm,
})

// ── ELEMENTE panel toolbar ───────────────────────────────────────────────
// A single compact row carrying the element filter, the reorder controls and
// the item counter. These controls previously occupied a separate list
// toolbar above the description plus a dedicated filter row, costing ~120px
// of vertical space that now goes to element rows instead.
export const panelHeaderStyle = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.sm,
  flexWrap: 'wrap',
  padding: `${theme.space.xs} ${theme.space.sm}`,
  backgroundColor: theme.surface.lvl2,
  borderBottom: `1px solid ${theme.colors.border.default}`,
})

export const panelLeftStyle = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.xs,
  flex: 1,
  minWidth: '160px',
})

export const panelRightStyle = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.xs,
  marginLeft: 'auto',
  // The right-hand controls (sort, reorder, help, progress, count, menu) do
  // not fit one 294px line. Give the group its own wrapped row under the
  // filter instead of letting it overflow the card and clip the counter.
  [media.lower.md]: {
    flexWrap: 'wrap',
    marginLeft: 0,
    rowGap: theme.space.xs,
    width: '100%',
  },
})

export const panelFilterInputStyle = css({
  maxWidth: '260px',
  // Let the in-list search take the remaining width next to the select-all
  // checkbox on a phone; a fixed 260px max pushed the control row wide.
  [media.lower.md]: {
    flex: 1,
    maxWidth: 'none',
  },
})

// Compact square buttons for Umkehren / Mischen / Tastatur-Hilfe.
export const iconToolbarBtnStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '26px',
  height: '26px',
  padding: 0,
  border: `1px solid ${theme.colors.border.control}`,
  borderRadius: theme.radius.sm,
  background: theme.surface.lvl1,
  color: theme.colors.text.secondary,
  cursor: 'pointer',
  fontFamily: theme.fontFamily.sans,
  fontSize: theme.fontSize.sm,
  lineHeight: theme.lineHeight.none,
  ':hover': {
    background: theme.surface.lvl3,
    color: theme.colors.text.primary,
  },
  '&[aria-pressed="true"]': {
    background: theme.colors.action.primary.background,
    borderColor: theme.colors.action.primary.background,
    color: theme.colors.action.primary.foreground,
  },
  // 26px is below the WCAG 2.2 minimum target on touch; grow the hit area
  // without changing the glyph.
  '@media (hover: none)': {
    width: '44px',
    height: '44px',
  },
})

// Explicit pressed style for the reverse toggle. Applied conditionally from
// the view as well as via the attribute selector so the state is visible even
// if a runtime drops the nested attribute rule.
export const pressedControlStyle = css({
  background: theme.colors.action.primary.background,
  borderColor: theme.colors.action.primary.background,
  color: theme.colors.action.primary.foreground,
})

// On touch, the reverse/shuffle/help controls move into the "…" menu so the
// toolbar stays two rows at 390px. Desktop keeps the visible 26px cluster.
export const touchOnlyToolbarActionStyle = css({
  display: 'inline-flex',
  [media.lower.md]: {
    display: 'none',
  },
})

export const shortcutListStyle = css({
  margin: 0,
  padding: 0,
  listStyle: 'none',
  display: 'flex',
  flexDirection: 'column',
  gap: theme.space.xs,
})

export const shortcutRowStyle = css({
  display: 'flex',
  alignItems: 'baseline',
  gap: theme.space.sm,
  fontSize: theme.fontSize.sm,
  color: theme.colors.text.secondary,
})

export const shortcutKeyStyle = css({
  flexShrink: 0,
  minWidth: '6.5rem',
  padding: '2px 6px',
  borderRadius: theme.radius.sm,
  border: '1px solid ' + theme.colors.border.default,
  background: theme.surface.lvl2,
  color: theme.colors.text.primary,
  fontFamily: theme.fontFamily.mono,
  fontSize: theme.fontSize.xs,
})

// "…" overflow menu trigger that holds the list actions so they stay out of
// the everyday toolbar and out of the way.
export const menuTriggerStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '26px',
  height: '26px',
  padding: 0,
  border: `1px solid ${theme.colors.border.control}`,
  borderRadius: theme.radius.sm,
  background: theme.surface.lvl1,
  color: theme.colors.text.secondary,
  cursor: 'pointer',
  fontSize: theme.fontSize.sm,
  lineHeight: theme.lineHeight.none,
  userSelect: 'none',
  ':hover': {
    background: theme.surface.lvl3,
    color: theme.colors.text.primary,
  },
  '&[aria-expanded="true"]': {
    background: theme.surface.lvl3,
    color: theme.colors.text.primary,
  },
  '@media (hover: none)': {
    width: '44px',
    height: '44px',
  },
})

// The menu's items are 32px tall by default. At the narrow breakpoint the
// reverse/shuffle/help actions live only here, so give every row the 44px
// touch target the old folded buttons had.
export const menuTouchActionStyle = css({
  [media.lower.md]: {
    '&[role^="menuitem"]': {
      minHeight: '44px',
    },
  },
})

export const countTextStyle = css({
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.secondary,
  whiteSpace: 'nowrap',
  // On a phone the status tabs already carry "Erledigt 1" and "Alle 28", and
  // the complete text/summary is what pushed the "…" toolbar menu onto a
  // third row. The progress bar (same information) is already hidden there.
  [media.lower.sm]: {
    display: 'none',
  },
})

// "Alle löschen" is a destructive menu action, so keep its text in the danger
// colour until the shared confirmation dialog takes over.
export const dangerTextStyle = css({
  color: theme.surface.dangerText,
})

// The two checkbox columns do different jobs, so size and accent colour —
// not just column position — must tell them apart at a glance. The row
// selection box (also the header's select-all) is the smaller, blue pick
// control; checking it never marks the list dirty.
export const selectionCheckboxStyle = css({
  width: '15px',
  height: '15px',
  flexShrink: 0,
  cursor: 'pointer',
  accentColor: theme.colors.focus.ring,
  // A 15px checkbox is not a viable touch target. Stay above the WCAG 2.2
  // 24x24 minimum while keeping the completion box visibly larger.
  '@media (hover: none)': {
    width: '24px',
    height: '24px',
  },
})

// The completion toggle is the larger, green status control. Its size and
// colour deliberately differ from the selection box so the two checkbox
// columns can never be confused.
export const doneCheckboxStyle = css({
  width: '22px',
  height: '22px',
  flexShrink: 0,
  cursor: 'pointer',
  accentColor: theme.colors.success.foreground,
  '@media (hover: none)': {
    width: '30px',
    height: '30px',
  },
})

// Bulk-action bar, shown only while at least one row is selected.
export const bulkBarStyle = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.sm,
  flexWrap: 'wrap',
  padding: `${theme.space.xs} ${theme.space.sm}`,
  borderBottom: `1px solid ${theme.colors.border.default}`,
  backgroundColor: theme.surface.lvl3,
})

export const bulkCountStyle = css({
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.primary,
  whiteSpace: 'nowrap',
})

export const bulkNoticeStyle = css({
  padding: `${theme.space.xs} ${theme.space.md}`,
  fontSize: theme.fontSize.xs,
  color: theme.colors.success.foreground,
  backgroundColor: theme.surface.lvl1,
  borderBottom: `1px solid ${theme.colors.border.default}`,
})

export const bulkErrorStyle = css({
  padding: `${theme.space.xs} ${theme.space.md}`,
  fontSize: theme.fontSize.xs,
  color: theme.surface.dangerText,
  backgroundColor: theme.surface.lvl1,
  borderBottom: `1px solid ${theme.colors.border.default}`,
})

// ── Lists modal dialogs (target picker + help sheet) ───────────────────────
// Both are native modal `<dialog>`s opened with showModal(), so the top layer
// owns stacking, the background is inert, Escape arrives as `cancel`, and focus
// is contained without manual trapping. The element is the full-viewport
// overlay; the inner card is `targetPickerDialogStyle`.
export const targetPickerOverlayStyle = css({
  position: 'fixed',
  inset: 0,
  width: '100%',
  height: '100%',
  maxWidth: 'none',
  maxHeight: 'none',
  margin: 0,
  padding: theme.space.lg,
  border: 0,
  background: 'transparent',
  color: 'inherit',
  boxSizing: 'border-box',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  overflow: 'hidden',
  '&::backdrop': {
    background: theme.colors.overlay.scrim,
  },
})

export const targetPickerDialogStyle = css({
  width: '100%',
  maxWidth: '460px',
  maxHeight: 'min(80vh, 640px)',
  display: 'flex',
  flexDirection: 'column',
  background: theme.surface.lvl0,
  border: '1px solid ' + theme.colors.border.default,
  borderRadius: theme.radius.lg,
  boxShadow: theme.shadow.md,
  overflow: 'hidden',
})

export const targetPickerHeaderStyle = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.sm,
  padding: theme.space.sm + ' ' + theme.space.md,
  borderBottom: '1px solid ' + theme.colors.border.default,
})

export const targetPickerTitleStyle = css({
  margin: 0,
  flex: 1,
  fontSize: theme.fontSize.md,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.primary,
})

export const targetPickerCloseStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '44px',
  height: '44px',
  padding: 0,
  border: '1px solid ' + theme.colors.border.control,
  borderRadius: theme.radius.md,
  background: theme.surface.lvl1,
  color: theme.colors.text.secondary,
  cursor: 'pointer',
  fontSize: theme.fontSize.lg,
  lineHeight: theme.lineHeight.none,
})

export const targetPickerBodyStyle = css({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.space.sm,
  padding: theme.space.md,
  minHeight: 0,
  overflow: 'hidden',
})

export const targetPickerSearchStyle = css({
  width: '100%',
  height: '44px',
  // The dialog is a max-height flex column: with many candidate lists the
  // results area fills it and a default `flex-shrink: 1` collapses the search
  // field below the 44px touch target. `min-height` keeps the box even if a
  // future flex/grid refactor reintroduces shrinking.
  flexShrink: 0,
  minHeight: '44px',
  padding: '0 ' + theme.space.sm,
  borderRadius: theme.radius.md,
  border: '1px solid ' + theme.colors.border.control,
  background: theme.surface.lvl0,
  color: theme.colors.text.primary,
  fontFamily: theme.fontFamily.sans,
  fontSize: theme.fontSize.sm,
  boxSizing: 'border-box',
})

export const targetPickerResultsStyle = css({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.space.xs,
  minHeight: 0,
  overflowY: 'auto',
})

export const targetPickerOptionStyle = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.sm,
  width: '100%',
  minHeight: '44px',
  padding: theme.space.xs + ' ' + theme.space.sm,
  border: '1px solid ' + theme.colors.border.control,
  borderRadius: theme.radius.md,
  background: theme.surface.lvl1,
  color: theme.colors.text.primary,
  fontFamily: theme.fontFamily.sans,
  fontSize: theme.fontSize.sm,
  textAlign: 'left',
  cursor: 'pointer',
  boxSizing: 'border-box',
  '&:hover, &:focus-visible': {
    background: theme.surface.lvl3,
    borderColor: theme.colors.focus.ring,
  },
})

export const targetPickerOptionLabelStyle = css({
  flex: 1,
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
})

export const targetPickerMetaStyle = css({
  flexShrink: 0,
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.muted,
  whiteSpace: 'nowrap',
})

export const targetPickerStateStyle = css({
  margin: 0,
  padding: theme.space.sm,
  fontSize: theme.fontSize.sm,
  color: theme.colors.text.secondary,
})

export const targetPickerHintStyle = css({
  margin: 0,
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.muted,
})

export const sortSelectStyle = css({
  padding: `${theme.space.xs} ${theme.space.sm}`,
  borderRadius: theme.radius.sm,
  border: `1px solid ${theme.colors.border.control}`,
  fontSize: theme.fontSize.xs,
  backgroundColor: theme.surface.lvl1,
  color: theme.colors.text.primary,
  cursor: 'pointer',
  fontFamily: theme.fontFamily.sans,
  maxWidth: '150px',
  '&:focus': {
    outline: 'none',
    borderColor: theme.colors.focus.ring,
    boxShadow: `0 0 0 3px ${theme.colors.focus.ring}33`,
  },
  '@media (hover: none)': {
    minHeight: '44px',
  },
})

// View-only sort marker: the select never rewrites the persisted order.
export const viewOnlyHintStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  padding: '2px 6px',
  borderRadius: theme.radius.full,
  backgroundColor: theme.surface.lvl2,
  color: theme.colors.text.muted,
  fontSize: theme.fontSize.xxxs,
  fontWeight: theme.fontWeight.semibold,
  textTransform: 'uppercase',
  letterSpacing: theme.letterSpacing.meta,
  whiteSpace: 'nowrap',
})

/**
 * Compact status filter strip. It wraps instead of overflowing on phones; the
 * hide-done shortcut is a label so the whole text is a touch target.
 */
export const statusBarStyle = css({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.space.xs,
  padding: `0 ${theme.space.md}`,
  borderBottom: `1px solid ${theme.colors.border.default}`,
  backgroundColor: theme.surface.lvl0,
  [media.lower.md]: {
    padding: `0 ${theme.space.xs}`,
  },
})

export const statusTabsStyle = css({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '2px',
  // At 360px the four tabs total ~275px against a 268px strip: wrapping the
  // lone "Überfällig" tab onto a second row grew the bar from 89px to 139px.
  // Below 420px the tabs become a single swipeable row; they still fit
  // without scrolling at 390px, and every tab keeps its 44px target.
  [media.lower.xs]: {
    flexWrap: 'nowrap',
    overflowX: 'auto',
    maxWidth: '100%',
    scrollbarWidth: 'thin',
  },
})

export const statusTabStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.space.xs,
  minHeight: '44px',
  padding: `0 ${theme.space.sm}`,
  border: 'none',
  borderRadius: theme.radius.sm,
  backgroundColor: 'transparent',
  color: theme.colors.text.secondary,
  fontFamily: theme.fontFamily.sans,
  fontSize: theme.fontSize.xs,
  cursor: 'pointer',
  ':hover': {
    backgroundColor: theme.surface.lvl2,
    color: theme.colors.text.primary,
  },
  '&[aria-pressed="true"]': {
    backgroundColor: theme.surface.lvl2,
    color: theme.colors.text.primary,
    fontWeight: theme.fontWeight.semibold,
  },
  '&:focus-visible': {
    outline: `2px solid ${theme.colors.focus.ring}`,
    outlineOffset: '-2px',
  },
  [media.lower.md]: {
    padding: '0 2px',
    gap: '2px',
  },
  // Trim the tab padding so the four filters stay as close to one row as
  // possible on a 360px phone; the remaining overflow is handled by the
  // swipeable strip above (the old wrap grew the bar to 139px).
  [media.lower.xs]: {
    padding: '0 1px',
    gap: '1px',
  },
})

export const statusCountStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  minWidth: '16px',
  height: '18px',
  padding: '0 3px',
  borderRadius: theme.radius.full,
  backgroundColor: theme.colors.border.default,
  color: theme.colors.text.secondary,
  fontSize: theme.fontSize.xxxs,
  fontWeight: theme.fontWeight.semibold,
})

export const hideDoneLabelStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.space.xs,
  minHeight: '44px',
  // Right-aligned when it shares the row with the status tabs on desktop.
  marginLeft: 'auto',
  color: theme.colors.text.secondary,
  fontFamily: theme.fontFamily.sans,
  fontSize: theme.fontSize.xs,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
  // On a phone the label always takes its own line; right-aligning it there
  // left a large blank gap under the left-aligned tabs.
  [media.lower.md]: {
    marginLeft: 0,
  },
})

export const resetFiltersStyle = css({
  display: 'inline-flex',
  marginTop: theme.space.md,
})

// In-list search lives inline in the ELEMENTE toolbar; Escape clears it.
export const filterInputStyle = css({
  width: '100%',
  minWidth: 0,
  padding: `${theme.space.xs} ${theme.space.sm}`,
  borderRadius: theme.radius.sm,
  border: `1px solid ${theme.colors.border.control}`,
  fontSize: theme.fontSize.xs,
  outline: 'none',
  fontFamily: theme.fontFamily.sans,
  boxSizing: 'border-box',
  backgroundColor: theme.surface.lvl1,
  color: theme.colors.text.primary,
  '&:focus': {
    borderColor: theme.colors.focus.ring,
    boxShadow: `0 0 0 3px ${theme.colors.focus.ring}33`,
  },
  '&::placeholder': {
    color: theme.colors.text.muted,
  },
})

// ── Collapsible description ──────────────────────────────────────────────
// Hidden for lists without a description so the space goes to element rows.
export const descriptionHeadStyle = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.space.sm,
  marginBottom: theme.space.xs,
})

export const descriptionLabelStyle = css({
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.muted,
})

export const collapseBtnStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  // 20px was below the WCAG 2.2 minimum target (24x24) and a tiny mouse
  // target for the description's only collapse control.
  width: '28px',
  height: '28px',
  padding: 0,
  border: 'none',
  background: 'transparent',
  color: theme.colors.text.muted,
  cursor: 'pointer',
  borderRadius: theme.radius.sm,
  fontSize: theme.fontSize.xs,
  ':hover': {
    background: theme.surface.lvl2,
    color: theme.colors.text.primary,
  },
})

export const descriptionTextareaStyle = css({
  width: '100%',
  padding: `${theme.space.xs} ${theme.space.sm}`,
  borderRadius: theme.radius.md,
  border: `1px solid ${theme.colors.border.control}`,
  fontSize: theme.fontSize.sm,
  outline: 'none',
  fontFamily: theme.fontFamily.sans,
  boxSizing: 'border-box',
  backgroundColor: theme.surface.lvl0,
  color: theme.colors.text.primary,
  minHeight: '38px',
  resize: 'vertical',
  '&:focus': {
    borderColor: theme.colors.focus.ring,
    boxShadow: `0 0 0 3px ${theme.colors.focus.ring}33`,
  },
  '&::placeholder': {
    color: theme.colors.text.muted,
  },
})

export const showDescriptionBtnStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.space.xs,
  padding: `${theme.space.xs} ${theme.space.sm}`,
  border: 'none',
  background: 'transparent',
  color: theme.colors.text.muted,
  cursor: 'pointer',
  borderRadius: theme.radius.sm,
  fontSize: theme.fontSize.xs,
  fontFamily: theme.fontFamily.sans,
  ':hover': {
    background: theme.surface.lvl2,
    color: theme.colors.text.primary,
  },
})

export const clearFilterBtnStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '22px',
  height: '22px',
  padding: 0,
  flexShrink: 0,
  border: 'none',
  background: 'transparent',
  color: theme.colors.text.muted,
  cursor: 'pointer',
  borderRadius: theme.radius.sm,
  fontSize: theme.fontSize.xs,
  ':hover': {
    background: theme.surface.lvl2,
    color: theme.colors.text.primary,
  },
})

// Item row action cluster is hidden until the row's kebab or the overlay
// itself is hovered, or keyboard focus enters the row. It is absolutely
// positioned over the right edge of the row so the row content (the label) can
// span the full row width — the actions never consume layout space, letting
// rows be longer. The buttons are joined into a flat button group (matching
// /admin/lists): square, shared border, rounded only on the outer corners. Each
// button currently carries its own style; the vendor runtime now emits
// descendant selectors (`& > form > button`), so this can be collapsed into one
// container rule when the file is next touched.
//
// No opacity transition: when reordering shifts a row out from under the
// cursor while the neighbouring row slides in, a cross-fade leaves both
// action clusters partially visible for ~120ms — the row toolbar looks
// duplicated. An instant swap keeps exactly one cluster visible.
export const itemActionsStyle = css({
  position: 'absolute',
  top: '50%',
  right: theme.space.sm,
  transform: 'translateY(-50%)',
  display: 'inline-flex',
  alignItems: 'stretch',
  opacity: 0,
  pointerEvents: 'none',
  zIndex: 1,
  // Touch devices get the row menu (the kebab below) instead of this
  // hover-reveal cluster. Removing it from layout keeps the row dense and
  // lets the label use the full width. The same applies to a narrow
  // window: the card keeps its ~220px sidebar column until 768px, and at
  // 820px the five overlay buttons forced a 12.5rem right gutter that left
  // the label just 192px wide.
  [media.hoverNoneOrLower.lg]: {
    display: 'none',
  },
  [desktopOverlayMedia]: {
    // Touch the 36px kebab (8px inset + 36px wide) so moving from the trigger
    // into the action group does not cross a gap where the reveal is lost.
    right: 'calc(36px + 8px)',
  },
})

// Edit mode has its own two-button cluster (save / cancel). It is always
// visible while editing; on touch it sits below the editor instead of
// overlaying it, mirroring the old touch treatment without hiding the row.
export const itemEditActionsStyle = css({
  position: 'absolute',
  top: '50%',
  right: theme.space.sm,
  transform: 'translateY(-50%)',
  display: 'inline-flex',
  alignItems: 'stretch',
  opacity: 1,
  pointerEvents: 'auto',
  transition: `opacity ${motion.duration.fast} ease`,
  [media.hoverNoneOrLower.lg]: {
    position: 'static',
    transform: 'none',
    justifyContent: 'flex-end',
    marginTop: theme.space.xs,
    width: '100%',
  },
})

/**
 * Visible row menu trigger. On desktop it sits at the right edge and its hover
 * reveals the floating action cluster to its left; on touch and narrow layouts
 * the same kebab opens the inline menu below the row.
 */
export const itemMenuButtonStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  // Compact mode is pointer-driven, so 36px is a comfortable mouse target
  // while leaving 8px more for the label.
  width: '36px',
  height: '36px',
  padding: 0,
  flexShrink: 0,
  border: `1px solid ${theme.colors.border.control}`,
  borderRadius: theme.radius.md,
  background: theme.surface.lvl2,
  color: theme.colors.text.secondary,
  cursor: 'pointer',
  fontSize: theme.fontSize.lg,
  lineHeight: theme.lineHeight.none,
  '&:hover': {
    background: theme.surface.lvl3,
    color: theme.colors.text.primary,
  },
  '&[aria-expanded="true"]': {
    background: theme.surface.lvl3,
    color: theme.colors.text.primary,
  },
  [desktopOverlayMedia]: {
    // Keep the trigger out of the row's flex flow and pin it to the same
    // 8px right inset as the admin-grid kebabs.
    position: 'absolute',
    top: '50%',
    right: theme.space.sm,
    transform: 'translateY(-50%)',
    zIndex: 2,
  },
  '@media (hover: none)': {
    width: '44px',
    height: '44px',
  },
})

/** Full-width row under the item, rendered only for the narrow/touch menu. */
export const itemMenuStyle = css({
  flexBasis: '100%',
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: theme.space.xs,
  paddingTop: theme.space.xs,
  [desktopOverlayMedia]: {
    // Desktop uses the floating cluster revealed by the kebab; opening the
    // state pins that cluster instead of adding a second inline menu.
    display: 'none',
  },
})

export const itemMenuItemStyle = css({
  justifyContent: 'center',
  minHeight: '44px',
  width: '100%',
})

// Flat square button-group member — mirrors /admin/lists' iconActionStyle.
// Every button drops its right border so adjacent buttons share one. Radius
// is applied separately (first = left, last = right) so middle buttons stay
// perfectly square.
export const iconActionStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '30px',
  height: '30px',
  padding: 0,
  border: `1px solid ${theme.colors.border.control}`,
  borderRight: 'none',
  background: theme.surface.lvl2,
  color: theme.colors.text.secondary,
  cursor: 'pointer',
  '&:hover': { background: theme.surface.lvl3, color: theme.colors.text.primary },
  '&:disabled, &[aria-disabled="true"]': { opacity: 0.4, cursor: 'not-allowed' },
  // 30px buttons are hard to hit on a phone; 44px is the recommended touch
  // target. On touch this only renders the edit-mode save/cancel group (the
  // view cluster is replaced by the row menu).
  '@media (hover: none)': {
    width: '44px',
    height: '44px',
  },
})

// First button in the group gets the left radius.
export const iconActionFirstStyle = css({
  borderRadius: `${theme.radius.md} 0 0 ${theme.radius.md}`,
})

// Last button in the group restores its right border + right radius.
export const iconActionLastStyle = css({
  borderRight: `1px solid ${theme.colors.border.control}`,
  borderRadius: `0 ${theme.radius.md} ${theme.radius.md} 0`,
})

// Danger (delete) button — mirrors /admin/lists' iconActionDangerStyle.
export const iconActionDangerStyle = css({
  color: theme.surface.dangerText,
  '&:hover': {
    background: theme.colors.action.danger.background,
    color: theme.colors.action.danger.foreground,
  },
})
