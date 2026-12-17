import { createElement, createMixin, css } from 'remix/component'
import type { CSSMixinDescriptor, MixinDescriptor } from 'remix/component'

import { theme } from './theme.ts'

type ButtonSize = 'md' | 'lg'
type ButtonTone = 'neutral' | 'primary' | 'ghost' | 'secondary' | 'danger' | 'dangerOutline'

interface ButtonOptions {
  size?: ButtonSize
  tone?: ButtonTone
}

/**
 * The app owns the button styling. `@remix-run/ui/button` is behavior-only
 * (disabled/focusable semantics), so this mixin both styles the host and keeps
 * the historical `type="button"` default for native <button> elements.
 *
 * The native TypeScript compiler's recursive assignability check is
 * order-sensitive for mixin tuples, so the public tuple is bound to the actual
 * HTML button/anchor host types below. The descriptor objects are accepted at
 * runtime on either host.
 */
type ButtonStyle = MixinDescriptor<HTMLButtonElement, unknown[]>

type ButtonMixin =
  | readonly [ButtonStyle, ButtonStyle, ButtonStyle, ButtonStyle]
  | readonly [ButtonStyle, ButtonStyle, ButtonStyle, ButtonStyle, ButtonStyle]

/**
 * Default a native <button> host to `type="button"` when the caller sets no
 * type. It is a no-op on non-button hosts, so `buttonLink()` anchors are
 * unaffected. Without this, an untyped styled button inside a form becomes an
 * implicit submitter.
 */
const buttonDefaultAttrs = createMixin((handle, hostType) => (props) => {
  if (hostType !== 'button' || props.type !== undefined) {
    return handle.element
  }
  return createElement(handle.element, { ...props, type: 'button' })
})()

function button(options: ButtonOptions = {}): ButtonMixin {
  let { size = 'md', tone = 'neutral' } = options
  return [
    buttonDefaultAttrs,
    baseStyle,
    sizeStyles[size],
    toneStyles[tone],
  ] as unknown as ButtonMixin
}

/**
 * `button()` styling for a link host. Native <button> attributes are not
 * emitted on anchors, so a navigation link can be styled as a button without
 * nesting a button inside an anchor.
 */
type AnchorButtonStyle = MixinDescriptor<HTMLAnchorElement, unknown[]>

type AnchorButtonMixin =
  | readonly [AnchorButtonStyle, AnchorButtonStyle, AnchorButtonStyle, AnchorButtonStyle]
  | readonly [
      AnchorButtonStyle,
      AnchorButtonStyle,
      AnchorButtonStyle,
      AnchorButtonStyle,
      AnchorButtonStyle,
    ]

export function buttonLink(options: ButtonOptions = {}): AnchorButtonMixin {
  return button(options) as unknown as AnchorButtonMixin
}

export default button

const baseStyle: CSSMixinDescriptor = css({
  appearance: 'none',
  margin: 0,
  boxSizing: 'border-box',
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexDirection: 'row',
  gap: theme.space.xs,
  paddingBlock: 0,
  width: 'max-content',
  maxWidth: '100%',
  borderRadius: theme.radius.full,
  fontFamily: 'inherit',
  fontStyle: 'normal',
  fontWeight: theme.fontWeight.medium,
  letterSpacing: theme.letterSpacing.normal,
  whiteSpace: 'nowrap',
  textDecoration: 'none',
  userSelect: 'none',
  WebkitUserSelect: 'none',
  verticalAlign: 'top',
  boxShadow: theme.shadow.xs,
  '&:focus-visible': {
    outline: `2px solid ${theme.colors.focus.ring}`,
    outlineOffset: '2px',
  },
  '&:disabled, &[aria-disabled="true"]': {
    cursor: 'not-allowed',
    opacity: 0.55,
  },
})

// Kept at the dense upstream control heights (26/30px) rather than the 32/36px
// form-control heights; admin table toolbars depend on the tighter row rhythm.
const mediumStyle: CSSMixinDescriptor = css({
  height: '26px',
  minHeight: '26px',
  paddingInline: theme.space.md,
  fontSize: theme.fontSize.xs,
  lineHeight: theme.lineHeight.normal,
})

const largeStyle: CSSMixinDescriptor = css({
  height: '30px',
  minHeight: '30px',
  paddingInline: theme.space.md,
  fontSize: theme.fontSize.sm,
  lineHeight: theme.lineHeight.normal,
})

const sizeStyles = {
  md: mediumStyle,
  lg: largeStyle,
} as const satisfies Record<ButtonSize, CSSMixinDescriptor>

const secondaryStyle: CSSMixinDescriptor = css({
  background: theme.colors.action.secondary.background,
  border: `1px solid ${theme.colors.action.secondary.border}`,
  color: theme.colors.action.secondary.foreground,
  '&:hover:not(:disabled):not([aria-disabled="true"])': {
    background: theme.colors.action.secondary.backgroundHover,
  },
  '&:active:not(:disabled):not([aria-disabled="true"]), &[aria-pressed="true"]:not(:disabled):not([aria-disabled="true"])':
    {
      background: theme.colors.action.secondary.backgroundActive,
      boxShadow: 'none',
    },
  '&:active:not(:disabled):not([aria-disabled="true"])': {
    transform: 'translateY(1px)',
  },
})

const primaryStyle: CSSMixinDescriptor = css({
  background: theme.colors.action.primary.background,
  border: `1px solid ${theme.colors.action.primary.border}`,
  color: theme.colors.action.primary.foreground,
  '&:hover:not(:disabled):not([aria-disabled="true"])': {
    background: theme.colors.action.primary.backgroundHover,
    borderColor: theme.colors.action.primary.backgroundHover,
  },
  '&:active:not(:disabled):not([aria-disabled="true"]), &[aria-pressed="true"]:not(:disabled):not([aria-disabled="true"])':
    {
      background: theme.colors.action.primary.backgroundActive,
      borderColor: theme.colors.action.primary.backgroundActive,
      boxShadow: 'none',
    },
  '&:active:not(:disabled):not([aria-disabled="true"])': {
    transform: 'translateY(1px)',
  },
})

const ghostStyle: CSSMixinDescriptor = css({
  background: 'transparent',
  border: '1px solid transparent',
  boxShadow: 'none',
  color: theme.colors.text.primary,
  '&:hover:not(:disabled):not([aria-disabled="true"])': {
    background: theme.surface.lvl2,
  },
  '&:active:not(:disabled):not([aria-disabled="true"]), &[aria-pressed="true"]:not(:disabled):not([aria-disabled="true"])':
    {
      background: theme.surface.lvl3,
    },
})

const dangerStyle: CSSMixinDescriptor = css({
  background: theme.colors.action.danger.background,
  border: `1px solid ${theme.colors.action.danger.border}`,
  color: theme.colors.action.danger.foreground,
  '&:hover:not(:disabled):not([aria-disabled="true"])': {
    background: theme.colors.action.danger.backgroundHover,
    borderColor: theme.colors.action.danger.backgroundHover,
  },
  '&:active:not(:disabled):not([aria-disabled="true"]), &[aria-pressed="true"]:not(:disabled):not([aria-disabled="true"])':
    {
      background: theme.colors.action.danger.backgroundActive,
      borderColor: theme.colors.action.danger.backgroundActive,
      boxShadow: 'none',
    },
  '&:active:not(:disabled):not([aria-disabled="true"])': {
    transform: 'translateY(1px)',
  },
})

/**
 * Outline danger tone: a destructive action that stays visible but does not
 * dominate the page. The label uses the mode-aware danger text token, the
 * border uses the danger border token, and hover/active switch to the solid
 * danger action tokens.
 */
const dangerOutlineStyle: CSSMixinDescriptor = css({
  background: 'transparent',
  border: `1px solid ${theme.colors.action.danger.border}`,
  boxShadow: 'none',
  color: theme.surface.dangerText,
  '&:hover:not(:disabled):not([aria-disabled="true"])': {
    background: theme.colors.action.danger.background,
    borderColor: theme.colors.action.danger.background,
    color: theme.colors.action.danger.foreground,
  },
  '&:active:not(:disabled):not([aria-disabled="true"]), &[aria-pressed="true"]:not(:disabled):not([aria-disabled="true"])':
    {
      background: theme.colors.action.danger.backgroundActive,
      borderColor: theme.colors.action.danger.backgroundActive,
      color: theme.colors.action.danger.foreground,
    },
})

const toneStyles = {
  neutral: secondaryStyle,
  secondary: secondaryStyle,
  primary: primaryStyle,
  ghost: ghostStyle,
  danger: dangerStyle,
  dangerOutline: dangerOutlineStyle,
} as const satisfies Record<ButtonTone, CSSMixinDescriptor>
